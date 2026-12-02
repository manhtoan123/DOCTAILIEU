import 'fake-indexeddb/auto';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {db} from '../src/core/db';
import {AI_DEFAULTS,AiReadingSession,aiReadingKey,type AiReadingSource} from '../src/features/ai/services/ai-reading';
import {
  AI_READING_CACHE_PREFIX,
  migrateLegacyAiReadingCacheOnce,
  readAiParts,
  readAiReadingCache,
  readCompletedAiReadingCache,
  resetLegacyMigrationForTests,
  writeAiPart,
  writeAiReadingCache,
  writeCompletedAiTranslation,
} from '../src/features/ai/services/ai-reading-cache';
import {
  AiTranslationStore,
  aiTranslationStore,
  subscribeAiPersistError,
} from '../src/features/ai/services/ai-translation-store';
import {backgroundAiManager} from '../src/features/ai/services/background-ai-manager';
import {OfflinePreloadStore,offlinePreloadStore} from '../src/features/ai/services/offline-preload-store';
import {EpubAiSession,epubAiStorageSettings} from '../src/features/import-export/services/epub-ai';
import {removeBookWithLocalData} from '../src/features/library/services/book-removal';
import type {AiTranslateClientResponse} from '../src/features/ai/services/ai-translate';

const fullPersisted={
  readCompleted:readCompletedAiReadingCache,
  writeCompleted:writeCompletedAiTranslation,
  read:readAiReadingCache,
  write:writeAiReadingCache,
  readParts:readAiParts,
  writePart:writeAiPart,
};

async function seedTxtBook(bookId='durable-book',count=3){
  await db.books.put({
    id:bookId,
    title:'Truyện Bền Vững',
    author:'Tác giả',
    createdAt:1,
    updatedAt:1,
    status:'ready',
    charCount:count*20,
    chapterCount:count,
  });
  const sources:AiReadingSource[]=[];
  for(let i=1;i<=count;i++){
    const id=`${bookId}-ch-${i}`;
    const text=`第${i}章\n韩立来到山谷。`;
    sources.push({bookId,id,revision:1,text});
    await db.chapters.put({bookId,id,order:i-1,title:`Chương ${i}`,text,revision:1,sourceId:'orig'});
  }
  return sources;
}

beforeEach(async()=>{
  await db.delete();
  await db.open();
  await aiTranslationStore.deleteDatabase();
  await offlinePreloadStore.deleteDatabase();
  resetLegacyMigrationForTests();
  backgroundAiManager.resetForTests();
});

afterEach(async()=>{
  vi.restoreAllMocks();
  backgroundAiManager.resetForTests();
  await aiTranslationStore.deleteDatabase();
  await offlinePreloadStore.deleteDatabase();
});

describe('Durable AI completed translation storage',()=>{
  it('retains >120 completed chapters across DB reopens without LRU eviction',async()=>{
    const sources=await seedTxtBook('many-book',125);
    let now=1000;
    vi.spyOn(Date,'now').mockImplementation(()=>now++);

    for(const [idx,s] of sources.entries()){
      const res=await writeCompletedAiTranslation(s,AI_DEFAULTS,[],{
        result:`Bản dịch chương ${idx+1}.`,
        model:AI_DEFAULTS.model,
        finishReason:'STOP',
        inputTokens:10,
        outputTokens:20,
      });
      expect(res.ok).toBe(true);
    }

    // Legacy settings cache is still bounded to 100 entries, whereas durable DB keeps all 125!
    const legacyCount=await db.settings.where('key').startsWith(AI_READING_CACHE_PREFIX).count();
    expect(legacyCount).toBe(100);
    expect(await aiTranslationStore.count()).toBe(125);

    db.close();
    await db.open();
    const reopenedFirst=await readCompletedAiReadingCache(sources[0],AI_DEFAULTS,[]);
    const reopenedLast=await readCompletedAiReadingCache(sources[124],AI_DEFAULTS,[]);
    expect(reopenedFirst?.result).toBe('Bản dịch chương 1.');
    expect(reopenedLast?.result).toBe('Bản dịch chương 125.');
  });

  it('reuses completed translation across Model, Prompt, temperature, addressingRules and matched Name changes (0 extra AI calls)',async()=>{
    const [s1]=await seedTxtBook('reuse-book',1);
    const names1=[{key:'韩立',value:'Hàn Lập'}];
    const translate=vi.fn(async(input:{model?:string})=>({
      result:'Hàn Lập đến sơn cốc.',
      model:input.model!,
      finishReason:'STOP',
      inputTokens:10,
      outputTokens:15,
    }));

    const sA=new AiReadingSession(translate,fullPersisted,undefined,false);
    const initialSettings={...AI_DEFAULTS,model:'gemini-3.5-flash',modelMode:'fixed' as const};
    const first=await sA.request(s1,initialSettings,names1);
    expect(first.result).toBe('Hàn Lập đến sơn cốc.');
    expect(translate).toHaveBeenCalledTimes(1);

    // Simulate reload + changing Model, System/User Prompt, temperature, addressingRules, AND matched Name!
    const sB=new AiReadingSession(translate,fullPersisted,undefined,false);
    const changedSettings={
      ...AI_DEFAULTS,
      model:'gemini-3.8-flash',
      modelMode:'auto' as const,
      temperature:0.8,
      systemPrompt:'Prompt dịch mới hoàn toàn.',
      userPromptTemplate:'Dịch lại:\n{{name}}\n{{text}}',
      addressingRules:'Huynh đệ xưng hô trang trọng.',
    };
    const names2=[{key:'韩立',value:'Hàn Lập Mới'}];
    const reused=await sB.request(s1,changedSettings,names2);
    expect(reused.result).toBe('Hàn Lập đến sơn cốc.');
    expect(reused.model).toBe('gemini-3.5-flash');
    expect(translate).toHaveBeenCalledTimes(1);

    // Only explicit bypassCache (Dịch lại) calls AI again; failure keeps old durable translation intact.
    translate.mockRejectedValueOnce(new Error('Mất mạng tạm thời'));
    await expect(sB.request(s1,changedSettings,names2,undefined,undefined,undefined,{bypassCache:true})).rejects.toThrow('Mất mạng tạm thời');
    expect((await readCompletedAiReadingCache(s1,changedSettings,names2))?.result).toBe('Hàn Lập đến sơn cốc.');

    // Successful retranslate overwrites durable translation and survives another reload.
    translate.mockResolvedValueOnce({
      result:'Hàn Lập Mới đi vào sơn cốc.',
      model:'gemini-3.8-flash',
      finishReason:'STOP',
      inputTokens:12,
      outputTokens:18,
    });
    const retranslated=await sB.request(s1,changedSettings,names2,undefined,undefined,undefined,{bypassCache:true});
    expect(retranslated.result).toBe('Hàn Lập Mới đi vào sơn cốc.');
    expect(translate).toHaveBeenCalledTimes(3);

    const sC=new AiReadingSession(translate,fullPersisted,undefined,false);
    const afterReload=await sC.request(s1,initialSettings,names1);
    expect(afterReload.result).toBe('Hàn Lập Mới đi vào sơn cốc.');
    expect(translate).toHaveBeenCalledTimes(3);
  });

  it('enforces source guards (revision, text, hidden, book delete) and cleans durable store on removeBookWithLocalData',async()=>{
    const [s1,s2]=await seedTxtBook('guard-book',2);
    await writeCompletedAiTranslation(s1,AI_DEFAULTS,[],{
      result:'Đã dịch chương 1.',
      model:AI_DEFAULTS.model,
      finishReason:'STOP',
      inputTokens:5,
      outputTokens:5,
    });
    await writeCompletedAiTranslation(s2,AI_DEFAULTS,[],{
      result:'Đã dịch chương 2.',
      model:AI_DEFAULTS.model,
      finishReason:'STOP',
      inputTokens:5,
      outputTokens:5,
    });

    // Revision bump or text edit rejects durable reuse (even if legacy cache has entries).
    await db.chapters.update(s1.id,{revision:2});
    expect(await readCompletedAiReadingCache({...s1,revision:2},AI_DEFAULTS,[])).toBeUndefined();
    await db.chapters.update(s1.id,{revision:1,text:s1.text+' thêm chữ'});
    expect(await readCompletedAiReadingCache({...s1,text:s1.text+' thêm chữ'},AI_DEFAULTS,[])).toBeUndefined();

    // Hidden chapter or staging book rejects read.
    await db.books.update('guard-book',{hiddenChapterIds:[s2.id]});
    expect(await readCompletedAiReadingCache(s2,AI_DEFAULTS,[])).toBeUndefined();
    await db.books.update('guard-book',{hiddenChapterIds:[],status:'staging'});
    expect(await readCompletedAiReadingCache(s2,AI_DEFAULTS,[])).toBeUndefined();
    await db.books.update('guard-book',{status:'ready'});
    expect((await readCompletedAiReadingCache(s2,AI_DEFAULTS,[]))?.result).toBe('Đã dịch chương 2.');

    // Deleting book cleans thu-phong-ai-translations-v1 completely.
    await removeBookWithLocalData('guard-book');
    expect(await aiTranslationStore.hasChapter('guard-book',s1.id)).toBe(false);
    expect(await aiTranslationStore.hasChapter('guard-book',s2.id)).toBe(false);
    expect(await aiTranslationStore.count()).toBe(0);
  });

  it('surfaces QuotaExceededError via result & subscriber without blocking display of finished translation',async()=>{
    const [s1]=await seedTxtBook('quota-book',1);
    const errors:string[]=[];
    const unsub=subscribeAiPersistError(ev=>errors.push(`${ev.reason}:${ev.message}`));
    const warnSpy=vi.spyOn(console,'warn').mockImplementation(()=>{});

    const origPut=IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype,'put').mockImplementation(function(this:IDBObjectStore,...args:Parameters<typeof origPut>){
      if(this.name==='translations')throw new DOMException('Quota exceeded','QuotaExceededError');
      return origPut.apply(this,args);
    });

    try{
      const session=new AiReadingSession(async input=>({
        result:'Vẫn hiển thị dù đầy bộ nhớ.',
        model:input.model!,
        finishReason:'STOP',
        inputTokens:5,
        outputTokens:5,
      }),fullPersisted,undefined,false);
      const shown=await session.request(s1,AI_DEFAULTS,[]);
      expect(shown.result).toBe('Vẫn hiển thị dù đầy bộ nhớ.');
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatch(/^quota:/);
      expect(warnSpy).toHaveBeenCalled();
    }finally{
      unsub();
    }
  });

  it('finishes durable IDB commit safely even when Reader leaves or switches chapters mid-commit',async()=>{
    const [s1,s2]=await seedTxtBook('leave-commit-book',2);
    const {aiSession}=backgroundAiManager.getReaderSessions();

    let releaseWrite!:()=>void;
    const writeGate=new Promise<void>(r=>{releaseWrite=r;});
    let enteredTranslationsWrite=false;
    const realPut=aiTranslationStore.putChapter.bind(aiTranslationStore);
    vi.spyOn(aiTranslationStore,'putChapter').mockImplementation(async(...args)=>{
      enteredTranslationsWrite=true;
      await writeGate;
      return realPut(...args);
    });

    (aiSession as unknown as {translate:(i:unknown)=>Promise<AiTranslateClientResponse>}).translate=async input=>{
      const body=input as {model:string;text:string};
      return {result:`Dịch ${body.text}`,model:body.model,finishReason:'STOP',inputTokens:5,outputTokens:5};
    };

    const p1=aiSession.request(s1,AI_DEFAULTS,[]);
    await vi.waitFor(()=>expect(enteredTranslationsWrite).toBe(true));

    // User flips chapter (cancelPendingExcept) AND leaves Reader (onReaderLeave) while IDB write is in progress!
    aiSession.cancelPendingExcept([aiReadingKey(s2,AI_DEFAULTS,[])]);
    backgroundAiManager.onReaderLeave();
    releaseWrite();

    const completed=await p1;
    expect(completed.result).toContain('第1章');
    await aiTranslationStore.flushPendingWrites();

    const persisted=await aiTranslationStore.getChapter(s1,{format:'txt'});
    expect(persisted?.result).toBe(completed.result);
  });

  it('reads and promotes pre-existing legacy ai-reading-cache:v1:* entries even after Prompt/Name changes',async()=>{
    const [s1,s2]=await seedTxtBook('legacy-book',2);
    const oldSettings={...AI_DEFAULTS,model:'gemini-2.5-flash',systemPrompt:'Prompt cũ'};
    const oldNames=[{key:'韩立',value:'Hàn Lập Cũ'}];
    const legacyResp:AiTranslateClientResponse={
      result:'Bản dịch legacy cũ.',
      model:'gemini-2.5-flash',
      finishReason:'STOP',
      inputTokens:9,
      outputTokens:14,
    };

    // Seed ONLY db.settings legacy rows (bypassing aiTranslationStore to simulate pre-upgrade DB).
    const key1=aiReadingKey(s1,oldSettings,oldNames,false);
    const digest1=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key1))),b=>b.toString(16).padStart(2,'0')).join('');
    const key2=aiReadingKey(s2,oldSettings,oldNames,false);
    const digest2=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key2))),b=>b.toString(16).padStart(2,'0')).join('');
    await db.settings.bulkPut([
      {key:AI_READING_CACHE_PREFIX+digest1,value:{version:1,bookId:s1.bookId,chapterId:s1.id,digest:digest1,contentDigest:'a'.repeat(64),accessedAt:100,response:legacyResp}},
      {key:AI_READING_CACHE_PREFIX+digest2,value:{version:1,bookId:s2.bookId,chapterId:s2.id,digest:digest2,contentDigest:'b'.repeat(64),accessedAt:200,response:{...legacyResp,result:'Bản dịch legacy chương 2.'}}},
    ]);

    expect(await aiTranslationStore.hasChapter(s1.bookId,s1.id)).toBe(false);

    // Read chapter 1 with totally different Model, Prompt, and Names -> hits legacy & promotes!
    const newSettings={...AI_DEFAULTS,model:'gemini-3.8-flash',systemPrompt:'Prompt mới',temperature:0.6};
    const hit1=await readCompletedAiReadingCache(s1,newSettings,[{key:'韩立',value:'Tên Mới'}]);
    expect(hit1?.result).toBe('Bản dịch legacy cũ.');
    await aiTranslationStore.flushPendingWrites();
    expect(await aiTranslationStore.hasChapter(s1.bookId,s1.id)).toBe(true);

    // One-shot startup migration promotes remaining chapter 2 without overwriting newer durable chapter 1.
    const migrated=await migrateLegacyAiReadingCacheOnce();
    expect(migrated).toBe(1);
    expect((await aiTranslationStore.getChapter(s2,{format:'txt'}))?.result).toBe('Bản dịch legacy chương 2.');
  });

  it('supports EPUB durable round-trip across Model/Prompt/Name changes and isolates TXT vs EPUB formats',async()=>{
    await db.books.put({
      id:'epub-durable',
      title:'EPUB Bền Vững',
      author:'',
      createdAt:1,
      updatedAt:1,
      status:'ready',
      charCount:10,
      chapterCount:1,
      epub:{source:{version:1,sourceId:'s1',name:'b.epub',relativePath:'b.epub',encoding:'epub',sha256:'0'.repeat(64),bytes:10},spine:['c1.xhtml']},
    });
    const layout={path:'c1.xhtml',body:'<body><p>你好</p><p>世界</p></body>',styles:[],nodes:['你好','世界']};
    const epubSource:AiReadingSource={bookId:'epub-durable',id:'epub-c1',revision:1,text:'你好\n世界'};
    await db.chapters.put({...epubSource,order:0,title:'Chương 1',sourceId:'s1',epub:layout});

    const translate=vi.fn(async(input:{model?:string})=>({
      result:JSON.stringify({'0':'Xin chào','1':'Thế giới'}),
      model:input.model!,
      finishReason:'STOP',
      inputTokens:6,
      outputTokens:8,
    }));

    const s1=new EpubAiSession(fullPersisted,translate,false);
    const first=await s1.request(epubSource,{...AI_DEFAULTS,model:'gemini-3.5-flash'},[{key:'世界',value:'Thế giới'}],layout);
    expect(first.nodes).toEqual(['Xin chào','Thế giới']);
    expect(translate).toHaveBeenCalledTimes(1);

    // Reload + change Model/Prompt/Name -> 0 extra translate calls!
    const s2=new EpubAiSession(fullPersisted,translate,false);
    const second=await s2.request(
      epubSource,
      {...AI_DEFAULTS,model:'gemini-3.8-flash',systemPrompt:'EPUB prompt mới'},
      [{key:'世界',value:'Thế giới Mới'}],
      layout,
    );
    expect(second.nodes).toEqual(['Xin chào','Thế giới']);
    expect(translate).toHaveBeenCalledTimes(1);

    // Ensure format isolation: TXT lookup does not accept EPUB JSON record.
    expect(await aiTranslationStore.getChapter(epubSource,{format:'txt'})).toBeUndefined();
    expect(await aiTranslationStore.getChapter(epubSource,{format:'epub'})).toBeDefined();
    expect(await readCompletedAiReadingCache(epubSource,epubAiStorageSettings(AI_DEFAULTS),[],undefined,{format:'epub'})).toBeDefined();
  });

  it('recovers store open() cleanly after an initial failure instead of caching undefined permanently',async()=>{
    let failOnce=true;
    const baseOpen=indexedDB.open.bind(indexedDB);
    const fakeFactory={
      open(name:string,version?:number){
        if(failOnce){
          failOnce=false;
          throw new Error('Transient IDB open blocked');
        }
        return baseOpen(name,version);
      },
      deleteDatabase:indexedDB.deleteDatabase.bind(indexedDB),
    } as unknown as IDBFactory;

    const durableTestStore=new AiTranslationStore('thu-phong-ai-recover-test',fakeFactory);
    const offlineTestStore=new OfflinePreloadStore('thu-phong-offline-recover-test',fakeFactory);
    const [s1]=await seedTxtBook('recover-book',1);
    const resp:AiTranslateClientResponse={result:'OK',model:AI_DEFAULTS.model,finishReason:'STOP',inputTokens:1,outputTokens:1};

    try{
      // 1st attempt fails due to open error -> 2nd attempt succeeds!
      const res1=await durableTestStore.putChapter(s1,resp,{notifyOnError:false});
      expect(res1.ok).toBe(false);
      const res2=await durableTestStore.putChapter(s1,resp,{notifyOnError:false});
      expect(res2.ok).toBe(true);
      expect((await durableTestStore.getChapter(s1))?.result).toBe('OK');

      // Same recovery guarantee for OfflinePreloadStore.
      expect(await offlineTestStore.getChapterEntry(s1.bookId,s1.id)).toBeUndefined();
      failOnce=false;
      expect(await offlineTestStore.putChapter(s1,AI_DEFAULTS,[],resp)).toBe(true);
      expect((await offlineTestStore.getChapterForReader(s1))?.result).toBe('OK');
    }finally{
      await durableTestStore.deleteDatabase();
      await offlineTestStore.deleteDatabase();
    }
  });
});
