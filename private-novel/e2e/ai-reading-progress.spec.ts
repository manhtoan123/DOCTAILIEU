import {readerRoutePath} from '../src/features/reader/services/reader-route';
import {test,expect,type Page,type BrowserContext} from '@playwright/test';
const book='31000000-0000-4000-8000-000000000001',ids=[0,1,2].map(i=>'32000000-0000-4000-8000-00000000000'+i),texts=['甲','乙','丙'].map(s=>s.repeat(80));
const answer=(input:any,result='Bản dịch '+texts.findIndex(s=>s===input.text))=>({model:input.model,result,finishReason:'STOP',inputTokens:1,outputTokens:1});
const store=()=>({revision:0,rows:new Map<string,any>()});
async function connect(context:BrowserContext,server:ReturnType<typeof store>,transport={online:true}){
 await context.route('**/api/**',r=>r.fulfill({status:503}));
 await context.route('**/api/cloud/**',r=>r.fulfill({json:r.request().url().includes('dictionaries')?{version:1,dictionaries:[]}:{books:[],ids:[],cursor:null,public:true}}));
 await context.route('**/api/prompts**',r=>r.fulfill({json:{revision:0,rows:[]}}));
 await context.route(/\/api\/state(?:\?|$)/,r=>{
  if(!transport.online)return r.abort('internetdisconnected');const req=r.request(),url=new URL(req.url());
  if(req.method()==='GET'){const scope=url.searchParams.get('book')??'',after=Number(url.searchParams.get('after')??0),rows=[...server.rows.values()].filter(row=>(row.record.bookId??'')===scope&&row.revision>after).sort((a,b)=>a.revision-b.revision);return r.fulfill({json:{rows,cursor:server.revision,more:false}});}
  const input=req.postDataJSON(),old=server.rows.get(input.id);if((old?.revision??0)!==input.baseRevision)return r.fulfill({status:409,json:{row:old}});const row={id:input.id,record:input.record,revision:++server.revision};server.rows.set(input.id,row);return r.fulfill({json:{row}});
 });
 await context.route('**/api/ai/translate',r=>r.fulfill({json:answer(r.request().postDataJSON())}));
}
async function seed(page:Page,preload=false,hybrid=false){
 await page.goto('/',{waitUntil:'domcontentloaded'});await page.evaluate(async({book,ids,texts,preload,hybrid})=>{const {db}=await import('/src/core/db.ts'),{AI_DEFAULTS}=await import('/src/features/ai/services/ai-reading.ts');
  await db.books.put({id:book,title:'Mốc AI đồng bộ',author:'',status:'ready',createdAt:1,updatedAt:1,chapterCount:3,charCount:240});
  await db.chapters.bulkPut(ids.map((id,i)=>({bookId:book,id,order:i,title:'Chương '+(i+1),text:hybrid&&i===1?'乙'.repeat(1800)+'丙'.repeat(1800):texts[i],revision:1,sourceId:'original'})));
  await db.settings.put({key:'reader-options',value:{preloadAi:preload,autoNext:false}});await db.settings.put({key:'ai-book-settings:'+book,value:{...AI_DEFAULTS,model:'gemini-2.5-flash',...(hybrid?{hybrid:{version:1,liteModel:'gemini-3.5-flash-lite',rules:''}}:{})}});
  await db.progress.put({bookId:book,chapterId:ids[0],paragraph:0,offset:0,revision:1,updatedAt:1});
 },{book,ids,texts,preload,hybrid});
}
const progress=(page:Page)=>page.evaluate(async book=>{const {db}=await import('/src/core/db.ts');return db.progress.get(book);},book);
async function sync(page:Page){await page.evaluate(async()=>{const {syncSharedState}=await import('/src/features/sync-cloud/services/shared-state-sync.ts');await syncSharedState();await syncSharedState();});}

test('prewarm preserves actual reading and Read next restores that bookmark across devices',async({page,browser})=>{
 const server=store(),transport={online:true},otherContext=await browser.newContext({viewport:page.viewportSize()!});let release!:()=>void;const gate=new Promise<void>(r=>release=r);
 try{
  await connect(page.context(),server,transport);await connect(otherContext,server);await seed(page,true);await sync(page);const other=await otherContext.newPage();await seed(other);await sync(other);
  await other.evaluate(async({book,chapterId})=>{const {writeTtsCursor,ttsHash}=await import('/src/features/tts/services/tts-cursor.ts');writeTtsCursor({version:1,bookId:book,chapterId,revision:1,mode:'raw',sourceHash:await ttsHash('甲'.repeat(80)),semanticHash:'b'.repeat(64),renderedHash:'c'.repeat(64),voiceId:'tiktok-female-1',rate:1,offset:0,audioTime:0,updatedAt:Date.now()+60000});},{book,chapterId:ids[0]});
  transport.online=false;
  await page.route('**/api/ai/translate',async r=>{const input=r.request().postDataJSON();if(input.text===texts[1])await gate;await r.fulfill({json:answer(input)});});
  await page.goto(`/read/${book}/${ids[0]}`,{waitUntil:'domcontentloaded'});await page.getByRole('button',{name:'Dịch AI',exact:true}).click();await expect(page.locator('.prose')).toContainText('Bản dịch 0');await expect.poll(async()=> (await progress(page))?.mode).toBe('ai');expect((await progress(page))?.chapterId).toBe(ids[0]);
  release();await expect(page.locator('.ai-trigger')).toHaveAttribute('data-prewarm','ready');expect((await progress(page))?.chapterId).toBe(ids[0]);await expect(page.locator('.prose')).toContainText('Bản dịch 0');expect(page.url()).toContain(readerRoutePath({kind:'read',bookId:book,chapterId:ids[0]}));
  transport.online=true;await sync(page);await sync(other);await expect.poll(async()=> (await progress(other))?.chapterId).toBe(ids[0]);expect((await progress(other))?.mode).toBe('ai');expect(other.url()).not.toMatch(/\/(read|r)\//);
  await other.goto(`/book/${book}`,{waitUntil:'domcontentloaded'});await expect(other.locator('.story-progress')).toContainText('Chương 1');
  await other.evaluate(async()=>{const {db}=await import('/src/core/db.ts');await db.settings.put({key:'reader-options',value:{preloadAi:false,autoNext:false}});});
  await other.getByRole('link',{name:'Đọc tiếp',exact:true}).click();await expect(other).toHaveURL(new RegExp(readerRoutePath({kind:'read',bookId:book,chapterId:ids[0]})+'$'));await expect(other.locator('.prose')).toContainText('Bản dịch 0');
  await other.getByRole('button',{name:'Bản gốc',exact:true}).click();await expect(other.locator('.prose')).toContainText('甲');await expect.poll(async()=> (await progress(other))?.mode??'raw').toBe('raw');await other.goto(`/read/${book}/${ids[0]}`,{waitUntil:'domcontentloaded'});await expect(other.locator('.prose')).toContainText('甲');await other.goto('/',{waitUntil:'domcontentloaded'});expect((await progress(other))?.chapterId).toBe(ids[0]);
 }finally{release();await otherContext.close();}
});

test('Convert and its bookmark stay on the current chapter when background AI completes',async({page})=>{
 await connect(page.context(),store());await seed(page,true);await page.evaluate(async id=>{const {db}=await import('/src/core/db.ts');await db.chapters.update(id,{text:'CURRENT'});},ids[0]);await page.goto(`/read/${book}/${ids[0]}`,{waitUntil:'domcontentloaded'});await page.getByRole('button',{name:'Convert',exact:true}).click();await expect(page.locator('.prose')).toContainText('CURRENT');const before=await page.locator('.prose').innerText();
 await page.getByRole('button',{name:'Dịch AI',exact:true}).click();await expect(page.locator('.ai-trigger')).toHaveAttribute('data-prewarm','ready');expect((await progress(page))?.chapterId).toBe(ids[0]);expect(await page.locator('.prose').innerText()).toBe(before);expect(page.url()).toContain(readerRoutePath({kind:'read',bookId:book,chapterId:ids[0]}));
});

test('partial AI rendering cannot clamp a saved position before the complete translation restores it',async({page})=>{
 await connect(page.context(),store());await seed(page,false);
 const paragraphs=Array.from({length:80},(_,i)=>`Đoạn ${i}. `+'Nội dung để đọc tiếp và kiểm tra vị trí cuộn. '.repeat(6));
 await page.evaluate(async({book,id})=>{const {db}=await import('/src/core/db.ts');await db.chapters.update(id,{text:'甲'.repeat(1800)+'乙'.repeat(1800)});await db.progress.put({bookId:book,chapterId:id,paragraph:60,offset:0,revision:1,updatedAt:Date.now(),mode:'ai',reading:true});},{book,id:ids[1]});
 let release!:()=>void;const gate=new Promise<void>(resolve=>release=resolve);
 await page.route('**/api/ai/translate',async r=>{const input=r.request().postDataJSON(),first=input.text.startsWith('甲');if(!first)await gate;await r.fulfill({json:answer(input,paragraphs.slice(first?0:40,first?40:80).join('\n'))}).catch(()=>{});});
 await page.goto(`/read/${book}`,{waitUntil:'domcontentloaded'});
 await expect(page.locator('.prose')).toContainText('Đoạn 0.');expect((await progress(page))?.paragraph).toBe(60);
 release();await expect(page.locator('.prose')).toContainText('Đoạn 79.');
 await expect.poll(async()=>{const box=await page.locator('[data-paragraph="60"]').boundingBox();return !!box&&box.y>=-5&&box.y<200;}).toBe(true);
 await expect.poll(async()=> (await progress(page))?.paragraph).toBeGreaterThanOrEqual(60);
 await page.locator('[data-paragraph="65"]').evaluate(e=>e.scrollIntoView({block:'start'}));await expect.poll(async()=> (await progress(page))?.paragraph).toBeGreaterThanOrEqual(64);
 const saved=(await progress(page))!;await page.goto(`/book/${book}`);await page.getByRole('link',{name:'Đọc tiếp',exact:true}).click();await expect(page).toHaveURL(new RegExp(readerRoutePath({kind:'read',bookId:book,chapterId:ids[1]})+'$'));
 await expect.poll(async()=>{const box=await page.locator(`[data-paragraph="${saved.paragraph}"]`).boundingBox();return !!box&&box.y>=-5&&box.y<300;}).toBe(true);
});

test('actual RAW reading wins over an old TTS cursor on another chapter without autoplay',async({page})=>{
 await connect(page.context(),store());await seed(page,false);let spoken=0;await page.route('https://ottsy.weilbyte.dev/api/generation',r=>{spoken++;return r.fulfill({status:503});});
 await page.evaluate(async({book,ids,texts})=>{const {db}=await import('/src/core/db.ts'),{writeTtsCursor,ttsHash}=await import('/src/features/tts/services/tts-cursor.ts');
  await db.progress.put({bookId:book,chapterId:ids[0],paragraph:0,offset:0,revision:1,updatedAt:Date.now(),reading:true});
  writeTtsCursor({version:1,bookId:book,chapterId:ids[1],revision:1,mode:'ai',sourceHash:await ttsHash(texts[1]),semanticHash:'b'.repeat(64),renderedHash:'c'.repeat(64),voiceId:'tiktok-female-1',rate:1,offset:0,audioTime:0,updatedAt:Date.now()+60000});
 },{book,ids,texts});
 await page.goto(`/read/${book}`);await expect(page).toHaveURL(new RegExp(readerRoutePath({kind:'read',bookId:book,chapterId:ids[0]})+'$'));await expect(page.locator('.prose')).toContainText('甲');await expect(page.getByRole('button',{name:'Bản gốc',exact:true})).toHaveAttribute('aria-pressed','true');expect(spoken).toBe(0);
});
test('reading a completed TXT prefix saves that position and tail completion does not jump',async({page})=>{
 await connect(page.context(),store());await seed(page,false);
 await page.evaluate(async({book,id})=>{const {db}=await import('/src/core/db.ts');await db.chapters.update(id,{text:'甲'.repeat(1800)+'乙'.repeat(1800)});await db.progress.put({bookId:book,chapterId:id,paragraph:0,offset:0,revision:1,updatedAt:Date.now(),mode:'ai',reading:true});},{book,id:ids[1]});
 const paragraphs=Array.from({length:80},(_,i)=>`Đoạn ${i}. `+'Nội dung đang đọc trong phần đã dịch. '.repeat(8));let release!:()=>void;const gate=new Promise<void>(r=>release=r);
 await page.route('**/api/ai/translate',async r=>{const input=r.request().postDataJSON(),first=input.text.startsWith('甲');if(!first)await gate;await r.fulfill({json:answer(input,paragraphs.slice(first?0:40,first?40:80).join('\n'))}).catch(()=>{});});
 await page.goto(`/read/${book}`);await expect(page.locator('.prose')).toContainText('Đoạn 39.');
 // A reader scroll cancels pending restoration, even before its 80 ms layout delay.
 await page.mouse.wheel(0,100);
 await page.locator('[data-paragraph="15"]').evaluate(e=>e.scrollIntoView({block:'start'}));await expect.poll(async()=> (await progress(page))?.paragraph).toBeGreaterThanOrEqual(15);
 release();await expect(page.locator('.prose')).toContainText('Đoạn 79.');
 await expect.poll(async()=>{const box=await page.locator('[data-paragraph="15"]').boundingBox();return !!box&&box.y>=-50&&box.y<300;}).toBe(true);
 expect((await progress(page))?.chapterId).toBe(ids[1]);expect((await progress(page))?.reading).toBe(true);
});

test('opening a book pulls the latest remote bookmark first and an open Reader prompts without overwriting',async({page,browser})=>{
 const server=store(),otherContext=await browser.newContext({viewport:page.viewportSize()!});
 try{
  await connect(page.context(),server);await connect(otherContext,server);
  await seed(page,false);
  // Device A reads chapter 3 in RAW mode and syncs to server.
  await page.evaluate(async({book,id})=>{const {db}=await import('/src/core/db.ts');await db.progress.put({bookId:book,chapterId:id,paragraph:0,offset:0,revision:1,reading:true,updatedAt:Date.now()+1000});},{book,id:ids[2]});
  await sync(page);
  // Device B has stale local chapter 1 (without having synced yet) and opens /read/{book} directly.
  const other=await otherContext.newPage();
  await seed(other,false);
  await other.evaluate(async({book,id})=>{const {db}=await import('/src/core/db.ts');await db.progress.put({bookId:book,chapterId:id,paragraph:0,offset:0,revision:1,reading:true,updatedAt:10});},{book,id:ids[0]});
  await other.goto(`/read/${book}`,{waitUntil:'domcontentloaded'});
  await expect(other).toHaveURL(new RegExp(readerRoutePath({kind:'read',bookId:book,chapterId:ids[2]})+'$'));
  await expect(other.locator('.prose')).toContainText('丙');
  // Now Device A moves to chapter 2 with a newer timestamp while Device B stays open on chapter 3.
  await page.evaluate(async({book,id})=>{const {db}=await import('/src/core/db.ts');await db.progress.put({bookId:book,chapterId:id,paragraph:0,offset:0,revision:1,reading:true,updatedAt:Date.now()+5000});},{book,id:ids[1]});
  await sync(page);
  await sync(other);
  // Device B does not auto-jump, shows the prompt banner, and jumps cleanly when clicked.
  await expect(other.locator('.prose')).toContainText('丙');
  const banner=other.getByText(/Mốc đọc mới từ thiết bị khác: Chương 2/);
  await expect(banner).toBeVisible();
  await other.getByRole('button',{name:'Chuyển đến',exact:true}).click();
  await expect(other).toHaveURL(new RegExp(readerRoutePath({kind:'read',bookId:book,chapterId:ids[1]})+'$'));
  await expect(other.locator('.prose')).toContainText('乙');
  await expect(banner).toBeHidden();
 }finally{await otherContext.close();}
});

test('first open of a cloud-only book pulls synced bookmark before Reader mounts and never overwrites with chapter 1',async({page})=>{
 const server=store(),puts:any[]=[];
 const bookData={id:book,title:'Truyện Kho chung',author:'',status:'ready',createdAt:1,updatedAt:1,chapterCount:3,charCount:240};
 const chaptersData=ids.map((id,i)=>({bookId:book,id,order:i,title:'Chương '+(i+1),text:texts[i],revision:1,sourceId:''}));
 const snapshot=JSON.stringify({format:'thu-phong-cloud',version:1,book:bookData,chapters:chaptersData,names:[]});
 const snapshotBytes=Buffer.from(snapshot,'utf-8');
 const {createHash}=await import('node:crypto');
 const sha=createHash('sha256').update(snapshotBytes).digest('hex');
 const remoteProgress={bookId:book,chapterId:ids[2],paragraph:0,offset:0,revision:1,reading:true,updatedAt:Date.now()-60000};
 const progressId=createHash('sha256').update(JSON.stringify(['progress',book,''])).digest('hex');
 server.revision=1;
 server.rows.set(progressId,{id:progressId,revision:1,record:{kind:'progress',bookId:book,key:'',value:remoteProgress}});

 await page.context().route('**/api/**',r=>r.fulfill({status:503}));
 await page.context().route('**/api/prompts**',r=>r.fulfill({json:{revision:0,rows:[]}}));
 await page.context().route(/\/api\/cloud\/deletions/,r=>r.fulfill({json:{ids:[],cursor:null}}));
 await page.context().route(/\/api\/cloud\/books\/[^/?]+$/,r=>r.fulfill({body:snapshotBytes,headers:{'Content-Type':'application/json'}}));
 await page.context().route(/\/api\/cloud\/books(?:\?|$)/,r=>r.fulfill({json:{books:[{id:book,title:bookData.title,sha256:sha,bytes:snapshotBytes.byteLength,updatedAt:1}],cursor:null,public:true}}));
 await page.context().route(/\/api\/state(?:\?|$)/,r=>{
  const req=r.request(),url=new URL(req.url());
  if(req.method()==='GET'){
   if(url.searchParams.has('head'))return r.fulfill({json:{changesV1:true,revision:server.revision}});
   const scope=url.searchParams.get('book')??'',after=Number(url.searchParams.get('after')??0);
   const rows=[...server.rows.values()].filter(row=>(row.record.bookId??'')===scope&&row.revision>after);
   return r.fulfill({json:{rows,cursor:server.revision,more:false}});
  }
  const input=req.postDataJSON();puts.push(input.record);
  const old=server.rows.get(input.id);if((old?.revision??0)!==input.baseRevision)return r.fulfill({status:409,json:{row:old}});
  const row={id:input.id,record:input.record,revision:++server.revision};server.rows.set(input.id,row);return r.fulfill({json:{row}});
 });

 await page.goto('/',{waitUntil:'domcontentloaded'});
 await expect(page.getByRole('heading',{name:'Truyện Kho chung'})).toBeVisible();
 await page.getByRole('link',{name:'Mở sách →',exact:true}).click();
 await expect(page).toHaveURL(new RegExp(readerRoutePath({kind:'read',bookId:book,chapterId:ids[2]})+'$'));
 await expect(page.locator('.prose')).toContainText('丙');
 // Wait past the 80ms restore delay and verify no spurious overwrite to chapter 1 occurred.
 await page.waitForTimeout(300);
 expect((await progress(page))?.chapterId).toBe(ids[2]);
 expect(puts.filter(r=>r.kind==='progress')).toEqual([]);
 // Clicking back flushes if user advances to another chapter (chapter 2) right before leaving.
 await page.getByRole('link',{name:'← Chương trước'}).first().click();
 await expect(page.locator('.prose')).toContainText('乙');
 await page.waitForTimeout(150);
 await page.getByRole('link',{name:'← Tủ sách'}).click();
 await expect.poll(()=>puts.some(r=>r.kind==='progress'&&r.value?.chapterId===ids[1])).toBe(true);
});
