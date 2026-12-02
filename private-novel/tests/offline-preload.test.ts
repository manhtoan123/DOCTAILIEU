import 'fake-indexeddb/auto';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {db} from '../src/core/db';
import {AI_DEFAULTS,type AiReadingTranslate} from '../src/features/ai/services/ai-reading';
import {readCompletedAiReadingCache,writeAiReadingCache} from '../src/features/ai/services/ai-reading-cache';
import {aiTranslationStore} from '../src/features/ai/services/ai-translation-store';
import {
  OfflinePreloadStore,
  offlinePreloadStore,
  OfflineQuotaError,
} from '../src/features/ai/services/offline-preload-store';
import {
  findNextUntranslatedChapterIndex,
  MAX_OFFLINE_PRELOAD_CHAPTERS,
  runOfflinePreload,
  type OfflinePreloadState,
} from '../src/features/ai/services/offline-preload-runner';
import {decodeEpubTranslation} from '../src/features/import-export/services/epub-ai';
import {removeBookWithLocalData} from '../src/features/library/services/book-removal';
import type {AiTranslateClientResponse} from '../src/features/ai/services/ai-translate';

async function seedBook(bookId = 'book-offline',chapterCount = 3,epub = false){
  await db.books.put({
    id:bookId,
    title:'Truyện Offline Test',
    author:'Tác giả',
    createdAt:1,
    updatedAt:1,
    status:'ready',
    charCount:chapterCount * 50,
    chapterCount,
    ...(epub?{epub:{source:{version:1 as const,sourceId:'s1',name:'test.epub',relativePath:'test.epub',encoding:'epub' as const,sha256:'0'.repeat(64),bytes:100},spine:Array.from({length:chapterCount},(_,i)=>`ch${i+1}.xhtml`)}}:{}),
  });
  const ids:string[]=[];
  for(let i=0;i<chapterCount;i++){
    const id=`${bookId}-ch-${i+1}`;
    ids.push(id);
    const text=`韩立来到第${i+1}章。天地灵气充沛。`;
    await db.chapters.put({
      id,
      bookId,
      order:i,
      title:`Chương ${i+1}`,
      text,
      revision:1,
      sourceId:'src-1',
      ...(epub?{epub:{path:`ch${i+1}.xhtml`,body:`<p data-n="0">韩立来到第${i+1}章。</p><p data-n="1">天地灵气充沛。</p>`,styles:[],nodes:[`韩立来到第${i+1}章。`,'天地灵气充沛。']}}:{}),
    });
  }
  return ids;
}

beforeEach(async()=>{
  await db.delete();
  await db.open();
  await aiTranslationStore.deleteDatabase();
  await offlinePreloadStore.deleteDatabase();
});

afterEach(async()=>{
  vi.restoreAllMocks();
  await aiTranslationStore.deleteDatabase();
  await offlinePreloadStore.deleteDatabase();
});

describe('OfflinePreloadStore & cache integration',()=>{
  it('survives offline Name edits via readCompletedAiReadingCache while enforcing source guards',async()=>{
    const [ch1]=await seedBook('b1',1);
    const chapter=(await db.chapters.get(ch1))!;
    const source={bookId:'b1',id:ch1,revision:chapter.revision,text:chapter.text};
    const response:AiTranslateClientResponse={
      result:'Hàn Lập đến chương 1. Linh khí thiên địa dồi dào.',
      model:'gemini-3.5-flash',
      finishReason:'STOP',
      inputTokens:20,
      outputTokens:30,
    };

    expect(await offlinePreloadStore.putChapter(source,AI_DEFAULTS,[{key:'韩立',value:'Hàn Lập'}],response)).toBe(true);

    // Offline Name edit changes matched Names -> exact & contentDigest caches miss, offline store still hits!
    const afterNameEdit=await readCompletedAiReadingCache(
      source,
      {...AI_DEFAULTS,model:'gemini-3.5-flash',modelMode:'fixed'},
      [{key:'韩立',value:'Hàn Lập Mới'}],
    );
    expect(afterNameEdit).toEqual(response);

    // Explicit retranslation online updates the offline entry via writeAiReadingCache.
    const refreshed:AiTranslateClientResponse={...response,result:'Hàn Lập Mới đến chương 1. Linh khí thiên địa dồi dào.'};
    expect(await writeAiReadingCache(source,{...AI_DEFAULTS,model:'gemini-3.5-flash',modelMode:'fixed'},[{key:'韩立',value:'Hàn Lập Mới'}],refreshed)).toBe(true);
    await vi.waitFor(async()=>{
      const updated=await offlinePreloadStore.getChapterEntry('b1',ch1);
      expect(updated?.response.result).toBe(refreshed.result);
    });

    // Source guards reject modified revision, modified text, hidden chapter, or deleted book.
    expect(await offlinePreloadStore.getChapterForReader({...source,revision:2})).toBeUndefined();
    expect(await offlinePreloadStore.getChapterForReader({...source,text:source.text+' thêm'})).toBeUndefined();
    await db.books.update('b1',{hiddenChapterIds:[ch1]});
    expect(await offlinePreloadStore.getChapterForReader(source)).toBeUndefined();
    await db.books.update('b1',{hiddenChapterIds:[]});
    expect(await offlinePreloadStore.getChapterForReader(source)).toEqual(refreshed);
    await removeBookWithLocalData('b1');
    expect(await offlinePreloadStore.getChapterEntry('b1',ch1)).toBeUndefined();
  });

  it('surfaces QuotaExceededError as OfflineQuotaError without losing previous offline entries',async()=>{
    const [ch1,ch2]=await seedBook('b-quota',2);
    const c1=(await db.chapters.get(ch1))!;
    const c2=(await db.chapters.get(ch2))!;
    const r:AiTranslateClientResponse={result:'Bản dịch hợp lệ.',model:'gemini-3.5-flash',finishReason:'STOP',inputTokens:5,outputTokens:5};
    expect(await offlinePreloadStore.putChapter({bookId:'b-quota',id:ch1,revision:1,text:c1.text},AI_DEFAULTS,[],r)).toBe(true);

    const origPut=IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype,'put').mockImplementation(function(this:IDBObjectStore,...args:Parameters<typeof origPut>){
      if(this.name==='chapters')throw new DOMException('Quota exceeded','QuotaExceededError');
      return origPut.apply(this,args);
    });

    await expect(offlinePreloadStore.putChapter({bookId:'b-quota',id:ch2,revision:1,text:c2.text},AI_DEFAULTS,[],r))
      .rejects.toBeInstanceOf(OfflineQuotaError);
    expect(await offlinePreloadStore.getChapterEntry('b-quota',ch1)).toBeDefined();
    expect(await offlinePreloadStore.getChapterEntry('b-quota',ch2)).toBeUndefined();
  });
});

describe('runOfflinePreload AI-only orchestration',()=>{
  it('rejects an invalid model without issuing any AI calls',async()=>{
    const ids=await seedBook('b-invalid',2);
    const translate=vi.fn();
    const states:OfflinePreloadState[]=[];
    const result=await runOfflinePreload(
      {bookId:'b-invalid',chapterIds:ids,model:'not-a-model' as never},
      new AbortController().signal,
      s=>states.push(s),
      {translate},
    );
    expect(result.phase).toBe('error');
    expect(translate).not.toHaveBeenCalled();
  });

  it('translates sequentially with the chosen fixed model, skips identical entries, and re-translates on model switch',async()=>{
    const ids=await seedBook('b-ai-only',3);
    const modelsUsed:string[]=[];
    const translate:AiReadingTranslate=vi.fn(async req=>{
      modelsUsed.push(req.model);
      return {result:`Dịch (${req.model}): ${req.text}`,model:req.model,finishReason:'STOP',inputTokens:10,outputTokens:20};
    });
    const states:OfflinePreloadState[]=[];

    const final=await runOfflinePreload(
      {bookId:'b-ai-only',chapterIds:ids,model:'gemini-3.8-flash'},
      new AbortController().signal,
      s=>states.push(s),
      {translate},
    );

    expect(final.phase).toBe('done');
    expect(final.aiDone).toBe(3);
    expect(modelsUsed).toEqual(['gemini-3.8-flash','gemini-3.8-flash','gemini-3.8-flash']);

    const summary=await offlinePreloadStore.getBookSummary('b-ai-only');
    expect(summary.chapterCount).toBe(3);
    expect(summary.models).toEqual(['gemini-3.8-flash']);

    // Re-running with the same model skips ALL AI chapters (0 AI calls).
    (translate as ReturnType<typeof vi.fn>).mockClear();
    const resumed=await runOfflinePreload(
      {bookId:'b-ai-only',chapterIds:ids,model:'gemini-3.8-flash'},
      new AbortController().signal,
      ()=>{},
      {translate},
    );
    expect(resumed.phase).toBe('done');
    expect(resumed.aiSkipped).toBe(3);
    expect(translate).not.toHaveBeenCalled();

    // Switching to another model re-translates with the newly selected model.
    const switched=await runOfflinePreload(
      {bookId:'b-ai-only',chapterIds:ids.slice(0,1),model:'gemini-3.7-flash'},
      new AbortController().signal,
      ()=>{},
      {translate},
    );
    expect(switched.phase).toBe('done');
    expect(switched.aiSkipped).toBe(0);
    expect(translate).toHaveBeenCalledTimes(1);
    expect((await offlinePreloadStore.getChapterEntry('b-ai-only',ids[0]))?.model).toBe('gemini-3.7-flash');
  });

  it('aborts immediately on stop and preserves chapters already saved',async()=>{
    const ids=await seedBook('b-abort',3);
    const controller=new AbortController();
    let calls=0;

    const translate:AiReadingTranslate=vi.fn(async(req,signal)=>{
      calls++;
      if(calls===2){
        controller.abort();
        if(signal?.aborted)throw new DOMException('Aborted','AbortError');
      }
      return {result:`Chương đã dịch ${calls}.`,model:req.model,finishReason:'STOP',inputTokens:10,outputTokens:10};
    });

    const final=await runOfflinePreload(
      {bookId:'b-abort',chapterIds:ids,model:'gemini-3.5-flash'},
      controller.signal,
      ()=>{},
      {translate},
    );

    expect(final.phase).toBe('stopped');
    expect(final.aiDone).toBe(1);
    const summary=await offlinePreloadStore.getBookSummary('b-abort');
    expect(summary.chapterIds).toEqual([ids[0]]);
  });

  it('caps a batch at MAX_OFFLINE_PRELOAD_CHAPTERS (100) and supports EPUB round-trip',async()=>{
    const epubIds=await seedBook('b-epub',1,true);
    const translate:AiReadingTranslate=vi.fn(async req=>({
      result:JSON.stringify({'0':'Hàn Lập đến chương 1.','1':'Linh khí thiên địa dồi dào.'}),
      model:req.model,
      finishReason:'STOP',
      inputTokens:10,
      outputTokens:20,
    }));

    const epubResult=await runOfflinePreload(
      {bookId:'b-epub',chapterIds:epubIds,model:'gemini-3.5-flash'},
      new AbortController().signal,
      ()=>{},
      {translate},
    );
    expect(epubResult.phase).toBe('done');
    const stored=(await offlinePreloadStore.getChapterEntry('b-epub',epubIds[0]))!;
    expect(decodeEpubTranslation(stored.response.result,['0','1'])).toEqual(['Hàn Lập đến chương 1.','Linh khí thiên địa dồi dào.']);

    // Verify 100-chapter hard cap on runner input.
    const capIds=Array.from({length:120},(_,i)=>`cap-ch-${i+1}`);
    const customStore=new OfflinePreloadStore('thu-phong-offline-cap-test');
    try{
      await seedBook('b-cap',105);
      const realCapIds=Array.from({length:105},(_,i)=>`b-cap-ch-${i+1}`);
      const capTranslate:AiReadingTranslate=vi.fn(async req=>({result:'Dịch.',model:req.model,finishReason:'STOP',inputTokens:1,outputTokens:1}));
      const capResult=await runOfflinePreload(
        {bookId:'b-cap',chapterIds:[...realCapIds,...capIds],model:'gemini-3.5-flash'},
        new AbortController().signal,
        ()=>{},
        {store:customStore,translate:capTranslate},
      );
      expect(capResult.totalChapters).toBe(MAX_OFFLINE_PRELOAD_CHAPTERS);
      expect(capResult.aiDone).toBe(MAX_OFFLINE_PRELOAD_CHAPTERS);
    }finally{
      await customStore.deleteDatabase();
    }
  });

  it('finds the next untranslated chapter after prewarmed/offline chapters and lists book chapter IDs',async()=>{
    const ids=await seedBook('b-prewarm-next',6);
    const otherIds=await seedBook('b-other',2);
    const save=async(bookId:string,chId:string,model='gemini-4-hydrogen')=>{
      const chapter=(await db.chapters.get(chId))!;
      const res=await aiTranslationStore.putChapter(
        {bookId,id:chId,revision:chapter.revision,text:chapter.text},
        {result:`Dịch ${chapter.title}`,model,finishReason:'STOP',inputTokens:10,outputTokens:10},
      );
      expect(res.ok).toBe(true);
    };

    // Reading chapter #2 (index 1); chapters #2, #3 (+1), #4 (+2 different model) are already translated.
    await save('b-prewarm-next',ids[1],'gemini-4-hydrogen');
    await save('b-prewarm-next',ids[2],'gemini-4-hydrogen');
    await save('b-prewarm-next',ids[3],'gemma-4-31b-it');
    await save('b-other',otherIds[0],'gemini-4-hydrogen');

    const durableIds=await aiTranslationStore.listBookChapterIds('b-prewarm-next');
    expect(new Set(durableIds)).toEqual(new Set([ids[1],ids[2],ids[3]]));

    const chapters=ids.map(id=>({id}));
    // Skips current (#2) and prewarmed (+1=#3, +2=#4) -> starts at #5 (index 4).
    expect(findNextUntranslatedChapterIndex(chapters,1,new Set(durableIds))).toBe(4);
    // Stops at an untranslated gap (e.g. #5 missing, #6 done -> still starts at #5).
    expect(findNextUntranslatedChapterIndex(chapters,1,new Set([ids[1],ids[2],ids[3],ids[5]]))).toBe(4);
    // Fresh start with nothing translated -> stays at startIndex.
    expect(findNextUntranslatedChapterIndex(chapters,1,new Set())).toBe(1);
    // All translated through end -> returns chapters.length.
    expect(findNextUntranslatedChapterIndex(chapters,0,new Set(ids))).toBe(chapters.length);
  });
});
