import {test,expect,type Page} from '@playwright/test';
async function choose(page:Page,texts=['第1章 开始\n你好山门。\n第2章 后来\n正文结束。','第1章 开始\n你好山门。\n第2章 后来\n正文结束。']){
  await page.goto('/');await page.getByRole('button',{name:'Thêm truyện',exact:true}).click();
  await page.getByLabel(/^(Chọn|Đổi) file$/).setInputFiles(texts.map((text,index)=>({name:`Truyện ${index+1}.txt`,mimeType:'text/plain',buffer:Buffer.from(text)})));
}
test('batch native Worker creates independent books with identical content and atomic publication',async({page})=>{
  await choose(page);await expect(page.getByRole('dialog',{name:'Nhập nhiều truyện'})).toBeVisible({timeout:20000});
  await page.getByRole('button',{name:'Nhập nhiều truyện',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
  const staged=await page.evaluate(async()=>{const path='/src/core/db.ts';const {db}=await import(/* @vite-ignore */path);return {ready:await db.books.where('status').equals('ready').count(),sources:await db.sources.count(),books:await db.books.toArray()};});
  expect(staged.ready).toBe(2);expect(staged.sources).toBe(2);expect(staged.books.map(book=>book.chapterCount)).toEqual([2,2]);
  await expect(page.getByRole('dialog')).toHaveCount(0);await expect(page.locator('.reader-book-heading h1')).toHaveText('Truyện 1');
  await page.reload();await expect(page.locator('.reader-book-heading h1')).toHaveText('Truyện 1');await page.goto('/');await expect(page.locator('.book-card')).toHaveCount(2);
});
test('cancel batch processing removes only this batch',async({page})=>{
  await choose(page);
 await page.evaluate(()=>{
   const NativeWorker=window.Worker;
   window.Worker=class extends NativeWorker {
     constructor(url:string|URL,options?:WorkerOptions){super(url,options);this.addEventListener('message',event=>{if(event.data.type==='done'){event.stopImmediatePropagation();(window as unknown as {heldImportDone:boolean}).heldImportDone=true;}});}
   };
 });
await page.getByRole('button',{name:'Nhập nhiều truyện',exact:true}).click();await expect.poll(()=>page.evaluate(()=>(window as unknown as {heldImportDone?:boolean}).heldImportDone)).toBe(true);await expect.poll(()=>page.evaluate(async()=>{const path='/src/core/db.ts';const {db}=await import(/* @vite-ignore */path);return db.chapters.count();})).toBeGreaterThan(0);
  await page.getByRole('button',{name:'Hủy xử lý',exact:true}).click();await expect(page.getByRole('alert')).toContainText('Đã hủy nhập');await page.getByRole('button',{name:'Đóng',exact:true}).last().click();await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(async()=>{const path='/src/core/db.ts';const {db}=await import(/* @vite-ignore */path);return [await db.books.count(),await db.chapters.count(),await db.sources.count(),await db.importJobs.count()];})).toEqual([0,0,0,0]);
});
test('an empty file in a batch is rejected by preview before any staging',async({page})=>{
  await choose(page,['第1章 开始\n第一本。','']);await expect(page.getByRole('region',{name:'Xem trước chia chương'}).getByRole('alert')).toContainText(/rỗng|nội dung/i);
  await expect(page.getByRole('button',{name:'Nhập nhiều truyện',exact:true})).toBeDisabled();
  expect(await page.evaluate(async()=>{const path='/src/core/db.ts';const {db}=await import(/* @vite-ignore */path);return [await db.books.count(),await db.chapters.count(),await db.sources.count(),await db.importJobs.count()];})).toEqual([0,0,0,0]);
});
test('batch dialog hides removed options, converts preview titles with fallback, updates regex preview and follows all three themes',async({page})=>{
  await page.route('**/api/**',r=>r.fulfill({status:503,json:{error:'isolated-synthetic-test'}}));
  await page.goto('/');
  await page.evaluate(async()=>{
    localStorage.setItem('convert-backend','local');
    const path='/src/core/db.ts';const {db}=await import(/* @vite-ignore */path);
    await db.dictionaries.put({kind:'vp',name:'synthetic.txt',blob:new Blob(['春日=Xuân nhật\n故事=cố sự\n']),sha256:'syn',updatedAt:1});
  });
  for(const theme of ['light','sepia','dark'] as const){
    await page.evaluate((t)=>{localStorage.setItem('reader-ui-theme',t);document.documentElement.dataset.uiTheme=t;},theme);
    await page.getByRole('button',{name:'Thêm truyện',exact:true}).click();
    await page.getByLabel(/^(Chọn|Đổi) file$/).setInputFiles([
      {name:'春日故事.txt',mimeType:'text/plain',buffer:Buffer.from('### 1\nNoi dung mot\n### 2\nNoi dung hai')},
      {name:'FallbackTitle.txt',mimeType:'text/plain',buffer:Buffer.from('第1章 开始\n正文。')},
    ]);
    const dialog=page.getByRole('dialog',{name:'Nhập nhiều truyện'});
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('Encoding các truyện')).toHaveCount(0);
    await expect(dialog.getByLabel('Giới hạn số chữ 1 chương')).toHaveCount(0);
    await expect(dialog.getByLabel('Album (không bắt buộc)')).toHaveCount(0);
    const preview=dialog.getByRole('region',{name:'Xem trước chia chương'});
    await expect(preview).toContainText('Đã phát hiện:');
    const contrast=await preview.evaluate(node=>{
      const s=getComputedStyle(node),rgb=(c:string)=>c.match(/[\d.]+/g)!.slice(0,3).map(Number).map(n=>{const v=n/255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;});
      const l=(c:string)=>{const [r,g,b]=rgb(c);return .2126*r+.7152*g+.0722*b;};
      const fg=l(s.color),bg=l(s.backgroundColor);return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05);
    });
    expect(contrast).toBeGreaterThanOrEqual(4.5);
    if(theme==='dark'){
      const list=dialog.getByRole('region',{name:'Xem trước nhiều truyện'}).locator('li');
      await expect(list.nth(0)).toContainText(/Xuân nhật cố sự/i,{timeout:15000});
      await expect(list.nth(1)).toHaveText('FallbackTitle');
      await dialog.getByLabel('Regex nhận diện tùy chỉnh (TXT)').fill('^###\\s+\\d+');
      await expect(preview).toContainText('2 chương');
      await dialog.getByRole('button',{name:'Nhập nhiều truyện',exact:true}).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      const titles=await page.evaluate(async()=>{const path='/src/core/db.ts';const {db}=await import(/* @vite-ignore */path);return (await db.books.toArray()).map(b=>b.title);});
      expect(titles).toEqual(expect.arrayContaining(['春日故事','FallbackTitle']));
      break;
    }
    await dialog.getByRole('button',{name:'Đóng',exact:true}).last().click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
});
