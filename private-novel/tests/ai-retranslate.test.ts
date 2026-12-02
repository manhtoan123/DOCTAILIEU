import 'fake-indexeddb/auto';
import {beforeEach,expect,it,vi} from 'vitest';
import {db} from '../src/core/db';
import {AI_DEFAULTS,AiReadingSession} from '../src/features/ai/services/ai-reading';
import {readAiParts,readAiReadingCache,readCompletedAiReadingCache,writeAiPart,writeAiReadingCache} from '../src/features/ai/services/ai-reading-cache';
import {aiTranslationStore} from '../src/features/ai/services/ai-translation-store';
import {EpubAiSession} from '../src/features/import-export/services/epub-ai';

const source={bookId:'retrans-book',id:'retrans-ch',revision:1,text:'你好世界。'};
const persisted={readCompleted:readCompletedAiReadingCache,read:readAiReadingCache,write:writeAiReadingCache,readParts:readAiParts,writePart:writeAiPart};

beforeEach(async()=>{
  await db.settings.clear();
  await db.books.clear();
  await db.chapters.clear();
  await aiTranslationStore.deleteDatabase();
  await db.books.put({id:source.bookId,title:'Truyện dịch lại',author:'',status:'ready',chapterCount:1,charCount:source.text.length,createdAt:1,updatedAt:1});
  await db.chapters.put({id:source.id,bookId:source.bookId,title:'Chương 1',order:0,text:source.text,revision:1,sourceId:''});
});

it('bypassCache retranslates TXT with a new model and prefers the newest cached translation on reload',async()=>{
  let call=0;
  const translate=vi.fn(async(input:{model?:string})=>({
    result:`Bản dịch lần ${++call} (${input.model}).`,
    model:input.model!,
    finishReason:'STOP',
    inputTokens:10,
    outputTokens:12
  }));
  const session=new AiReadingSession(translate,persisted,undefined,false);
  const firstSettings={...AI_DEFAULTS,model:'gemini-2.5-flash',modelMode:'fixed' as const};
  const secondSettings={...AI_DEFAULTS,model:'gemini-3.8-flash',modelMode:'fixed' as const};

  const first=await session.request(source,firstSettings,[]);
  expect(first.result).toContain('lần 1');
  expect(translate).toHaveBeenCalledTimes(1);

  // Normal request with another model reuses completed cache without calling upstream.
  const reused=await session.request(source,secondSettings,[]);
  expect(reused.result).toBe(first.result);
  expect(translate).toHaveBeenCalledTimes(1);

  // Explicit bypassCache forces a fresh translation with the new model.
  const fresh=await session.request(source,secondSettings,[],undefined,undefined,undefined,{bypassCache:true});
  expect(fresh.result).toContain('lần 2');
  expect(fresh.model).toBe('gemini-3.8-flash');
  expect(translate).toHaveBeenCalledTimes(2);

  // A fresh session (after reload) picks the newer retranslated result even under a third model preference.
  const reloaded=new AiReadingSession(translate,persisted,undefined,false);
  const thirdSettings={...AI_DEFAULTS,model:'gemini-3.5-flash',modelMode:'fixed' as const};
  const afterReload=await reloaded.request(source,thirdSettings,[]);
  expect(afterReload.result).toBe(fresh.result);
  expect(translate).toHaveBeenCalledTimes(2);
});

it('keeps the previous cached translation intact if bypassCache retranslation fails',async()=>{
  let shouldFail=false;
  const translate=vi.fn(async(input:{model?:string})=>{
    if(shouldFail)throw new Error('Lỗi mạng giả lập');
    return {result:'Bản dịch ban đầu an toàn.',model:input.model!,finishReason:'STOP',inputTokens:5,outputTokens:8};
  });
  const session=new AiReadingSession(translate,persisted,undefined,false);
  const settings={...AI_DEFAULTS,model:'gemini-2.5-flash',modelMode:'fixed' as const};

  const original=await session.request(source,settings,[]);
  expect(original.result).toBe('Bản dịch ban đầu an toàn.');

  shouldFail=true;
  await expect(session.request(source,settings,[],undefined,undefined,undefined,{bypassCache:true})).rejects.toThrow();

  // Persisted cache still returns the previous completed translation cleanly.
  const preserved=await readCompletedAiReadingCache(source,settings,[]);
  expect(preserved?.result).toBe('Bản dịch ban đầu an toàn.');
});

it('bypassCache retranslates EPUB chapters and replaces the cached nodes on success',async()=>{
  let call=0;
  const translate=vi.fn(async(input:{model?:string})=>({
    result:JSON.stringify({'0':`Đoạn EPUB lần ${++call}.`}),
    model:input.model!,
    finishReason:'STOP',
    inputTokens:8,
    outputTokens:10
  }));
  const layout={path:'ch1.xhtml',body:'<body><p>你好世界。</p></body>',styles:[],nodes:['你好世界。']};
  const session=new EpubAiSession(persisted,translate,false);
  const settings={...AI_DEFAULTS,model:'gemini-2.5-flash',modelMode:'fixed' as const};

  const first=await session.request(source,settings,[],layout);
  expect(first.nodes).toEqual(['Đoạn EPUB lần 1.']);
  expect(translate).toHaveBeenCalledTimes(1);

  const fresh=await session.request(source,settings,[],layout,undefined,undefined,{bypassCache:true});
  expect(fresh.nodes).toEqual(['Đoạn EPUB lần 2.']);
  expect(translate).toHaveBeenCalledTimes(2);
});
