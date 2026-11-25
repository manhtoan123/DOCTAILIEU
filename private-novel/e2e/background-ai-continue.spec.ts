import {test,expect,type Page} from '@playwright/test';
import {readFileSync} from 'node:fs';

const mp3Base64 = readFileSync(new URL('../tests/fixtures/tts-continuous.mp3',import.meta.url)).toString('base64');
const BOOK_ID = '51000000-0000-4000-8000-000000000001';
const CH_IDS = [0,1].map(i=>`52000000-0000-4000-8000-00000000000${i}`);
const CH_TEXTS = [
  '韩立踏入山谷，灵气扑面而来。',
  '山谷深处隐约传来钟声。',
];
const CH_TRANSLATED = [
  'Hàn Lập bước vào sơn cốc, linh khí ập thẳng vào mặt.',
  'Từ sâu trong sơn cốc mơ hồ vọng lại tiếng chuông.',
];

async function setupBaseRoutes(page:Page){
  await page.route('**/api/**',r=>r.fulfill({status:503}));
  await page.route('**/api/cloud/**',r=>r.fulfill({
    json:r.request().url().includes('dictionaries')
      ?{version:1,dictionaries:[]}
      :{books:[],ids:[],cursor:null,public:true},
  }));
  await page.route('**/api/prompts**',r=>r.fulfill({json:{revision:0,rows:[]}}));
  await page.route(/\/api\/state(?:\?|$)/,r=>{
    if(r.request().method()==='GET')return r.fulfill({json:{rows:[],cursor:0,more:false}});
    const input=r.request().postDataJSON();
    return r.fulfill({json:{row:{id:input.id,record:input.record,revision:1}}});
  });
}

async function seedBook(page:Page){
  await page.goto('/',{waitUntil:'domcontentloaded'});
  await page.evaluate(async({bookId,ids,texts})=>{
    const {db}=await import('/src/core/db.ts');
    const {AI_DEFAULTS}=await import('/src/features/ai/services/ai-reading.ts');
    const {offlinePreloadStore}=await import('/src/features/ai/services/offline-preload-store.ts');
    await offlinePreloadStore.deleteDatabase();
    await db.books.put({id:bookId,title:'Truyện Dịch Nền',author:'Tác giả',status:'ready',createdAt:1,updatedAt:1,chapterCount:2,charCount:80});
    await db.chapters.bulkPut(ids.map((id,i)=>({bookId,id,order:i,title:`Chương ${i+1}`,text:texts[i],revision:1,sourceId:'src'})));
    await db.settings.put({key:'reader-options',value:{preloadAi:false,autoNext:false}});
    await db.settings.put({key:`ai-book-settings:${bookId}`,value:{...AI_DEFAULTS,model:'gemini-3.5-flash',modelMode:'fixed'}});
    await db.progress.put({bookId,chapterId:ids[0],paragraph:0,offset:0,revision:1,updatedAt:1});
  },{bookId:BOOK_ID,ids:CH_IDS,texts:CH_TEXTS});
}

test('chapter AI translation continues after leaving Reader, shows live banner on Library, and reopens with 0 extra AI calls',async({page})=>{
  await setupBaseRoutes(page);
  let aiCalls=0;
  let releaseAi!:()=>void;
  const aiGate=new Promise<void>(r=>{releaseAi=r;});
  let hitAi!:()=>void;
  const aiStarted=new Promise<void>(r=>{hitAi=r;});

  await page.route('**/api/ai/translate',async r=>{
    aiCalls++;
    const input=r.request().postDataJSON() as {model:string;text:string};
    hitAi();
    await aiGate;
    const idx=CH_TEXTS.findIndex(t=>input.text.includes(t));
    await r.fulfill({json:{model:input.model,result:idx>=0?CH_TRANSLATED[idx]:'Dịch',finishReason:'STOP',inputTokens:10,outputTokens:20}}).catch(()=>{});
  });

  try{
    await seedBook(page);
    await page.goto(`/read/${BOOK_ID}/${CH_IDS[0]}`,{waitUntil:'domcontentloaded'});
    await page.getByRole('button',{name:'Dịch AI',exact:true}).click();
    await aiStarted;

    // Exit Reader to Tủ sách while chapter 1 is still translating!
    await page.getByRole('link',{name:'← Tủ sách'}).click();
    await expect(page.getByRole('heading',{name:'Tủ sách'})).toBeVisible();

    // Live background translation banner appears on Tủ sách with progress & no overflow.
    const card=page.locator('.bg-activity-card[data-kind="chapter"]');
    await expect(card).toBeVisible();
    await expect(card).toContainText('Đang dịch AI · Truyện Dịch Nền');
    await expect(card).toContainText('Chương 1');
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(2);

    // Complete AI response while STILL on Tủ sách.
    releaseAi();
    await expect(card).toContainText('Đã dịch xong · Truyện Dịch Nền');
    await expect(card.getByRole('button',{name:'Đọc ngay'})).toBeVisible();

    // Reopen straight into AI chapter with ZERO duplicate AI requests!
    await card.getByRole('button',{name:'Đọc ngay'}).click();
    await expect(page.locator('.prose')).toContainText(CH_TRANSLATED[0]);
    expect(aiCalls).toBe(1);
  }finally{
    releaseAi();
  }
});

test('offline preload continues when leaving StoryDetail to Library and displays live two-phase banner + Stop',async({page})=>{
  await setupBaseRoutes(page);
  let releaseCh2!:()=>void;
  const ch2Gate=new Promise<void>(r=>{releaseCh2=r;});
  let hitCh2!:()=>void;
  const ch2Started=new Promise<void>(r=>{hitCh2=r;});

  await page.route('**/api/ai/translate',async r=>{
    const input=r.request().postDataJSON() as {model:string;text:string};
    const idx=CH_TEXTS.findIndex(t=>input.text.includes(t));
    if(idx===1){
      hitCh2();
      await ch2Gate;
    }
    await r.fulfill({json:{model:input.model,result:idx>=0?CH_TRANSLATED[idx]:'Dịch',finishReason:'STOP',inputTokens:10,outputTokens:20}}).catch(()=>{});
  });
  await page.route('**/api/tts',r=>r.fulfill({json:{success:true,data:mp3Base64}}));

  try{
    await seedBook(page);
    await page.goto(`/book/${BOOK_ID}`,{waitUntil:'domcontentloaded'});
    const panel=page.locator('details.offline-preload');
    await panel.locator('summary').click();
    await panel.getByLabel('Tải kèm Audio TTS').check();
    await panel.getByRole('button',{name:/Bắt đầu tải 2 chương AI \+ Audio/}).click();
    await ch2Started;

    // Leave StoryDetail back to Tủ sách while preload is still running!
    await page.getByRole('link',{name:'← Tủ sách'}).click();
    await expect(page.getByRole('heading',{name:'Tủ sách'})).toBeVisible();

    const card=page.locator('.bg-activity-card[data-kind="offline"]');
    await expect(card).toBeVisible();
    await expect(card).toContainText('Tải trước offline · Truyện Dịch Nền');
    await expect(card).toContainText('Bước 1/2');

    // Verify no overflow across light / sepia / dark themes.
    for(const theme of ['light','sepia','dark'] as const){
      await page.evaluate(t=>{document.documentElement.dataset.uiTheme=t;},theme);
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(2);
    }

    // Release chapter 2 -> finishes AI + Audio completely in the background on Tủ sách!
    releaseCh2();
    await expect(card).toContainText('Hoàn tất tải offline · Truyện Dịch Nền');
    await expect(card).toContainText('Hoàn tất: đã lưu 2/2 chương AI');

    // Clicking Xem jumps back to StoryDetail with OfflinePreloadPanel already open.
    await card.getByRole('button',{name:'Xem'}).click();
    await expect(page.locator('details.offline-preload[open]')).toBeVisible();
  }finally{
    releaseCh2();
  }
});
