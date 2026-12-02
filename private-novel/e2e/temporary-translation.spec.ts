import {test,expect} from '@playwright/test';

const report=(list:string)=>`1. Chưa xác định.\n2. Rà soát.\n3. Ngữ cảnh.\n4. Danh sách\n\`\`\`text\n${list}\n\`\`\``;

test('Temporary translation removes mode/multiple controls, supports AI Name discovery with empty library, cancels on source change and clears on reload',async({page})=>{
  await page.route('**/api/convert/**',r=>r.fulfill({status:503,json:{error:'offline'}}));
  await page.goto('/',{waitUntil:'domcontentloaded'});
  await page.evaluate(async()=>{
    const {db}=await import('/src/core/db.ts');
    await db.books.clear();
    await db.dictionaries.put({kind:'vp',name:'Temp VP',blob:new Blob(['让=để/cho\n林安=lâm an\n打开=mở\n门=cửa']),sha256:'temp-vp',updatedAt:1});
  });

  await page.goto('/dich-tam',{waitUntil:'domcontentloaded'});
  await expect(page.getByRole('heading',{name:'Dịch tạm',exact:true})).toBeVisible({timeout:15000});
  await expect(page.getByLabel('Kiểu dịch')).toHaveCount(0);
  await expect(page.getByText('VietPhrase nhiều nghĩa')).toHaveCount(0);

  const isAppSurface=()=>page.evaluate(()=>document.documentElement.dataset.surface==='app');
  const ensureAppTab=async(name:RegExp)=>{
    if(await isAppSurface()){
      await page.getByRole('tab',{name}).click();
    }
  };

  await ensureAppTab(/^Đọc kết quả/);
  const discoverBtn=page.getByRole('button',{name:'Tìm và dịch Name',exact:true});
  await expect(discoverBtn).toBeDisabled();

  await ensureAppTab(/^Nguồn & Name$/);
  const sourceBox=page.getByLabel('Văn bản gốc',{exact:true});
  await sourceBox.fill('让林安打开门。');
  await page.getByLabel('Danh sách Name tạm',{exact:true}).fill('$林安=Lâm An Cũ');
  await page.getByRole('button',{name:'Dịch',exact:true}).click();
  await expect(page.locator('.temporary-preview .prose')).toContainText('Lâm An Cũ');
  await expect(page.locator('.temporary-preview .prose')).not.toContainText('/');
  await expect(discoverBtn).toBeEnabled();

  let releaseStop!:()=>void;
  let releaseSecond!:()=>void;
  let calls=0;
  await page.route('**/api/ai/translate',async route=>{
    calls++;
    const body=route.request().postDataJSON();
    if(calls===1){
      return route.fulfill({json:{result:report('$林安=Lâm An Mới\n$打开=Mở Cửa'),model:body.model,finishReason:'STOP',inputTokens:10,outputTokens:10}});
    }
    if(calls===2){
      await new Promise<void>(resolve=>{releaseStop=resolve;});
      return route.fulfill({json:{result:report('$门=Cửa Bị Dừng'),model:body.model,finishReason:'STOP',inputTokens:10,outputTokens:10}});
    }
    await new Promise<void>(resolve=>{releaseSecond=resolve;});
    return route.fulfill({json:{result:report('$门=Cánh Cửa'),model:body.model,finishReason:'STOP',inputTokens:10,outputTokens:10}});
  });

  await discoverBtn.click();
  const discovery=page.getByRole('region',{name:'Tìm và dịch Name',exact:true});
  await expect(discovery).toBeVisible();
  await discovery.getByRole('button',{name:'Bắt đầu tìm Name',exact:true}).click();
  await expect(discovery.getByLabel('Chọn $打开')).toBeVisible();
  // Existing key $林安 was in temporary draft baseline so it should be filtered or preserved if added
  await discovery.getByLabel('Nghĩa $打开').fill('Mở Ra');
  await discovery.getByLabel('Chọn $打开').check();
  await discovery.getByRole('button',{name:'Thêm vào Name tạm',exact:true}).click();

  await expect(page.locator('.temporary-preview .prose')).toContainText('Lâm An Cũ Mở Ra');
  await ensureAppTab(/^Nguồn & Name$/);
  await expect(page.getByLabel('Danh sách Name tạm',{exact:true})).toHaveValue(/\$林安=Lâm An Cũ/);
  await expect(page.getByLabel('Danh sách Name tạm',{exact:true})).toHaveValue(/\$打开=Mở Ra/);

  // Test Stop button during AI Name scan
  await sourceBox.fill('门');
  await ensureAppTab(/^Đọc kết quả/);
  await discoverBtn.click();
  const discoveryStop=page.getByRole('region',{name:'Tìm và dịch Name',exact:true});
  await discoveryStop.getByRole('button',{name:'Bắt đầu tìm Name',exact:true}).click();
  await expect.poll(()=>typeof releaseStop).toBe('function');
  await discoveryStop.getByRole('button',{name:'Dừng tìm Name',exact:true}).click();
  releaseStop();
  await expect(discoveryStop.getByRole('status')).toContainText('Đã dừng');
  await expect(page.getByLabel('Danh sách Name tạm',{exact:true})).not.toHaveValue(/Cửa Bị Dừng/);

  // Start another scan, then change source mid-flight -> cancels scan and discards late response
  await ensureAppTab(/^Nguồn & Name$/);
  await sourceBox.fill('让林安打开门。门');
  await ensureAppTab(/^Đọc kết quả/);
  await discoverBtn.click();
  const discovery2=page.getByRole('region',{name:'Tìm và dịch Name',exact:true});
  await discovery2.getByRole('button',{name:'Bắt đầu tìm Name',exact:true}).click();
  await expect.poll(()=>typeof releaseSecond).toBe('function');
  await ensureAppTab(/^Nguồn & Name$/);
  await sourceBox.fill('林安');
  releaseSecond();
  await expect(page.getByRole('region',{name:'Tìm và dịch Name',exact:true})).toHaveCount(0);
  await expect(page.getByLabel('Danh sách Name tạm',{exact:true})).not.toHaveValue(/\$门=Cánh Cửa/);

  // Reload clears temporary source and temporary Names
  await page.reload();
  await expect(page.getByLabel('Văn bản gốc',{exact:true})).toHaveValue('');
  await expect(page.getByLabel('Danh sách Name tạm',{exact:true})).toHaveValue('');
});

test('Temporary translation toolbar and themes render without horizontal overflow on mobile',async({page})=>{
  await page.setViewportSize({width:360,height:740});
  await page.goto('/dich-tam',{waitUntil:'domcontentloaded'});
  for(const theme of ['light','sepia','dark'] as const){
    await page.evaluate(async(t)=>{
      const {db}=await import('/src/core/db.ts');
      const cur=(await db.settings.get('reader'))?.value as Record<string,unknown>|undefined;
      await db.settings.put({key:'reader',value:{...cur,theme:t}});
    },theme);
    await page.getByRole('tab',{name:'Nguồn & Name'}).click();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.getByRole('tab',{name:/Đọc kết quả/}).click();
    await expect(page.locator('.temporary-preview')).toHaveClass(new RegExp(`theme-${theme}`));
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  }
});
