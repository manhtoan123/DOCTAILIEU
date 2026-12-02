import {test,expect,type Page} from '@playwright/test';
async function seed(page:Page){
 await page.route('**/api/**',r=>r.fulfill({status:503}));await page.goto('/',{waitUntil:'domcontentloaded'});
 await page.evaluate(async()=>{const database=await new Promise<IDBDatabase>((resolve,reject)=>{const open=indexedDB.open('thu-phong-v1');open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);});
  try{await new Promise<void>((resolve,reject)=>{const tx=database.transaction(['books','chapters','settings'],'readwrite'),settings=tx.objectStore('settings'),defaults={systemPrompt:'Dịch tiểu thuyết sang tiếng Việt.',userPromptTemplate:'{{name}}Nguồn: {{text}}',model:'gemini-3.5-flash',temperature:0};
   tx.objectStore('books').put({id:'selected-model',title:'Model tổng hợp',author:'',status:'ready',createdAt:1,updatedAt:1,charCount:4,chapterCount:1});tx.objectStore('chapters').put({id:'selected-model-1',bookId:'selected-model',title:'Chương 1',order:0,text:'原文来了',revision:1,sourceId:''});
   settings.put({key:'reader-options',value:{preloadAi:false,aiBufferTier:{enabled:false}}});settings.put({key:'ai-book-settings:selected-model',value:{...defaults,model:'gemini-3.7-flash',fallbackModels:['gemini-2.5-flash']}});
   settings.put({key:'prompt-stock-v1',value:{version:1,defaultProfileId:'default',profiles:[{id:'default',title:'Mặc định',updatedAt:1,settings:defaults},{id:'other',title:'Prompt khác',updatedAt:2,settings:{...defaults,model:'gemini-2.5-flash',systemPrompt:'Dịch tổng hợp.'}}]}});
   tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);
  });}finally{database.close();}
 });await page.goto('/read/selected-model/selected-model-1',{waitUntil:'domcontentloaded'});await expect(page.locator('.reader-book-heading h1')).toHaveText('Model tổng hợp');
}
const panel=async(page:Page)=>{await page.getByRole('button',{name:'Tùy chỉnh prompt và model',exact:true}).click();return page.getByRole('dialog',{name:'Dịch AI',exact:true});};
test('model picker persists through prompt switch/reload and retries only the chosen Qwen model',async({page})=>{
 await seed(page);const dialog=await panel(page);await dialog.getByLabel('Model',{exact:true}).selectOption('qwen/qwen3.8-27b');await expect(dialog.getByLabel('Model',{exact:true})).toHaveValue('qwen/qwen3.8-27b');await dialog.getByLabel('Chọn prompt',{exact:true}).selectOption('other');await expect(dialog.getByLabel('Model',{exact:true})).toHaveValue('qwen/qwen3.8-27b');await page.reload({waitUntil:'domcontentloaded'});const restored=await panel(page);await expect(restored.getByLabel('Model',{exact:true})).toHaveValue('qwen/qwen3.8-27b');await restored.getByRole('button',{name:'Ẩn Dịch AI'}).click();
 const models:string[]=[];await page.route('**/api/ai/translate',r=>{const input=r.request().postDataJSON();models.push(input.model);return models.length===1?r.fulfill({status:503,json:{error:'ai_upstream_error'}}):r.fulfill({json:{model:input.model,result:'Bản dịch đúng model đã chọn.',finishReason:'STOP',inputTokens:1,outputTokens:1}});});
 await page.getByRole('button',{name:'Dịch AI',exact:true}).click();await expect(page.locator('.prose')).toContainText('Bản dịch đúng model đã chọn.');expect(models).toEqual(['qwen/qwen3.8-27b','qwen/qwen3.8-27b']);
});
test('long Retry-After schedules the same-model retry and Stop cancels it',async({page})=>{
 await seed(page);await page.clock.install();const models:string[]=[];await page.route('**/api/ai/translate',r=>{models.push(r.request().postDataJSON().model);return r.fulfill({status:429,headers:{'Retry-After':'60'},json:{error:'ai_rate_limited'}});});await page.getByRole('button',{name:'Dịch AI',exact:true}).click();await expect.poll(()=>models.length).toBe(1);const dialog=await panel(page);await expect(dialog.getByText(/Tự thử lại sau/)).toBeVisible();await dialog.getByRole('button',{name:'Dừng chương này',exact:true}).first().click();await page.clock.runFor(61000);expect(models).toEqual(['gemini-3.7-flash']);await expect(dialog.getByLabel('Chương này',{exact:true})).toContainText('Đã dừng');
});

test('switching fixed model during active retry applies immediately even on rapid consecutive picks',async({page})=>{
 await seed(page);
 const models:string[]=[];
 await page.route('**/api/ai/translate',route=>{
  const model=route.request().postDataJSON().model as string;
  models.push(model);
  if(model==='gemini-3.7-flash'){
   return route.fulfill({status:429,headers:{'Retry-After':'60'},json:{error:'ai_rate_limited'}});
  }
  return route.fulfill({json:{model,result:`Bản dịch từ ${model}.`,finishReason:'STOP',inputTokens:1,outputTokens:1}});
 });
 await page.getByRole('button',{name:'Dịch AI',exact:true}).click();
 await expect.poll(()=>models).toEqual(['gemini-3.7-flash']);
 const dialog=await panel(page);
 await expect(dialog.getByText(/Tự thử lại sau/)).toBeVisible();
 const select=dialog.getByLabel('Model',{exact:true});
 await select.selectOption('gemini-2.5-flash');
 await select.selectOption('qwen/qwen3.8-27b');
 await expect(select).toHaveValue('qwen/qwen3.8-27b');
 await expect(page.locator('.prose')).toContainText('Bản dịch từ qwen/qwen3.8-27b.');
 expect(models.at(-1)).toBe('qwen/qwen3.8-27b');
 await page.reload({waitUntil:'domcontentloaded'});
 const restored=await panel(page);
 await expect(restored.getByLabel('Model',{exact:true})).toHaveValue('qwen/qwen3.8-27b');
});

test('switching fixed model on a completed chapter keeps it until Retranslate uses the new model',async({page})=>{
 await seed(page);
 const models:string[]=[];
 await page.route('**/api/ai/translate',route=>{
  const model=route.request().postDataJSON().model as string;
  models.push(model);
  return route.fulfill({json:{model,result:`Hoàn tất bởi ${model}.`,finishReason:'STOP',inputTokens:1,outputTokens:1}});
 });
 await page.getByRole('button',{name:'Dịch AI',exact:true}).click();
 await expect(page.locator('.prose')).toContainText('Hoàn tất bởi gemini-3.7-flash.');
 expect(models).toEqual(['gemini-3.7-flash']);
 const dialog=await panel(page);
 await dialog.getByLabel('Model',{exact:true}).selectOption('qwen/qwen3.8-27b');
 await expect(dialog.getByLabel('Model',{exact:true})).toHaveValue('qwen/qwen3.8-27b');
 await expect(page.locator('.prose')).toContainText('Hoàn tất bởi gemini-3.7-flash.');
 expect(models).toEqual(['gemini-3.7-flash']);
 await dialog.getByRole('button',{name:'Dịch lại chương này',exact:true}).click();
 await expect(page.locator('.prose')).toContainText('Hoàn tất bởi qwen/qwen3.8-27b.');
 expect(models).toEqual(['gemini-3.7-flash','qwen/qwen3.8-27b']);
});

test.describe('custom automatic model list',()=>{
 test.use({serviceWorkers:'block'});

 test('persists the Hydrogen preset and skips disabled models in Reader',async({page})=>{
  await seed(page);
  await page.goto('/settings/ai');
  await page.getByRole('button',{name:'Model & API keys',exact:true}).click();
  const list=page.getByRole('list',{name:'Thứ tự model dự phòng'});
  const hydrogen=list.getByRole('switch',{name:/Gemini 4 Hydrogen/});
  const flash38=list.getByRole('switch',{name:/Gemini 3\.8 Flash/});
  await page.getByRole('button',{name:'Dùng dãy ưu tiên Hydrogen'}).click();
  await expect(hydrogen).toBeChecked();
  expect(await list.locator('[data-ai-model-id]').evaluateAll(rows=>rows.slice(0,8).map(row=>row.getAttribute('data-ai-model-id')))).toEqual([
   'gemini-4-hydrogen','gemini-3.8-flash','gemini-3.7-flash','gemini-3.5-flash','gemma-4-31b-it','gemma-4-26b-a4b-it','gemini-2.5-flash','qwen/qwen3.8-27b',
  ]);
  await expect(list.getByRole('switch',{name:/Gemini 3\.1 Pro/})).not.toBeChecked();
  await flash38.uncheck();
  await expect(flash38).not.toBeChecked();
  await expect(flash38).toBeEnabled();
  await page.reload();
  await page.getByRole('button',{name:'Model & API keys',exact:true}).click();
  await expect(flash38).not.toBeChecked();
  await expect(hydrogen).toBeChecked();
  await expect(list.getByRole('button',{name:'Đưa Gemini 4 Hydrogen lên'})).toBeDisabled();
  expect(await list.evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);
  await page.goto('/read/selected-model/selected-model-1');
  const dialog=await panel(page);
  const auto=dialog.getByRole('button',{name:'Tự động hạ model'});
  await auto.click();
  await expect(auto).toHaveAttribute('aria-pressed','true');
  await dialog.getByRole('button',{name:'Ẩn Dịch AI'}).click();
  const models:string[]=[];
  await page.route('**/api/ai/translate',route=>{
   const model=route.request().postDataJSON().model;
   models.push(model);
   return model==='gemini-4-hydrogen'?route.fulfill({status:503,json:{error:'ai_upstream_error'}}):
    route.fulfill({json:{model,result:'Bản dịch sau khi chuyển model.',finishReason:'STOP',inputTokens:1,outputTokens:1}});
  });
  await page.getByRole('button',{name:'Dịch AI',exact:true}).click();
  await expect(page.locator('.prose')).toContainText('Bản dịch sau khi chuyển model.');
  expect(models).toEqual(['gemini-4-hydrogen','gemini-3.7-flash']);
  await page.goto('/settings/ai');
  await page.getByRole('button',{name:'Model & API keys',exact:true}).click();
  const flash37=list.getByRole('switch',{name:/Gemini 3\.7 Flash/});
  await flash37.uncheck();
  await expect(flash37).not.toBeChecked();
  await expect(flash37).toBeEnabled();
  await page.goto('/read/selected-model/selected-model-1');
  await page.getByRole('button',{name:'Dịch AI',exact:true}).click();
  await expect(page.locator('.prose')).toContainText('Bản dịch sau khi chuyển model.');
  expect(models).toEqual(['gemini-4-hydrogen','gemini-3.7-flash']);
  await page.goto('/settings/ai');
  const isApp=await page.evaluate(()=>document.documentElement.dataset.surface==='app');
  const settingsNav=page.getByRole('navigation',{name:'Nhóm cài đặt',exact:true});
  for(const [theme,label] of [['light','Trắng'],['sepia','Giấy'],['dark','Tối']]){
   if(isApp)await page.getByRole('button',{name:'← Cài đặt',exact:true}).click();
   await settingsNav.getByRole('button',{name:'Giao diện',exact:true}).click();
   await page.getByRole('group',{name:'Màu giao diện'}).getByRole('button',{name:label,exact:true}).click();
   await expect(page.locator('html')).toHaveAttribute('data-ui-theme',theme);
   if(isApp)await page.getByRole('button',{name:'← Cài đặt',exact:true}).click();
   await settingsNav.getByRole('button',{name:'Dịch AI & Prompt',exact:true}).click();
   await page.getByRole('button',{name:'Model & API keys',exact:true}).click();
   await expect(hydrogen).toBeChecked();
   await expect(flash38).not.toBeChecked();
   await expect(list.getByRole('button',{name:'Đưa Gemini 4 Hydrogen lên'})).toBeDisabled();
   await hydrogen.focus();
   await expect(hydrogen).toBeFocused();
  }
 });
});
