import 'fake-indexeddb/auto';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {db} from '../src/core/db';
import {AI_DEFAULTS,AiReadingSession,type AiReadingSource} from '../src/features/ai/services/ai-reading';
import {aiQuotaFeedback,withAiRequestCapacity,type AiPartsControl} from '../src/features/ai/services/ai-scheduler';
import {readAiParts,readCompletedAiReadingCache,writeAiPart,writeAiReadingCache} from '../src/features/ai/services/ai-reading-cache';
import {aiTranslationStore} from '../src/features/ai/services/ai-translation-store';
import {handleAiTranslate,resetAiKeyState} from '../server/ai-translate';

const source:AiReadingSource={bookId:'p0-book',id:'p0-ch',revision:1,text:'林儿来到山门前。'};
const result={result:'Lâm Nhi đến trước sơn môn.',model:'gemini-3.8-flash',finishReason:'STOP',inputTokens:10,outputTokens:12};

beforeEach(async()=>{
  resetAiKeyState();
  await db.delete();
  await db.open();
  await aiTranslationStore.deleteDatabase();
  await db.books.put({id:source.bookId,title:'P0',author:'',createdAt:1,updatedAt:1,status:'ready',charCount:source.text.length,chapterCount:1});
  await db.chapters.put({...source,order:0,title:'Ch 1',sourceId:'orig'});
});

afterEach(()=>{
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetAiKeyState();
});

describe('AI P0 optimizations',()=>{
  it('P0.1: immediate request does not permanently poison sharedControl for subsequent non-immediate work',async()=>{
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    const sharedControl:AiPartsControl={throttled:false,waitUntil:0};
    const session=new AiReadingSession(async()=>result,undefined,undefined,false,undefined,sharedControl);
    try{
      await session.request(source,{...AI_DEFAULTS,model:'gemini-3.8-flash'},[],undefined,undefined,undefined,{immediate:true});
      expect(sharedControl.immediate).toBeUndefined();

      aiQuotaFeedback(sharedControl,5_000,false);
      expect(sharedControl.throttled).toBe(true);
      expect(sharedControl.waitUntil).toBe(6_000);
      expect(sharedControl.throttledUntil).toBeGreaterThanOrEqual(61_000);

      // Immediate request still bypasses waitUntil without mutating sharedControl.immediate
      expect(await withAiRequestCapacity(sharedControl,new AbortController().signal,async()=>'fast',0,2,true)).toBe('fast');
      expect(sharedControl.immediate).toBeUndefined();

      // Non-immediate request still honors waitUntil
      let ran=false;
      const bg=withAiRequestCapacity(sharedControl,new AbortController().signal,async()=>{ran=true;return 'bg';},100,2,false);
      await vi.advanceTimersByTimeAsync(4_999);
      expect(ran).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await bg).toBe('bg');
    }finally{
      session.clear();
    }
  });

  it('P0.2: server skips redundant INSERT OR IGNORE and pre-fetch updateKeyHealth when key health row already exists',async()=>{
    const sqlLog:string[]=[];
    let busyUntil=0,lastUsedAt=0;
    const mockDb={
      prepare(sql:string){
        sqlLog.push(sql);
        const stmt={
          bind(..._args:unknown[]){return stmt;},
          async all(){
            if(sql.includes('FROM ai_key_health')){
              return {results:[{id:lastHealthId,disabled:0,last_used_at:lastUsedAt,http_status:200,busy_until:busyUntil,cooldown_until:0,model:'gemini-2.5-flash'}]};
            }
            return {results:[]};
          },
          async first(){
            if(sql.startsWith('UPDATE ai_key_health SET busy_until=')){
              lastUsedAt=Math.max(Date.now(),lastUsedAt+1);
              busyUntil=lastUsedAt+35_000;
              return {busy_until:busyUntil};
            }
            return null;
          },
          async run(){
            if(sql.startsWith('UPDATE ai_key_health SET busy_until=0'))busyUntil=0;
            return {success:true};
          },
        };
        return stmt;
      },
      async batch(stmts:any[]){return Promise.all(stmts.map(s=>s.run()));},
    };
    const key='synthetic-p0-key-1234567890';
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));
    const lastHealthId=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');

    vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json({
      candidates:[{content:{parts:[{text:'Bản dịch.'}]},finishReason:'STOP'}],
      usageMetadata:{promptTokenCount:1,candidatesTokenCount:1},
    }));

    const res=await handleAiTranslate(new Request('https://reader.example/api/ai/translate',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({text:'你好',model:'gemini-2.5-flash'}),
    }),{GEMINI_API_KEY:key,DB:mockDb as any});

    expect(res.status).toBe(200);
    expect(sqlLog.some(s=>s.includes('INSERT INTO ai_key_health(id) VALUES (?)'))).toBe(false);
    // Only 1 updateKeyHealth (for http_status after upstream), NOT a redundant pre-fetch write
    expect(sqlLog.filter(s=>s.startsWith('INSERT INTO ai_key_health(id,disabled,'))).toHaveLength(1);
    expect(busyUntil).toBe(0);
  });

  it('P0.3: readCompletedAiReadingCache avoids combinatorial SHA-256 hashing on miss and model-switch hit, and readAiParts restores saved parts',async()=>{
    const digestSpy=vi.spyOn(crypto.subtle,'digest');

    // 1. Cold miss on brand new chapter: should NOT run ~180 SHA-256 hashes
    const miss=await readCompletedAiReadingCache(source,{...AI_DEFAULTS,model:'gemini-2.5-flash'},[]);
    expect(miss).toBeUndefined();
    expect(digestSpy.mock.calls.length).toBeLessThanOrEqual(4);

    // 2. Write completed chapter with gemini-3.8-flash, then read with a different model preference
    digestSpy.mockClear();
    expect(await writeAiReadingCache(source,{...AI_DEFAULTS,model:'gemini-3.8-flash'},[],result)).toBe(true);
    digestSpy.mockClear();
    const hit=await readCompletedAiReadingCache(source,{...AI_DEFAULTS,model:'gemini-2.5-flash'},[]);
    expect(hit).toEqual(result);
    expect(digestSpy.mock.calls.length).toBeLessThanOrEqual(4);

    // 3. Narrow prefix scan in readAiParts still restores saved parts accurately
    const plan='["txt-parallel-1",[[0,8]]]';
    expect(await writeAiPart(source,{...AI_DEFAULTS,model:'gemini-3.8-flash'},[],plan,'0',result)).toBe(true);
    const parts=await readAiParts(source,{...AI_DEFAULTS,model:'gemini-3.8-flash'},[],plan);
    expect(parts).toEqual([{id:'0',response:result}]);
  });
});
