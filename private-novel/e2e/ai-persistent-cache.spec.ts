import {test,expect,type Page} from '@playwright/test';
const book='persistent-book',chapter='persistent-chapter',chapter2='persistent-chapter-2',raw='第1章\n林儿走到山门。',raw2='第2章\n林儿推开大殿。';
async function seed(page:Page){
  await page.route('**/api/cloud/**',r=>r.fulfill({json:r.request().url().includes('dictionaries')?{version:1,dictionaries:[]}:r.request().url().includes('deletions')?{ids:[],cursor:null}:{books:[],cursor:null}}));
  await page.route('**/api/prompts**',r=>r.fulfill({json:{revision:0,rows:[]}}));
  await page.route(/\/api\/state(?:\?|$)/,r=>r.fulfill({json:{rows:[],cursor:0,more:false}}));
  await page.goto('/');await page.evaluate(async({book,chapter,chapter2,raw,raw2})=>{
    const {db}=await import('/src/core/db.ts');
    const {AI_DEFAULTS}=await import('/src/features/ai/services/ai-reading.ts');
    const {aiTranslationStore}=await import('/src/features/ai/services/ai-translation-store.ts');
    await aiTranslationStore.deleteDatabase();
    await db.books.put({id:book,title:'AI cache fixture',author:'',status:'ready',createdAt:1,updatedAt:1,chapterCount:2,charCount:raw.length+raw2.length});
    await db.chapters.bulkPut([
      {id:chapter,bookId:book,title:'第1章',order:0,text:raw,revision:1,sourceId:''},
      {id:chapter2,bookId:book,title:'第2章',order:1,text:raw2,revision:1,sourceId:''},
    ]);
    await db.names.put({id:'cache-name',bookId:book,key:'林儿',value:'Lâm Nhi'});
    await db.settings.put({key:'reader-options',value:{preloadAi:false,autoNext:false}});
    await db.settings.put({key:'prompt-stock-v1',value:{version:1,defaultProfileId:'default',profiles:[
      {id:'default',title:'Mặc định',updatedAt:1,settings:AI_DEFAULTS},
      {id:'custom-p',title:'Prompt văn phong mới',updatedAt:2,settings:{...AI_DEFAULTS,systemPrompt:'Dịch cổ phong trang trọng.',userPromptTemplate:'Mới:\n{{name}}\n{{text}}'}},
    ]}});
    await db.progress.put({bookId:book,chapterId:chapter,revision:1,paragraph:0,offset:0,updatedAt:1});
  },{book,chapter,chapter2,raw,raw2});await page.goto(`/read/${book}/${chapter}`);
}
const result=(text:string,model:string)=>({result:text,model,finishReason:'STOP',inputTokens:10,outputTokens:10});
async function cacheCount(page:Page){return page.evaluate(async()=>{const{db}=await import('/src/core/db.ts');return db.settings.where('key').startsWith('ai-reading-cache:v1:').count();});}
async function durableCount(page:Page){return page.evaluate(async()=>{const{aiTranslationStore}=await import('/src/features/ai/services/ai-translation-store.ts');return aiTranslationStore.count();});}

test('completed AI survives shelf remount and reload in AI mode without another network translation or RAW/progress writes',async({page})=>{
  let calls=0;await page.route('**/api/ai/translate',r=>{calls++;return r.fulfill({json:result('Lâm Nhi đến sơn môn.',r.request().postDataJSON().model)});});
  await seed(page);const before=await page.evaluate(async()=>{const{db}=await import('/src/core/db.ts');return {chapter:await db.chapters.get('persistent-chapter'),progress:await db.progress.get('persistent-book')};});
  await page.getByRole('button',{name:'Dịch AI',exact:true}).click();await expect(page.locator('.prose')).toContainText('Lâm Nhi đến sơn môn.');await expect.poll(()=>durableCount(page)).toBe(1);await expect.poll(()=>cacheCount(page)).toBe(1);
  // Leave Reader to Library and reopen via Mở sách -> restores AI mode & translation immediately with 0 AI calls.
  await page.getByRole('link',{name:'← Tủ sách',exact:true}).click();await page.getByRole('link',{name:'Mở sách →',exact:true}).click();
  await expect(page.getByRole('button',{name:'Dịch AI',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.prose')).toContainText('Lâm Nhi đến sơn môn.');expect(calls).toBe(1);
  // Full reload restores AI mode & translation with 0 AI calls.
  await page.reload();
  await expect(page.getByRole('button',{name:'Dịch AI',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.prose')).toContainText('Lâm Nhi đến sơn môn.');expect(calls).toBe(1);
  const after=await page.evaluate(async()=>{const{db}=await import('/src/core/db.ts');return {chapter:await db.chapters.get('persistent-chapter'),progress:await db.progress.get('persistent-book')};});
  expect(after.chapter).toEqual(before.chapter);expect(after.progress?.paragraph).toBe(before.progress?.paragraph);
});

test('Model, Prompt and matched Name changes preserve completed AI across chapter switches and reload; only Retranslate triggers AI',async({page})=>{
  const requests:{model:string;systemPrompt:string;names:Record<string,string>;text:string}[]=[];
  await page.route('**/api/ai/translate',r=>{
    const req=r.request().postDataJSON();
    requests.push(req);
    const nameVal=req.names['林儿']??'Không tên';
    const body=req.text.includes('第2章')?`${nameVal} đẩy cửa đại điện.`:`${nameVal} đến sơn môn.`;
    return r.fulfill({json:result(body,req.model)});
  });
  await seed(page);
  await page.getByRole('button',{name:'Dịch AI',exact:true}).click();
  await expect(page.locator('.prose')).toContainText('Lâm Nhi đến sơn môn.');
  expect(requests).toHaveLength(1);

  // Switch Model, switch Prompt in AiPanel, and update matched Name in DB + add unused Name.
  await page.getByRole('button',{name:'Tùy chỉnh prompt và model',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Dịch AI',exact:true});
  await dialog.getByLabel('Chọn prompt',{exact:true}).selectOption('custom-p');
  await dialog.getByLabel('Model',{exact:true}).selectOption('gemini-3.8-flash');
  await dialog.getByRole('button',{name:'Ẩn Dịch AI'}).click();
  await page.evaluate(async()=>{
    const {db}=await import('/src/core/db.ts');
    await db.names.update('cache-name',{value:'Tên Mới'});
    await db.names.put({id:'unused-name',bookId:'persistent-book',key:'未出现',value:'Unused'});
  });

  // Current chapter stays unchanged; full reload & chapter switch keep completed ch1 with 0 extra AI requests.
  await page.reload();
  await expect(page.getByRole('button',{name:'Dịch AI',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.prose')).toContainText('Lâm Nhi đến sơn môn.');
  expect(requests).toHaveLength(1);

  // Untranslated chapter 2 automatically uses the new Prompt, Model, and Name.
  await page.getByRole('link',{name:'Chương sau →'}).first().click();
  await expect(page.locator('.prose')).toContainText('Tên Mới đẩy cửa đại điện.');
  expect(requests).toHaveLength(2);
  expect(requests[1].model).toBe('gemini-3.8-flash');
  expect(requests[1].systemPrompt).toContain('Dịch cổ phong trang trọng.');
  expect(requests[1].names['林儿']).toBe('Tên Mới');

  // Switch back to chapter 1 -> still shows saved translation without retranslating!
  await page.getByRole('link',{name:'← Chương trước'}).first().click();
  await expect(page.locator('.prose')).toContainText('Lâm Nhi đến sơn môn.');
  expect(requests).toHaveLength(2);

  // Explicit Retranslate button triggers 1 fresh translation using the updated Model/Prompt/Name and persists it.
  await page.getByRole('button',{name:'Tùy chỉnh prompt và model',exact:true}).click();
  await page.getByRole('button',{name:'Dịch lại chương này',exact:true}).click();
  await expect(page.locator('.prose')).toContainText('Tên Mới đến sơn môn.');
  await expect(page.getByRole('button',{name:'Dừng chương này',exact:true})).toHaveCount(0);
  expect(requests).toHaveLength(3);
  await page.reload();
  await expect(page.locator('.prose')).toContainText('Tên Mới đến sơn môn.');
  expect(requests).toHaveLength(3);
});

test('cancelled translation cannot publish a late disk cache entry or replace RAW',async({page})=>{
  let release!:()=>void;const held=new Promise<void>(resolve=>{release=resolve;});
  await page.route('**/api/ai/translate',async r=>{await held;await r.fulfill({json:result('Kết quả muộn.',r.request().postDataJSON().model)}).catch(()=>{});});
  await seed(page);const requested=page.waitForRequest('**/api/ai/translate');await page.getByRole('button',{name:'Dịch AI',exact:true}).click();await requested;
  await page.getByRole('button',{name:'Bản gốc',exact:true}).click();release();await expect(page.locator('.prose')).toContainText('林儿走到山门');
  await page.waitForTimeout(300);expect(await cacheCount(page)).toBe(0);expect(await durableCount(page)).toBe(0);await expect(page.locator('.prose')).not.toContainText('Kết quả muộn');
});

test('native cache storage failure still shows translation and durable QuotaExceededError warns user cleanly',async({page})=>{
  await page.route('**/api/ai/translate',r=>r.fulfill({json:result('Vẫn đọc được bản dịch.',r.request().postDataJSON().model)}));await seed(page);
  await page.evaluate(async()=>{const{db}=await import('/src/core/db.ts');const backend=db.backendDB(),transaction=backend.transaction.bind(backend);backend.transaction=((stores:string|string[],...rest:any[])=>{if(Array.isArray(stores)&&stores.length===3&&['settings','books','chapters'].every(s=>stores.includes(s))&&rest[0]==='readwrite')throw new DOMException('Synthetic quota','QuotaExceededError');return transaction(stores,...rest);}) as typeof backend.transaction;});
  await page.getByRole('button',{name:'Dịch AI',exact:true}).click();await expect(page.locator('.prose')).toContainText('Vẫn đọc được bản dịch.');expect(await cacheCount(page)).toBe(0);

  // Now simulate QuotaExceededError specifically on durable IndexedDB store (`translations`) on chapter 2.
  await page.evaluate(()=>{
    const origPut=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(this:IDBObjectStore,...args:Parameters<typeof origPut>){
      if(this.name==='translations')throw new DOMException('Quota exceeded','QuotaExceededError');
      return origPut.apply(this,args);
    };
  });
  await page.getByRole('link',{name:'Chương sau →'}).first().click();
  await expect(page.locator('.prose')).toContainText('Vẫn đọc được bản dịch.');
  await expect(page.locator('.toast')).toContainText('Bộ nhớ thiết bị đã đầy');
});

test('retains >105 durable chapters and promotes legacy ai-reading-cache:v1:* across Model/Prompt/Name edits + reload with 0 AI calls',async({page})=>{
  let calls=0;
  await page.route('**/api/ai/translate',r=>{calls++;return r.fulfill({status:503});});
  await page.route('**/api/cloud/**',r=>r.fulfill({json:r.request().url().includes('dictionaries')?{version:1,dictionaries:[]}:r.request().url().includes('deletions')?{ids:[],cursor:null}:{books:[],cursor:null}}));
  await page.route('**/api/prompts**',r=>r.fulfill({json:{revision:0,rows:[]}}));
  await page.route(/\/api\/state(?:\?|$)/,r=>r.fulfill({json:{rows:[],cursor:0,more:false}}));

  await page.goto('/',{waitUntil:'domcontentloaded'});
  await page.evaluate(async()=>{
    const {db}=await import('/src/core/db.ts');
    const {AI_DEFAULTS,aiReadingKey}=await import('/src/features/ai/services/ai-reading.ts');
    const {aiTranslationStore}=await import('/src/features/ai/services/ai-translation-store.ts');
    const {AI_READING_CACHE_PREFIX}=await import('/src/features/ai/services/ai-reading-cache.ts');
    await aiTranslationStore.deleteDatabase();

    const manyBook='61000000-0000-4000-8000-000000000001';
    const total=106;
    await db.books.put({id:manyBook,title:'Truyện 106 Chương',author:'',status:'ready',createdAt:1,updatedAt:1,chapterCount:total,charCount:total*20});
    const chapters=Array.from({length:total},(_,i)=>({
      id:`62000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,
      bookId:manyBook,
      order:i,
      title:`Chương ${i+1}`,
      text:`第${i+1}章\n韩立闭关修炼。`,
      revision:1,
      sourceId:'orig',
    }));
    await db.chapters.bulkPut(chapters);

    // Put chapters 1..105 in durable store (exceeds old 100-item LRU).
    for(let i=0;i<105;i++){
      const c=chapters[i];
      await aiTranslationStore.putChapter({bookId:manyBook,id:c.id,revision:1,text:c.text},{
        result:`Bản dịch bền vững chương ${i+1}.`,
        model:'gemini-3.5-flash',
        finishReason:'STOP',
        inputTokens:5,
        outputTokens:10,
      });
    }

    // Seed chapter 106 ONLY in legacy db.settings cache under an old prompt/model/name!
    const oldCh=chapters[105];
    const oldSettings={...AI_DEFAULTS,model:'gemini-2.5-flash',systemPrompt:'Prompt rất cũ'};
    const oldNames=[{key:'韩立',value:'Hàn Lập Cũ'}];
    const rawKey=aiReadingKey({bookId:manyBook,id:oldCh.id,revision:1,text:oldCh.text},oldSettings,oldNames,false);
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(rawKey))),b=>b.toString(16).padStart(2,'0')).join('');
    await db.settings.put({
      key:AI_READING_CACHE_PREFIX+digest,
      value:{
        version:1,
        bookId:manyBook,
        chapterId:oldCh.id,
        digest,
        contentDigest:'f'.repeat(64),
        accessedAt:12345,
        response:{result:'Bản dịch legacy 106 được nâng cấp.',model:'gemini-2.5-flash',finishReason:'STOP',inputTokens:5,outputTokens:10},
      },
    });

    // Current book settings & Names differ completely from legacy entry.
    await db.names.put({id:'many-name',bookId:manyBook,key:'韩立',value:'Hàn Lập Mới'});
    await db.settings.put({key:'reader-options',value:{preloadAi:false,autoNext:false}});
    await db.settings.put({key:`ai-book-settings:${manyBook}`,value:{...AI_DEFAULTS,model:'gemini-3.8-flash',systemPrompt:'Prompt mới tinh'}});
    await db.progress.put({bookId:manyBook,chapterId:chapters[0].id,revision:1,paragraph:0,offset:0,mode:'ai',reading:true,updatedAt:Date.now()});
  });

  // Open chapter 1 via /read/{book} (>105 chapters in durable store, resumes AI mode automatically) -> 0 AI calls!
  await page.goto('/read/61000000-0000-4000-8000-000000000001',{waitUntil:'domcontentloaded'});
  await expect(page.getByRole('button',{name:'Dịch AI',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.prose')).toContainText('Bản dịch bền vững chương 1.');
  expect(calls).toBe(0);

  // Open legacy chapter 106 -> click Dịch AI -> hits & promotes even with different Model/Prompt/Name -> reload stays in AI mode with 0 AI calls!
  await page.goto('/read/61000000-0000-4000-8000-000000000001/62000000-0000-4000-8000-000000000106',{waitUntil:'domcontentloaded'});
  await page.getByRole('button',{name:'Dịch AI',exact:true}).click();
  await expect(page.locator('.prose')).toContainText('Bản dịch legacy 106 được nâng cấp.');
  await expect.poll(()=>durableCount(page)).toBe(106);
  await page.reload({waitUntil:'domcontentloaded'});
  await expect(page.getByRole('button',{name:'Dịch AI',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.prose')).toContainText('Bản dịch legacy 106 được nâng cấp.');
  expect(calls).toBe(0);
});
