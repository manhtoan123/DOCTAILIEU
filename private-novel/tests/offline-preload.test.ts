import 'fake-indexeddb/auto';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {db} from '../src/core/db';
import {AI_DEFAULTS,type AiReadingTranslate} from '../src/features/ai/services/ai-reading';
import {readCompletedAiReadingCache,writeAiReadingCache} from '../src/features/ai/services/ai-reading-cache';
import {
  OfflinePreloadStore,
  offlinePreloadStore,
  OfflineQuotaError,
} from '../src/features/ai/services/offline-preload-store';
import {
  MAX_OFFLINE_PRELOAD_CHAPTERS,
  OFFLINE_AUDIO_CONCURRENCY,
  runOfflinePreload,
  type OfflinePreloadState,
} from '../src/features/ai/services/offline-preload-runner';
import {decodeEpubTranslation} from '../src/features/import-export/services/epub-ai';
import {removeBookWithLocalData} from '../src/features/library/services/book-removal';
import {sentences,TikTokPlayer,tiktokVoices,ttsPauseText,TtsSessionError,ttsVoiceCacheScope} from '../src/features/tts/services/tts';
import {ttsAudioCacheKey} from '../src/features/tts/services/tts-audio-cache';
import type {AiTranslateClientResponse} from '../src/features/ai/services/ai-translate';

const MP3_BYTES = new Uint8Array([0xff,0xf3,0xe4,0xc4,1,2,3,4,5,6]);
const makeMp3 = (tag = 1) => new Blob([new Uint8Array([0xff,0xf3,0xe4,0xc4,tag,2,3,4,5,6])],{type:'audio/mpeg'});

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
  await offlinePreloadStore.deleteDatabase();
});

afterEach(async()=>{
  vi.restoreAllMocks();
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

  it('validates MP3 headers + SHA-256, invalidates corrupt audio, and clears audio independently of chapters',async()=>{
    const [ch1]=await seedBook('b-audio',1);
    const chapter=(await db.chapters.get(ch1))!;
    const source={bookId:'b-audio',id:ch1,revision:chapter.revision,text:chapter.text};
    const response:AiTranslateClientResponse={result:'Câu một. Câu hai.',model:'gemini-3.5-flash',finishReason:'STOP',inputTokens:10,outputTokens:10};
    await offlinePreloadStore.putChapter(source,AI_DEFAULTS,[],response);

    const badBlob=new Blob([new TextEncoder().encode('not-mp3')],{type:'audio/mpeg'});
    expect(await offlinePreloadStore.putAudio('b-audio',ch1,'k-bad','v1',badBlob)).toBe(false);

    const goodBlob=makeMp3(7);
    expect(await offlinePreloadStore.putAudio('b-audio',ch1,'k-good','v1',goodBlob)).toBe(true);
    expect(await offlinePreloadStore.hasAudio('b-audio',ch1,'k-good')).toBe(true);
    const loaded=await offlinePreloadStore.getAudioByCacheKey('k-good');
    expect(loaded?.blob.size).toBe(MP3_BYTES.length);

    // Clear audio only -> chapter survives, audio removed.
    await offlinePreloadStore.clearBookAudio('b-audio');
    expect(await offlinePreloadStore.getAudioByCacheKey('k-good')).toBeUndefined();
    expect(await offlinePreloadStore.getChapterEntry('b-audio',ch1)).toBeDefined();

    // Put again and test invalidateAudio by digest.
    await offlinePreloadStore.putAudio('b-audio',ch1,'k-good','v1',goodBlob);
    await offlinePreloadStore.invalidateAudio('k-good',goodBlob);
    expect(await offlinePreloadStore.getAudioByCacheKey('k-good')).toBeUndefined();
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

describe('runOfflinePreload two-phase orchestration',()=>{
  it('rejects an invalid model without issuing any AI or TTS calls',async()=>{
    const ids=await seedBook('b-invalid',2);
    const translate=vi.fn();
    const fetchAudio=vi.fn();
    const states:OfflinePreloadState[]=[];
    const result=await runOfflinePreload(
      {bookId:'b-invalid',chapterIds:ids,model:'not-a-model' as never,includeAudio:true},
      new AbortController().signal,
      s=>states.push(s),
      {translate,fetchAudio},
    );
    expect(result.phase).toBe('error');
    expect(translate).not.toHaveBeenCalled();
    expect(fetchAudio).not.toHaveBeenCalled();
  });

  it('translates sequentially with the chosen fixed model and makes 0 TTS calls when includeAudio=false',async()=>{
    const ids=await seedBook('b-ai-only',3);
    const modelsUsed:string[]=[];
    const translate:AiReadingTranslate=vi.fn(async req=>{
      modelsUsed.push(req.model);
      return {result:`Dịch (${req.model}): ${req.text}`,model:req.model,finishReason:'STOP',inputTokens:10,outputTokens:20};
    });
    const fetchAudio=vi.fn();
    const states:OfflinePreloadState[]=[];

    const final=await runOfflinePreload(
      {bookId:'b-ai-only',chapterIds:ids,model:'gemini-3.8-flash',includeAudio:false},
      new AbortController().signal,
      s=>states.push(s),
      {translate,fetchAudio},
    );

    expect(final.phase).toBe('done');
    expect(final.aiDone).toBe(3);
    expect(final.audioChunksDone).toBe(0);
    expect(modelsUsed).toEqual(['gemini-3.8-flash','gemini-3.8-flash','gemini-3.8-flash']);
    expect(fetchAudio).not.toHaveBeenCalled();

    const summary=await offlinePreloadStore.getBookSummary('b-ai-only');
    expect(summary.chapterCount).toBe(3);
    expect(summary.audioChunkCount).toBe(0);
    expect(summary.models).toEqual(['gemini-3.8-flash']);
  });

  it('completes ALL AI chapters strictly before starting the FIRST TTS audio request and bounds concurrency <= 3',async()=>{
    const ids=await seedBook('b-two-phase',3);
    const events:string[]=[];
    let activeAudio=0;
    let peakAudio=0;

    const translate:AiReadingTranslate=vi.fn(async req=>{
      events.push(`ai:${req.model}`);
      // Produce 4 distinct sentences so concurrency limit (<= 3) is exercised.
      return {
        result:`Đoạn một của chương. Đoạn hai rất dài để tách thành nhiều khối riêng biệt. Đoạn ba tiếp nối nội dung của câu chuyện tu tiên. Đoạn bốn kết thúc chương này thật trọn vẹn.`,
        model:req.model,
        finishReason:'STOP',
        inputTokens:15,
        outputTokens:40,
      };
    });

    const fetchAudio=vi.fn(async(text:string)=>{
      events.push(`tts:${text.slice(0,12)}`);
      activeAudio++;
      peakAudio=Math.max(peakAudio,activeAudio);
      await new Promise(resolve=>setTimeout(resolve,5));
      activeAudio--;
      return makeMp3(activeAudio+1);
    });

    const voice=tiktokVoices.find(v=>v.available)!;
    const final=await runOfflinePreload(
      {bookId:'b-two-phase',chapterIds:ids,model:'gemini-3.5-flash',includeAudio:true,voiceId:voice.id},
      new AbortController().signal,
      ()=>{},
      {translate,fetchAudio},
    );

    expect(final.phase).toBe('done');
    expect(final.aiDone).toBe(3);
    expect(final.audioChaptersDone).toBe(3);
    expect(final.audioChunksDone).toBeGreaterThan(0);
    expect(peakAudio).toBeLessThanOrEqual(OFFLINE_AUDIO_CONCURRENCY);

    // STRICT TWO-PHASE ORDERING: every AI call finishes before the VERY FIRST TTS call starts!
    const lastAiIdx=events.map((e,i)=>e.startsWith('ai:')?i:-1).reduce((a,b)=>Math.max(a,b),-1);
    const firstTtsIdx=events.findIndex(e=>e.startsWith('tts:'));
    expect(lastAiIdx).toBe(2);
    expect(firstTtsIdx).toBe(3);

    // Verify stored audio matches exact TikTokPlayer cacheKey lookup and plays offline with 0 network calls.
    const entry=(await offlinePreloadStore.getChapterEntry('b-two-phase',ids[0]))!;
    const chunks=sentences(entry.response.result,true);
    const key=await ttsAudioCacheKey(ttsVoiceCacheScope(voice),ttsPauseText(chunks[0].text));
    expect(await offlinePreloadStore.getAudioByCacheKey(key)).toBeDefined();

    const offlineFetch=vi.fn().mockRejectedValue(new TypeError('Offline'));
    const audios:{onended:(()=>void)|null;play:ReturnType<typeof vi.fn>}[]=[];
    class FakeAudio {
      currentTime=0;duration=1;readyState=1;playbackRate=1;src='';preload='';
      onended:(()=>void)|null=null;onerror:(()=>void)|null=null;onloadedmetadata:(()=>void)|null=null;ontimeupdate:(()=>void)|null=null;
      play=vi.fn().mockResolvedValue(undefined);pause(){}load(){}removeAttribute(){}
      constructor(){audios.push(this);}
    }
    vi.stubGlobal('fetch',offlineFetch);
    vi.stubGlobal('Audio',FakeAudio);
    vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:offline-audio');
    vi.spyOn(URL,'revokeObjectURL').mockImplementation(()=>{});
    const playerStates:string[]=[];
    const player=new TikTokPlayer(s=>playerStates.push(s),()=>{});
    try{
      player.start(entry.response.result,voice,{rate:1,pitch:1,flex:1});
      await vi.waitFor(()=>expect(playerStates.at(-1)).toBe('playing'));
      expect(offlineFetch).not.toHaveBeenCalled();
    }finally{
      player.stop();
      vi.unstubAllGlobals();
    }

    // Re-running with the same model skips ALL AI chapters AND ALL audio chunks (0 network calls).
    (translate as ReturnType<typeof vi.fn>).mockClear();
    fetchAudio.mockClear();
    const resumed=await runOfflinePreload(
      {bookId:'b-two-phase',chapterIds:ids,model:'gemini-3.5-flash',includeAudio:true,voiceId:voice.id},
      new AbortController().signal,
      ()=>{},
      {translate,fetchAudio},
    );
    expect(resumed.phase).toBe('done');
    expect(resumed.aiSkipped).toBe(3);
    expect(resumed.audioChunksSkipped).toBe(resumed.audioChunksTotal);
    expect(translate).not.toHaveBeenCalled();
    expect(fetchAudio).not.toHaveBeenCalled();

    // Switching to another model re-translates with the newly selected model.
    const switched=await runOfflinePreload(
      {bookId:'b-two-phase',chapterIds:ids.slice(0,1),model:'gemini-3.7-flash',includeAudio:false},
      new AbortController().signal,
      ()=>{},
      {translate,fetchAudio},
    );
    expect(switched.phase).toBe('done');
    expect(switched.aiSkipped).toBe(0);
    expect(translate).toHaveBeenCalledTimes(1);
    expect((await offlinePreloadStore.getChapterEntry('b-two-phase',ids[0]))?.model).toBe('gemini-3.7-flash');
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
    const fetchAudio=vi.fn();

    const final=await runOfflinePreload(
      {bookId:'b-abort',chapterIds:ids,model:'gemini-3.5-flash',includeAudio:true},
      controller.signal,
      ()=>{},
      {translate,fetchAudio},
    );

    expect(final.phase).toBe('stopped');
    expect(final.aiDone).toBe(1);
    expect(fetchAudio).not.toHaveBeenCalled();
    const summary=await offlinePreloadStore.getBookSummary('b-abort');
    expect(summary.chapterIds).toEqual([ids[0]]);
  });

  it('stops Phase 2 cleanly on TtsSessionError while keeping all Phase 1 AI chapters',async()=>{
    const ids=await seedBook('b-tts-err',2);
    const translate:AiReadingTranslate=vi.fn(async req=>({
      result:'Nội dung đã dịch hoàn chỉnh.',
      model:req.model,
      finishReason:'STOP',
      inputTokens:10,
      outputTokens:10,
    }));
    const fetchAudio=vi.fn().mockRejectedValue(new TtsSessionError('Phiên CapCut hết hạn.'));

    const final=await runOfflinePreload(
      {bookId:'b-tts-err',chapterIds:ids,model:'gemini-3.5-flash',includeAudio:true},
      new AbortController().signal,
      ()=>{},
      {translate,fetchAudio,wait:async()=>{}},
    );

    expect(final.phase).toBe('error');
    expect(final.aiDone).toBe(2);
    expect(final.error).toContain('CapCut');
    expect(fetchAudio).toHaveBeenCalledTimes(1);
    const summary=await offlinePreloadStore.getBookSummary('b-tts-err');
    expect(summary.chapterCount).toBe(2);
    expect(summary.audioChunkCount).toBe(0);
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
    const audioTexts:string[]=[];
    const fetchAudio=vi.fn(async(text:string)=>{
      audioTexts.push(text);
      return makeMp3(3);
    });

    const epubResult=await runOfflinePreload(
      {bookId:'b-epub',chapterIds:epubIds,model:'gemini-3.5-flash',includeAudio:true},
      new AbortController().signal,
      ()=>{},
      {translate,fetchAudio},
    );
    expect(epubResult.phase).toBe('done');
    const stored=(await offlinePreloadStore.getChapterEntry('b-epub',epubIds[0]))!;
    expect(decodeEpubTranslation(stored.response.result,['0','1'])).toEqual(['Hàn Lập đến chương 1.','Linh khí thiên địa dồi dào.']);
    expect(audioTexts.join(' ')).toContain('Hàn Lập đến chương 1.');

    // Verify 100-chapter hard cap on runner input.
    const capIds=Array.from({length:120},(_,i)=>`cap-ch-${i+1}`);
    const customStore=new OfflinePreloadStore('thu-phong-offline-cap-test');
    try{
      await seedBook('b-cap',105);
      const realCapIds=Array.from({length:105},(_,i)=>`b-cap-ch-${i+1}`);
      const capTranslate:AiReadingTranslate=vi.fn(async req=>({result:'Dịch.',model:req.model,finishReason:'STOP',inputTokens:1,outputTokens:1}));
      const capResult=await runOfflinePreload(
        {bookId:'b-cap',chapterIds:[...realCapIds,...capIds],model:'gemini-3.5-flash',includeAudio:false},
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
});
