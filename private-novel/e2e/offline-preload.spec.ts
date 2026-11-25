import {test,expect,type Page} from '@playwright/test';
import {readFileSync} from 'node:fs';

const mp3Base64 = readFileSync(new URL('../tests/fixtures/tts-continuous.mp3',import.meta.url)).toString('base64');
const BOOK_ID = '41000000-0000-4000-8000-000000000001';
const CH_IDS = [0,1,2].map(i=>`42000000-0000-4000-8000-00000000000${i}`);
const CH_TEXTS = [
  '韩立来到第一章。天地灵气十分充沛。',
  '韩立来到第二章。宗门大比即将开始。',
  '韩立来到第三章。灵药终于完全成熟。',
];
const CH_TRANSLATED = [
  'Hàn Lập đến chương một. Thiên địa linh khí vô cùng dồi dào.',
  'Hàn Lập đến chương hai. Tông môn đại bỉ sắp sửa bắt đầu.',
  'Hàn Lập đến chương ba. Linh dược cuối cùng đã hoàn toàn chín muồi.',
];

interface SyncStore {
  revision:number;
  rows:Map<string,{id:string;record:Record<string,unknown>;revision:number}>;
  puts:Record<string,unknown>[];
}

function createSyncStore():SyncStore{
  return {revision:0,rows:new Map(),puts:[]};
}

async function setupRoutes(
  page:Page,
  transport:{online:boolean},
  syncStore:SyncStore,
  calls:{kind:'ai'|'tts';model?:string;voice?:string;text:string}[],
  aiGate?:{matchIndex:number;gate:Promise<void>;onHit:()=>void},
){
  await page.addInitScript(()=>{
    const NativeAudio=window.Audio;
    window.Audio=function(src?:string){
      const audio=new NativeAudio(src);
      audio.volume=0;
      return audio;
    } as typeof Audio;
  });
  await page.route('**/api/**',r=>r.fulfill({status:503}));
  await page.route('**/api/cloud/**',r=>r.fulfill({
    json:r.request().url().includes('dictionaries')
      ?{version:1,dictionaries:[]}
      :{books:[],ids:[],cursor:null,public:true},
  }));
  await page.route('**/api/prompts**',r=>r.fulfill({json:{revision:0,rows:[]}}));
  await page.route(/\/api\/state(?:\?|$)/,r=>{
    if(!transport.online)return r.abort('internetdisconnected');
    const req=r.request(),url=new URL(req.url());
    if(req.method()==='GET'){
      const scope=url.searchParams.get('book')??'',after=Number(url.searchParams.get('after')??0);
      const rows=[...syncStore.rows.values()].filter(row=>(row.record.bookId??'')===scope&&row.revision>after);
      return r.fulfill({json:{rows,cursor:syncStore.revision,more:false}});
    }
    const input=req.postDataJSON() as {id:string;baseRevision:number;record:Record<string,unknown>};
    syncStore.puts.push(input.record);
    const old=syncStore.rows.get(input.id);
    if((old?.revision??0)!==input.baseRevision)return r.fulfill({status:409,json:{row:old}});
    const row={id:input.id,record:input.record,revision:++syncStore.revision};
    syncStore.rows.set(input.id,row);
    return r.fulfill({json:{row}});
  });
  await page.route('**/api/ai/translate',async r=>{
    if(!transport.online)return r.abort('internetdisconnected');
    const input=r.request().postDataJSON() as {model:string;text:string};
    const idx=CH_TEXTS.findIndex(t=>input.text.includes(t));
    if(aiGate&&idx===aiGate.matchIndex){
      aiGate.onHit();
      await aiGate.gate;
    }
    calls.push({kind:'ai',model:input.model,text:input.text});
    const result=idx>=0?CH_TRANSLATED[idx]:`Dịch: ${input.text}`;
    await r.fulfill({json:{model:input.model,result,finishReason:'STOP',inputTokens:10,outputTokens:20}}).catch(()=>{});
  });
  await page.route('**/api/tts',async r=>{
    if(!transport.online)return r.abort('internetdisconnected');
    const input=r.request().postDataJSON() as {voice:string;text:string};
    calls.push({kind:'tts',voice:input.voice,text:input.text});
    await r.fulfill({json:{success:true,data:mp3Base64}}).catch(()=>{});
  });
}

async function seedBook(page:Page){
  await page.goto('/',{waitUntil:'domcontentloaded'});
  await page.evaluate(async({bookId,ids,texts})=>{
    const {db}=await import('/src/core/db.ts');
    const {AI_DEFAULTS}=await import('/src/features/ai/services/ai-reading.ts');
    const {offlinePreloadStore}=await import('/src/features/ai/services/offline-preload-store.ts');
    await offlinePreloadStore.deleteDatabase();
    await db.books.put({id:bookId,title:'Truyện Tải Trước Offline',author:'Tác giả thử',status:'ready',createdAt:1,updatedAt:1,chapterCount:3,charCount:120});
    await db.chapters.bulkPut(ids.map((id,i)=>({bookId,id,order:i,title:`Chương ${i+1}`,text:texts[i],revision:1,sourceId:'src'})));
    await db.names.put({id:`${bookId}:韩立`,bookId,key:'韩立',value:'Hàn Lập'});
    await db.settings.put({key:'reader-options',value:{preloadAi:false,autoNext:false}});
    await db.settings.put({key:`ai-book-settings:${bookId}`,value:{...AI_DEFAULTS,model:'gemini-3.5-flash',modelMode:'fixed'}});
    await db.progress.put({bookId,chapterId:ids[0],paragraph:0,offset:0,revision:1,updatedAt:1});
  },{bookId:BOOK_ID,ids:CH_IDS,texts:CH_TEXTS});
}

test('chooses model, completes ALL AI before Audio, reads/listens/edits Name offline, and syncs Name online',async({page})=>{
  const transport={online:true};
  const syncStore=createSyncStore();
  const calls:{kind:'ai'|'tts';model?:string;voice?:string;text:string}[]=[];
  await setupRoutes(page,transport,syncStore,calls);
  await seedBook(page);

  await page.goto(`/book/${BOOK_ID}`,{waitUntil:'domcontentloaded'});
  const panel=page.locator('details.offline-preload');
  await panel.locator('summary').click();
  await expect(panel).toHaveAttribute('open','');

  // Choose model explicitly before starting.
  await panel.getByLabel('Mô hình AI tải trước').selectOption('gemini-3.8-flash');
  await expect(panel).toContainText('Gemini 3.8 Flash');

  // Enable optional Audio download (two-phase: all AI first, then Audio).
  await panel.getByLabel('Tải kèm Audio TTS').check();
  await expect(panel.getByLabel('Giọng đọc tải trước')).toBeVisible();

  await panel.getByRole('button',{name:/Bắt đầu tải 3 chương AI \+ Audio/}).click();
  await expect(panel).toContainText('Hoàn tất: đã lưu 3/3 chương AI');
  await expect(panel).toContainText('3 chương AI');
  await expect(panel).toContainText('3 chương Audio');

  // Verify chosen model and strict ordering: EVERY AI call precedes the VERY FIRST TTS call.
  const aiCalls=calls.filter(c=>c.kind==='ai');
  const ttsCalls=calls.filter(c=>c.kind==='tts');
  expect(aiCalls).toHaveLength(3);
  expect(aiCalls.every(c=>c.model==='gemini-3.8-flash')).toBe(true);
  expect(ttsCalls.length).toBeGreaterThanOrEqual(3);
  const lastAiIndex=calls.map((c,i)=>c.kind==='ai'?i:-1).reduce((a,b)=>Math.max(a,b),-1);
  const firstTtsIndex=calls.findIndex(c=>c.kind==='tts');
  expect(lastAiIndex).toBe(2);
  expect(firstTtsIndex).toBe(3);

  // Switch OFFLINE: zero AI or TTS requests allowed from here on!
  const callsBeforeOffline=calls.length;
  transport.online=false;

  await page.getByRole('link',{name:'Đọc tiếp',exact:true}).click();
  await page.getByRole('button',{name:'Dịch AI',exact:true}).click();
  await expect(page.locator('.prose')).toContainText('Hàn Lập đến chương một.');
  expect(calls.length).toBe(callsBeforeOffline);

  // Listen offline using preloaded audio with 0 /api/tts network calls.
  const listenBtn=page.getByRole('button',{name:'Nghe truyện nhanh',exact:true});
  await listenBtn.click();
  await expect(listenBtn).toHaveAttribute('data-state','playing');
  expect(calls.length).toBe(callsBeforeOffline);
  await page.getByRole('button',{name:'Dừng đọc nhanh',exact:true}).click();

  // Edit Name while OFFLINE on an AI chapter (via Reader Settings -> ✎ Name).
  await page.getByRole('button',{name:'Cài đặt đọc truyện',exact:true}).click();
  await page.getByRole('button',{name:/Name/}).click();
  const nameBox=page.getByLabel('Nội dung Name List');
  await expect(nameBox).toBeVisible();
  await nameBox.fill('韩立=Hàn Lập Offline');
  await page.getByRole('button',{name:'Lưu nhiều dòng'}).click();
  await expect(page.getByText(/Đã lưu gộp 1 Name/)).toBeVisible();
  await page.getByRole('button',{name:/Ẩn Name/}).click();

  // Navigate to Chapters 2 and 3 while still OFFLINE: preloaded AI chapters STILL open without re-translating!
  await page.getByRole('link',{name:'Chương sau →'}).first().click();
  await expect(page.locator('.prose')).toContainText('Hàn Lập đến chương hai.');
  await page.getByRole('link',{name:'Chương sau →'}).first().click();
  await expect(page.locator('.prose')).toContainText('Hàn Lập đến chương ba.');
  expect(calls.length).toBe(callsBeforeOffline);

  // Come back ONLINE and verify the offline Name edit syncs to /api/state.
  transport.online=true;
  await page.evaluate(async()=>{
    window.dispatchEvent(new Event('online'));
    const {syncSharedState}=await import('/src/features/sync-cloud/services/shared-state-sync.ts');
    await syncSharedState();
  });
  await expect.poll(()=>syncStore.puts.some(
    rec=>rec.kind==='name'&&rec.bookId===BOOK_ID&&rec.key==='韩立'&&rec.value==='Hàn Lập Offline',
  )).toBe(true);

  // Back to StoryDetail: clear audio only (keeps AI chapters), then clear all.
  await page.goto(`/book/${BOOK_ID}`,{waitUntil:'domcontentloaded'});
  await panel.locator('summary').click();
  await panel.getByRole('button',{name:'Xóa audio offline'}).click();
  await expect(panel).toContainText('Chưa có audio');
  await expect(panel).toContainText('3 chương AI');
  await panel.getByRole('button',{name:'Xóa tất cả tải trước'}).click();
  await expect(panel.getByRole('button',{name:'Xóa tất cả tải trước'})).toHaveCount(0);
});

test('Reader shortcut opens panel, AI-only makes 0 TTS calls, Stop preserves completed chapters, themes & layout fit',async({page})=>{
  const transport={online:true};
  const syncStore=createSyncStore();
  const calls:{kind:'ai'|'tts';model?:string;voice?:string;text:string}[]=[];
  let releaseCh2!:()=>void;
  const ch2Gate=new Promise<void>(r=>{releaseCh2=r;});
  let hitCh2Resolve!:()=>void;
  const ch2Started=new Promise<void>(r=>{hitCh2Resolve=r;});

  await setupRoutes(page,transport,syncStore,calls,{matchIndex:1,gate:ch2Gate,onHit:hitCh2Resolve});
  await seedBook(page);

  try{
    // Open Reader -> Dịch AI panel -> shortcut opens StoryDetail with OfflinePreloadPanel expanded.
    await page.goto(`/read/${BOOK_ID}/${CH_IDS[0]}`,{waitUntil:'domcontentloaded'});
    await page.locator('.ai-trigger').click();
    await page.getByRole('button',{name:/Tải trước nhiều chương \(offline\)/}).click();
    await expect(page).toHaveURL(new RegExp(`/book/${BOOK_ID}$`));

    const panel=page.locator('details.offline-preload');
    await expect(panel).toHaveAttribute('open','');
    await expect(panel.getByLabel('Tải kèm Audio TTS')).not.toBeChecked();

    // Check layout has no horizontal overflow across light / sepia / dark themes.
    for(const theme of ['light','sepia','dark'] as const){
      await page.evaluate(t=>{document.documentElement.dataset.uiTheme=t;},theme);
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(2);
    }

    // Select model without audio, start, stop while chapter 2 is in flight.
    await panel.getByLabel('Mô hình AI tải trước').selectOption('gemini-3.7-flash');
    await panel.getByRole('button',{name:/Bắt đầu tải 3 chương AI$/}).click();
    await ch2Started;
    await expect(panel).toContainText('AI 1/3');
    await panel.getByRole('button',{name:'Dừng tải'}).click();
    await expect(panel).toContainText('Đã dừng tải');
    await expect(panel).toContainText('1 chương AI');
    expect(calls.filter(c=>c.kind==='tts')).toHaveLength(0);
    expect(calls.filter(c=>c.kind==='ai')).toHaveLength(1);
    expect(calls[0].model).toBe('gemini-3.7-flash');
  }finally{
    releaseCh2();
  }
});
