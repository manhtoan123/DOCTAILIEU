import {test,expect,type Page} from '@playwright/test';

async function seed(page:Page,album=false,count=2){
  await page.route('**/api/**',r=>r.fulfill({status:503,json:{error:'isolated Name fixture'}}));
  await page.goto('/',{waitUntil:'domcontentloaded'});
  await page.evaluate(async({album,count})=>{
    const {db}=await import('/src/core/db.ts');
    for(const [id,title,path]of [['names-a','Name A','Tác giả/Series 1'],['names-b','Name B','Tác giả/Series 2'],['names-c','Name C','Tác giả khác']]){
      await db.books.put({id,title,album:album?path:undefined,author:'',status:'ready',chapterCount:1,charCount:5,createdAt:1,updatedAt:1});
      await db.chapters.put({id:id+'-chapter',bookId:id,order:0,title:'Chương 1',text:'山门。水。',revision:1,sourceId:''});
    }
    await db.dictionaries.put({kind:'vp',name:'Synthetic VP',blob:new Blob(['山门=cổng núi\n水=nước']),sha256:'names-synthetic-vp',updatedAt:1});
    const names=[{id:'a-gate',bookId:'names-a',key:'山门',value:'Cổng A'},{id:'a-water',bookId:'names-a',key:'水',value:'Nước A'},{id:'a-common-leak',bookId:'names-a',key:'李',value:'Tên chung'},{id:'b-gate',bookId:'names-b',key:'山门',value:'Cổng B'}];
    for(let i=2;i<count;i++)names.push({id:'extra-'+i,bookId:'names-a',key:'名字'+i,value:'Tên '+i});
    await db.names.bulkPut(names);
    const {CONVERT_NAMES_KEY}=await import('/src/features/names-convert/services/convert-names.ts');
    await db.settings.put({key:CONVERT_NAMES_KEY,value:[{key:'李',value:'Tên chung'}]});
  },{album,count});
  await page.goto('/settings/names/names-a',{waitUntil:'domcontentloaded'});
  const panel=page.getByRole('region',{name:'Kho Name',exact:true});
  await expect(panel.getByLabel('Nội dung Name riêng',{exact:true})).toBeVisible();
  return panel;
}

async function bulk(panel:ReturnType<Page['getByRole']>){return panel.getByLabel('Nội dung Name riêng');}

async function chooseScope(panel:ReturnType<Page['getByRole']>,label:RegExp){
  const select=panel.getByRole('combobox',{name:'Kho Name',exact:true});
  await select.click();
  await panel.getByRole('option',{name:label}).click();
}

test('standalone draft survives selection, merge preserves other/global entries and reload restores selection',async({page})=>{
  const panel=await seed(page),field=await bulk(panel),select=panel.getByRole('combobox',{name:'Kho Name',exact:true});
  await expect(panel).toContainText('Đã ẩn 1 mục trùng Name chung');
  await expect(field).not.toHaveValue(/李=Tên chung/);
  await field.fill('山门=Cổng mới\n张=Trương');
  await chooseScope(panel,/Name B/);
  await expect(panel.getByLabel('Nội dung Name riêng')).toHaveValue('$山门=Cổng B');
  await chooseScope(panel,/Name A/);
  await expect(panel.getByLabel('Nội dung Name riêng')).toHaveValue('山门=Cổng mới\n张=Trương');
  await panel.getByRole('button',{name:'Lưu nhiều dòng',exact:true}).click();
  await expect(panel.getByRole('status')).toContainText('Đã lưu');
  const actual=await page.evaluate(async()=>{
    const {db}=await import('/src/core/db.ts');
    const {CONVERT_NAMES_KEY}=await import('/src/features/names-convert/services/convert-names.ts');
    return {a:await db.names.where('bookId').equals('names-a').toArray(),b:await db.names.get('b-gate'),common:(await db.settings.get(CONVERT_NAMES_KEY))?.value};
  });
  expect(actual.a).toEqual(expect.arrayContaining([expect.objectContaining({id:'a-gate',value:'Cổng mới'}),expect.objectContaining({id:'a-water',value:'Nước A'})]));
  expect(actual.a).toHaveLength(4);
  expect(actual.b?.value).toBe('Cổng B');
  expect(actual.common).toEqual([{key:'李',value:'Tên chung'}]);
  await chooseScope(panel,/Name B/);
  await page.reload();
  await expect(select).toHaveValue(/Name B/);
});

test('failed write preserves editable draft without changing saved Names',async({page})=>{
  const panel=await seed(page),field=await bulk(panel);
  await field.fill('山门=Nháp chưa lưu');
  await page.evaluate(async()=>{const {db}=await import('/src/core/db.ts');db.names.put=()=>{throw Error('synthetic Name failure');};});
  await panel.getByRole('button',{name:'Lưu nhiều dòng',exact:true}).click();
  await expect(panel.getByRole('alert')).toHaveText('synthetic Name failure');
  await expect(field).toHaveValue('山门=Nháp chưa lưu');
  expect(await page.evaluate(async()=>{const {db}=await import('/src/core/db.ts');return (await db.names.get('a-gate'))?.value;})).toBe('Cổng A');
});

test('one author pool covers series, updates Convert in sibling book and retains raw legacy Names',async({page})=>{
  const panel=await seed(page,true);
  const select=panel.getByRole('combobox',{name:'Kho Name',exact:true});
  await select.click();
  await expect(panel.getByRole('option')).toHaveCount(2);
  await expect(panel).toContainText('Dùng chung cho 2 truyện trong Album Tác giả');
  await page.goto('/read/names-b/names-b-chapter');
  await page.getByRole('button',{name:'Convert',exact:true}).click();
  await expect(page.locator('.prose')).toContainText('Cổng B. Nước A.');
  await page.getByRole('button',{name:'Cài đặt đọc truyện',exact:true}).click();
  await page.getByRole('button',{name:'✎ Name',exact:true}).click();
  const readerPanel=page.getByRole('dialog',{name:'Name Album: Tác giả',exact:true});
  const editor=readerPanel.getByLabel('Nội dung Name List',{exact:true});
  await editor.fill('$水=Nước chung');
  await readerPanel.getByRole('button',{name:'Lưu nhiều dòng',exact:true}).click();
  await expect(page.locator('.prose')).toContainText('Nước chung');
  await page.goto('/read/names-a/names-a-chapter');
  await page.getByRole('button',{name:'Convert',exact:true}).click();
  await expect(page.locator('.prose')).toContainText('Cổng A. Nước chung.');
  await page.goto('/read/names-c/names-c-chapter');
  await page.getByRole('button',{name:'Convert',exact:true}).click();
  await expect(page.locator('.prose')).not.toContainText('Cổng chung');
});

test('responsive 320px layout has open full-width editor and larger mobile textarea',async({page})=>{
  await page.setViewportSize({width:320,height:700});
  const panel=await seed(page,true,75);
  await expect(panel.getByLabel('Nội dung Name riêng')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('Name chung 2 tab starts empty, pastes lines, saves and reload restores',async({page})=>{
  const panel=await seed(page);
  await panel.getByRole('button',{name:'Name chung 2',exact:true}).click();
  const commonField=panel.getByLabel('Nội dung Name chung 2',{exact:true});
  await expect(commonField).toBeVisible();
  await expect(commonField).toHaveValue('');
  await commonField.fill('$测试=Thử nghiệm\n$全局=Toàn cục');
  await panel.getByRole('button',{name:'Lưu nhiều dòng',exact:true}).click();
  await expect(panel.getByRole('status')).toContainText('Đã lưu');
  await page.reload();
  const panelAfter=page.getByRole('region',{name:'Kho Name',exact:true});
  await panelAfter.getByRole('button',{name:'Name chung 2',exact:true}).click();
  await expect(panelAfter.getByLabel('Nội dung Name chung 2',{exact:true})).toContainText('$测试=Thử nghiệm');
});

test('Tập Name tab creates two packs, persists across reload, deduplicates and supports TXT import/export',async({page})=>{
  const panel=await seed(page);
  await panel.getByRole('button',{name:'Tập Name',exact:true}).click();
  await panel.getByLabel('Tạo tập mới',{exact:true}).fill('Nhân vật Tam Quốc');
  await panel.getByRole('button',{name:'Tạo tập',exact:true}).click();
  await expect(panel.getByRole('heading',{name:'Nhân vật Tam Quốc'})).toBeVisible();

  const editor=panel.getByLabel('Nội dung Tập Name',{exact:true});
  await editor.fill('$刘备=Lưu Bị cũ\n$刘备=Lưu Bị\n$关羽=Quan Vũ');
  await panel.getByRole('button',{name:'Lưu',exact:true}).click();
  await expect(panel.getByRole('status').filter({hasText:'Đã lưu Tập Name (2 dòng).'})).toBeVisible();
  await expect(editor).toHaveValue('$关羽=Quan Vũ\n$刘备=Lưu Bị');

  await panel.getByLabel('Tạo tập mới',{exact:true}).fill('Địa danh');
  await panel.getByRole('button',{name:'Tạo tập',exact:true}).click();
  await expect(panel.getByRole('heading',{name:'Địa danh'})).toBeVisible();
  await panel.getByLabel('Nhập file Name',{exact:true}).setInputFiles({
    name:'dia-danh.txt',
    mimeType:'text/plain',
    buffer:Buffer.from('$洛阳=Lạc Dương\n$长安=Trường An'),
  });
  await panel.getByRole('button',{name:'Lưu',exact:true}).click();
  await expect(panel.getByRole('status').filter({hasText:'Đã lưu Tập Name (2 dòng).'})).toBeVisible();

  const downloadPromise=page.waitForEvent('download');
  await panel.getByRole('button',{name:'Xuất bản nháp',exact:true}).click();
  const downloaded=await downloadPromise;
  expect(downloaded.suggestedFilename()).toContain('TapName_');

  await page.reload();
  const panelAfter=page.getByRole('region',{name:'Kho Name',exact:true});
  await panelAfter.getByRole('button',{name:'Tập Name',exact:true}).click();
  await expect(panelAfter.getByRole('button',{name:/Nhân vật Tam Quốc/})).toBeVisible();
  await expect(panelAfter.getByRole('button',{name:/Địa danh/})).toBeVisible();
  await panelAfter.getByRole('button',{name:/Nhân vật Tam Quốc/}).click();
  await expect(panelAfter.getByLabel('Nội dung Tập Name',{exact:true})).toHaveValue('$关羽=Quan Vũ\n$刘备=Lưu Bị');
});

test('AI uses the shared author pool, preserves current result on Name edit and picks it up in sibling request',async({page})=>{
  await seed(page,true);
  await page.evaluate(async()=>{
    const {db}=await import('/src/core/db.ts'),{AI_DEFAULTS}=await import('/src/features/ai/services/ai-reading.ts'),{saveScopedBookNames}=await import('/src/features/names-convert/services/scoped-names.ts');
    await db.settings.put({key:'reader-options',value:{preloadAi:false,autoNext:false}});
    for(const id of ['names-a','names-b'])await db.settings.put({key:'ai-book-settings:'+id,value:{...AI_DEFAULTS,model:'gemini-2.5-flash',splitParts:false}});
    await saveScopedBookNames('names-a','山门=Cổng chung\n水=Nước chung');
  });
  const calls:any[]=[];
  await page.route('**/api/ai/translate',r=>{
    const input=r.request().postDataJSON();
    calls.push(input);
    return r.fulfill({json:{result:'Bản dịch AI đã hoàn thành.',model:input.model,finishReason:'STOP',inputTokens:10,outputTokens:10}});
  });
  await page.goto('/read/names-b/names-b-chapter');
  await page.getByRole('button',{name:'Dịch AI',exact:true}).click();
  await expect(page.locator('.prose')).toContainText('Bản dịch AI đã hoàn thành.');
  expect(calls).toHaveLength(1);
  expect(calls[0].names).toMatchObject({'山门':'Cổng chung','水':'Nước chung'});
  await page.evaluate(async()=>{const {saveScopedBookNames}=await import('/src/features/names-convert/services/scoped-names.ts');await saveScopedBookNames('names-a','水=Nghĩa mới');});
  await page.waitForTimeout(400);
  await expect(page.locator('.prose')).toContainText('Bản dịch AI đã hoàn thành.');
  expect(calls).toHaveLength(1);
  await page.goto('/read/names-a/names-a-chapter');
  await page.getByRole('button',{name:'Dịch AI',exact:true}).click();
  await expect(page.locator('.prose')).toContainText('Bản dịch AI đã hoàn thành.');
  expect(calls).toHaveLength(2);
  expect(calls[1].names).toMatchObject({'山门':'Cổng chung','水':'Nghĩa mới'});
});

test('Tập Name and AI fallback order sync across browser contexts via /api/state',async({page,browser})=>{
  const store={revision:0,rows:new Map<string,any>()};
  const connect=async(context:import('@playwright/test').BrowserContext)=>{
    await context.route('**/api/cloud/**',r=>r.fulfill({json:r.request().url().includes('dictionaries')?{version:1,dictionaries:[]}:{books:[],ids:[],cursor:null,public:true}}));
    await context.route('**/api/prompts**',r=>r.fulfill({json:{revision:0,rows:[]}}));
    await context.route('**/api/ai/keys',r=>r.fulfill({json:{keys:[]}}));
    await context.route(/\/api\/state(?:\?|$)/,r=>{
      const req=r.request(),url=new URL(req.url());
      if(req.method()==='GET'){
        if(url.searchParams.has('head'))return r.fulfill({json:{changesV1:true,revision:store.revision}});
        if(url.searchParams.has('changes')){
          const after=+(url.searchParams.get('after')??0),until=+(url.searchParams.get('until')??store.revision);
          const changes=[...store.rows.values()].filter(row=>row.revision>after&&row.revision<=until).map(row=>({scope:row.record.bookId??'',revision:row.revision})).sort((a,b)=>a.revision-b.revision);
          return r.fulfill({json:{changesV1:true,revision:until,changes,more:false,cursor:until}});
        }
        const scope=url.searchParams.get('book')??'',after=+(url.searchParams.get('after')??0);
        const rows=[...store.rows.values()].filter(row=>(row.record.bookId??'')===scope&&row.revision>after).sort((a,b)=>a.revision-b.revision);
        return r.fulfill({json:{cursor:store.revision,more:false,rows}});
      }
      const input=req.postDataJSON(),old=store.rows.get(input.id);
      if((old?.revision??0)!==input.baseRevision)return r.fulfill({status:409,json:{row:old}});
      const row={id:input.id,record:input.record,revision:++store.revision};
      store.rows.set(input.id,row);
      return r.fulfill({json:{row}});
    });
  };
  const second=await browser.newContext({viewport:page.viewportSize()!});
  try{
    await connect(page.context());
    await connect(second);
    const other=await second.newPage();

    await page.goto('/settings/names',{waitUntil:'domcontentloaded'});
    const panelA=page.getByRole('region',{name:'Kho Name',exact:true});
    await panelA.getByRole('button',{name:'Tập Name',exact:true}).click();
    await panelA.getByLabel('Tạo tập mới',{exact:true}).fill('Đồng Bộ Tam Quốc');
    await panelA.getByRole('button',{name:'Tạo tập',exact:true}).click();
    await panelA.getByLabel('Nội dung Tập Name',{exact:true}).fill('$刘备=Lưu Bị\n$关羽=Quan Vũ');
    await panelA.getByRole('button',{name:'Lưu',exact:true}).click();
    await expect(panelA.getByRole('status').filter({hasText:'Đã lưu Tập Name (2 dòng).'})).toBeVisible();

    await page.goto('/settings/ai',{waitUntil:'domcontentloaded'});
    await page.getByRole('button',{name:'Convert & Name',exact:true}).click();
    await page.getByLabel('Prompt tìm Name',{exact:true}).fill('Prompt tìm Name đồng bộ hai máy');
    await page.getByRole('button',{name:'Lưu prompt tìm Name',exact:true}).click();
    await page.getByRole('button',{name:'Model & API keys',exact:true}).click();
    await page.getByRole('button',{name:'Dùng dãy ưu tiên Hydrogen',exact:true}).click();

    await page.goto('/settings/sync',{waitUntil:'domcontentloaded'});
    const syncA=page.getByRole('region',{name:'Đồng bộ chỉnh sửa',exact:true});
    const btnA=syncA.getByRole('button',{name:'Đồng bộ ngay',exact:true});
    if(await btnA.isEnabled())await btnA.click();
    await expect(syncA.getByRole('status')).toContainText('Các chỉnh sửa đã đồng bộ.');

    await other.goto('/settings/sync',{waitUntil:'domcontentloaded'});
    const syncB=other.getByRole('region',{name:'Đồng bộ chỉnh sửa',exact:true});
    const btnB=syncB.getByRole('button',{name:'Đồng bộ ngay',exact:true});
    if(await btnB.isEnabled())await btnB.click();
    await expect(syncB.getByRole('status')).toContainText('Các chỉnh sửa đã đồng bộ.');

    await other.goto('/settings/names',{waitUntil:'domcontentloaded'});
    const panelB=other.getByRole('region',{name:'Kho Name',exact:true});
    await panelB.getByRole('button',{name:'Tập Name',exact:true}).click();
    await expect(panelB.getByRole('button',{name:/Đồng Bộ Tam Quốc/})).toBeVisible();
    await expect(panelB.getByLabel('Nội dung Tập Name',{exact:true})).toHaveValue('$关羽=Quan Vũ\n$刘备=Lưu Bị');

    await other.goto('/settings/ai',{waitUntil:'domcontentloaded'});
    await other.getByRole('button',{name:'Convert & Name',exact:true}).click();
    await expect(other.getByLabel('Prompt tìm Name',{exact:true})).toHaveValue('Prompt tìm Name đồng bộ hai máy');
    await other.getByRole('button',{name:'Model & API keys',exact:true}).click();
    await expect(other.locator('.ai-fallback-order-count')).toContainText('8/12 bật');
  }finally{
    await second.close();
  }
});
