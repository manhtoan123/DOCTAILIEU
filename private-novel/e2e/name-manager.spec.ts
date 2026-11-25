import {test,expect,type Page} from '@playwright/test';

async function fixture(page:Page,opts:{album?:boolean}={}){
  await page.route('**/api/**',r=>r.fulfill({status:503,json:{error:'isolated fixture'}}));
  await page.goto('/');
  await page.evaluate(async({album})=>{
    const path='/src/core/db.ts';const {db}=await import(/* @vite-ignore */path);
    await db.dictionaries.put({kind:'vp',name:'Name UI synthetic',blob:new Blob(['山门=cổng núi\n水=nước\n张飞=Trương Phi\n关羽=Quan Vũ']),sha256:'name-ui-vp',updatedAt:1});
    const books=[
      {id:'name-a',title:'Name UI A',album:album?'Tác giả A/Series 1':undefined},
      {id:'name-a2',title:'Name UI A2',album:album?'Tác giả A/Series 2':undefined},
      {id:'name-b',title:'Name UI B',album:undefined},
    ];
    for(const b of books){
      await db.books.add({id:b.id,title:b.title,album:b.album,author:'',status:'ready',chapterCount:1,charCount:9,createdAt:1,updatedAt:1});
      await db.chapters.add({id:`${b.id}-chapter`,bookId:b.id,title:'Chương 1',order:0,text:'山门。水。张飞。',revision:1,sourceId:''});
    }
    if(album){
      const {saveScopedBookNames}=await import('/src/features/names-convert/services/scoped-names.ts');
      await saveScopedBookNames('name-a','$山门=Cổng A\n$水=Nước A');
    }else{
      await db.names.bulkPut([
        {id:'a-gate',bookId:'name-a',key:'山门',value:'Cổng A'},
        {id:'a-water',bookId:'name-a',key:'水',value:'Nước A'},
      ]);
    }
    await db.names.add({id:'b-gate',bookId:'name-b',key:'山门',value:'Cổng B'});
    const {createNamePack}=await import('/src/features/names-convert/services/name-packs.ts');
    await createNamePack('Tam Quốc','$山门=Cổng Tập\n$张飞=Dực Đức\n$关羽=Vân Trường');
  },opts);
  await openBook(page,'name-a');
  await page.getByRole('button',{name:'Convert',exact:true}).click();
  await expect(page.locator('.prose')).toContainText('Cổng A. Nước A.');
  return openNames(page,opts.album?'Name Album: Tác giả A':'Name riêng của truyện');
}

async function openBook(page:Page,bookId:string){
  await page.goto(`/read/${bookId}/${bookId}-chapter`);
}

async function openNames(page:Page,dialogTitle='Name riêng của truyện'){
  const panel=page.getByRole('dialog',{name:dialogTitle,exact:true});
  await expect(async()=>{
    if(!await panel.isVisible()){
      if(!await page.getByRole('button',{name:'✎ Name',exact:true}).isVisible()){
        await page.getByRole('button',{name:'Cài đặt đọc truyện',exact:true}).click();
      }
      await page.getByRole('button',{name:'✎ Name',exact:true}).click();
    }
    await expect(panel.getByLabel('Nội dung Name List',{exact:true})).toBeVisible({timeout:2000});
  }).toPass({timeout:15000});
  return panel;
}

async function namesOnDisk(page:Page){
  return page.evaluate(async()=>{
    const path='/src/core/db.ts';const {db}=await import(/* @vite-ignore */path);
    return (await db.names.toArray()).sort((a:{id:string},b:{id:string})=>a.id.localeCompare(b.id));
  });
}

test('open NameBatchEditor saves lines, reconverts, preserves other book and survives reload',async({page})=>{
  const panel=await fixture(page);
  await expect(panel.getByRole('button',{name:'Thêm tên',exact:true})).toHaveCount(0);
  await expect(panel.getByLabel('Tìm Name',{exact:true})).toHaveCount(0);
  const editor=panel.getByLabel('Nội dung Name List',{exact:true});
  await expect(editor).toBeVisible();
  await expect(editor).toHaveValue(/\$山门=Cổng A/);
  await editor.fill('$山门=Cổng Mới\n$张三=Trương Tam');
  await panel.getByRole('button',{name:'Lưu nhiều dòng',exact:true}).click();
  await expect(panel.getByRole('status').filter({hasText:'Đã lưu gộp'})).toBeVisible();
  await expect(page.locator('.prose')).toContainText('Cổng Mới. Nước A.');
  const after=await namesOnDisk(page);
  expect(after.find((e:{bookId:string;key:string})=>e.bookId==='name-a'&&e.key==='山门')?.value).toBe('Cổng Mới');
  expect(after.find((e:{bookId:string;key:string})=>e.bookId==='name-a'&&e.key==='水')?.value).toBe('Nước A');
  expect(after.find((e:{bookId:string;key:string})=>e.bookId==='name-b')?.value).toBe('Cổng B');
  await page.reload();
  await openBook(page,'name-a');
  await page.getByRole('button',{name:'Convert',exact:true}).click();
  await expect(page.locator('.prose')).toContainText('Cổng Mới. Nước A.');
});

test('failed write preserves editable draft without changing saved Names',async({page})=>{
  const panel=await fixture(page);
  const before=await namesOnDisk(page);
  const editor=panel.getByLabel('Nội dung Name List',{exact:true});
  await editor.fill('$张三=Nháp giữ lại');
  await page.evaluate(async()=>{const path='/src/core/db.ts';const {db}=await import(/* @vite-ignore */path);db.names.put=()=>{throw new Error('synthetic Name write failure');};});
  await panel.getByRole('button',{name:'Lưu nhiều dòng',exact:true}).click();
  await expect(panel.getByRole('alert')).toContainText('synthetic Name write failure');
  await expect(editor).toHaveValue('$张三=Nháp giữ lại');
  expect(await namesOnDisk(page)).toEqual(before);
});

test('bulk draft survives close and omits do not delete saved Names',async({page})=>{
  let panel=await fixture(page);
  const editor=panel.getByLabel('Nội dung Name List',{exact:true});
  await editor.fill('$水=Nước chưa lưu\n$张三=Trương Tam');
  await panel.getByRole('button',{name:'Ẩn Name riêng của truyện',exact:true}).click();
  panel=await openNames(page);
  await expect(panel.getByLabel('Nội dung Name List',{exact:true})).toHaveValue('$水=Nước chưa lưu\n$张三=Trương Tam');
  await panel.getByLabel('Nội dung Name List',{exact:true}).fill('$张三=Trương Tam');
  await panel.getByRole('button',{name:'Lưu nhiều dòng',exact:true}).click();
  await expect.poll(async()=>(await namesOnDisk(page)).filter((entry:{bookId:string})=>entry.bookId==='name-a').length).toBe(3);
});

test('loading a Name pack into edited draft preserves edits and saves to Album or private scope independently',async({page})=>{
  // 1. Book inside Album
  let panel=await fixture(page,{album:true});
  const editor=panel.getByLabel('Nội dung Name List',{exact:true});
  await expect(panel).toContainText('Đích lưu: Kho Name chung của Album Tác giả A');
  await editor.fill('$山门=Cổng Đang Sửa\n$水=Nước A');
  await panel.getByRole('button',{name:'Nạp vào bản nháp',exact:true}).click();
  await expect(panel.getByRole('status').filter({hasText:'Đã nạp 2 dòng từ “Tam Quốc”, bỏ qua 1 dòng trùng'})).toBeVisible();
  await expect(editor).toHaveValue(/\$山门=Cổng Đang Sửa/);
  await expect(editor).toHaveValue(/\$张飞=Dực Đức/);
  await expect(editor).toHaveValue(/\$关羽=Vân Trường/);

  // Close & reopen retains drafted pack merge before saving
  await panel.getByRole('button',{name:'Ẩn Name Album: Tác giả A',exact:true}).click();
  panel=await openNames(page,'Name Album: Tác giả A');
  await expect(panel.getByLabel('Nội dung Name List',{exact:true})).toHaveValue(/\$张飞=Dực Đức/);
  await panel.getByRole('button',{name:'Lưu nhiều dòng',exact:true}).click();
  await expect(page.locator('.prose')).toContainText('Dực Đức');

  // Sibling book in same Album inherits saved Album Name
  await page.goto('/read/name-a2/name-a2-chapter');
  await page.getByRole('button',{name:'Convert',exact:true}).click();
  await expect(page.locator('.prose')).toContainText('Cổng Đang Sửa. Nước A. Dực Đức.');

  // Editing the pack later does not change already-saved Album Names
  await page.evaluate(async()=>{
    const {readNamePacks,saveNamePackContent}=await import('/src/features/names-convert/services/name-packs.ts');
    const packs=await readNamePacks();
    await saveNamePackContent(packs[0].id,'$张飞=Trương Phi Đã Đổi');
  });
  await page.reload();
  await page.getByRole('button',{name:'Convert',exact:true}).click();
  await expect(page.locator('.prose')).toContainText('Dực Đức');

  // 2. Book outside Album saves to private scope without touching Album
  await page.goto('/read/name-b/name-b-chapter');
  await page.getByRole('button',{name:'Convert',exact:true}).click();
  const privatePanel=await openNames(page,'Name riêng của truyện');
  await expect(privatePanel).toContainText('Đích lưu: Kho Name riêng của truyện này.');
  await privatePanel.getByRole('button',{name:'Nạp vào bản nháp',exact:true}).click();
  await privatePanel.getByRole('button',{name:'Lưu nhiều dòng',exact:true}).click();
  await expect(page.locator('.prose')).toContainText('Trương Phi Đã Đổi');
});

test('delayed Name file appends current typing and completion after close is discarded',async({page})=>{
  let panel=await fixture(page);
  await page.evaluate(()=>{
    const original=File.prototype.text;const hooks=window as unknown as {releaseNameFile?:()=>Promise<void>};
    File.prototype.text=function(){const file=this;return new Promise<string>(resolve=>{hooks.releaseNameFile=()=>{File.prototype.text=original;return original.call(file).then(resolve);};});};
  });
  await panel.getByLabel('Nhập Name List').setInputFiles({name:'Names.txt',mimeType:'text/plain',buffer:Buffer.from('张三=Trương Tam')});
  await expect(panel.getByText('Đang đọc file Name… Bạn vẫn có thể sửa bản nháp.')).toBeVisible();
  await panel.getByLabel('Nội dung Name List').fill('$水=Đang gõ');
  await page.evaluate(async()=>{await (window as unknown as {releaseNameFile:()=>Promise<void>}).releaseNameFile();});
  await expect(panel.getByLabel('Nội dung Name List')).toHaveValue('$水=Đang gõ\n$张三=Trương Tam');

  await page.evaluate(()=>{const original=File.prototype.text;File.prototype.text=function(){const file=this;return new Promise<string>(resolve=>{(window as unknown as {releaseNameFile:()=>Promise<void>}).releaseNameFile=()=>{File.prototype.text=original;return original.call(file).then(resolve);};});};});
  await panel.getByLabel('Nhập Name List').setInputFiles({name:'Late.txt',mimeType:'text/plain',buffer:Buffer.from('李四=File tới muộn')});
  await expect(panel.getByText('Đang đọc file Name… Bạn vẫn có thể sửa bản nháp.')).toBeVisible();
  await panel.getByRole('button',{name:'Ẩn Name riêng của truyện',exact:true}).click();
  panel=await openNames(page);
  await panel.getByLabel('Nội dung Name List').fill('$水=Nháp mới');
  await page.evaluate(async()=>{await (window as unknown as {releaseNameFile:()=>Promise<void>}).releaseNameFile();});
  await expect(panel.getByLabel('Nội dung Name List')).toHaveValue('$水=Nháp mới');
});

test('Name file above 2 MiB is rejected without changing draft or saved Names',async({page})=>{
  const panel=await fixture(page);
  const before=await namesOnDisk(page);
  const draft=await panel.getByLabel('Nội dung Name List').inputValue();
  await panel.getByLabel('Nhập Name List').setInputFiles({name:'Too-large.txt',mimeType:'text/plain',buffer:Buffer.alloc(2*1048576+1,65)});
  await expect(panel.getByRole('alert')).toContainText('tối đa 2 MB');
  await expect(panel.getByLabel('Nội dung Name List')).toHaveValue(draft);
  expect(await namesOnDisk(page)).toEqual(before);
});

test('Name panel reflows across light, sepia and dark themes on narrow viewport',async({page})=>{
  await page.setViewportSize({width:320,height:568});
  let panel=await fixture(page);
  for(const theme of ['light','sepia','dark'] as const){
    await panel.getByRole('button',{name:'Ẩn Name riêng của truyện',exact:true}).click();
    await page.getByRole('button',{name:'Cài đặt đọc truyện',exact:true}).click();
    await page.getByLabel('Nền',{exact:true}).selectOption(theme);
    await expect(page.locator('.reader')).toHaveClass(new RegExp(`theme-${theme}`));
    await page.getByRole('button',{name:'✎ Name',exact:true}).click();
    panel=page.getByRole('dialog',{name:'Name riêng của truyện',exact:true});
    await expect(panel.getByLabel('Nội dung Name List',{exact:true})).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    for(const name of ['Lưu nhiều dòng','Xuất bản nháp','Nạp vào bản nháp']){
      const btn=panel.getByRole('button',{name,exact:true});
      expect(await btn.evaluate(el=>el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    }
  }
});
