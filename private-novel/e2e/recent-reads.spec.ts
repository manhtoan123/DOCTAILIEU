import {expect,test,type Page} from '@playwright/test';

test.use({serviceWorkers:'block'});

async function putRows(page:Page,rows:Record<string,object[]>){
  await page.evaluate(async rows=>{
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{
      const request=indexedDB.open('thu-phong-v1');
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    });
    try{
      await new Promise<void>((resolve,reject)=>{
        const tx=db.transaction(Object.keys(rows),'readwrite');
        tx.oncomplete=()=>resolve();
        tx.onabort=()=>reject(tx.error);
        for(const [name,entries] of Object.entries(rows)){
          for(const entry of entries)tx.objectStore(name).put(entry);
        }
      });
    }finally{db.close();}
  },rows);
  await page.reload();
}

test('the compact home shelf shows four saved chapters and can resume a hidden and restored book',async({page},testInfo)=>{
  await page.route('**/api/**',route=>route.fulfill({status:503,body:'{}'}));
  await page.route('**/api/cloud/**',route=>route.fulfill({json:route.request().url().includes('dictionaries')
    ?{version:1,dictionaries:[]}:route.request().url().includes('deletions')?{ids:[],cursor:null}:{books:[],cursor:null}}));
  await page.goto('/');
  const shelf=page.getByRole('region',{name:'Truyện vừa đọc',exact:true});
  await expect(page.getByRole('button',{name:'Đọc truyện mẫu →'})).toBeVisible();
  await expect(shelf).toHaveCount(0);

  const now=Date.now();
  const titles=['Cánh cửa dưới mưa','Một ngày trong Album','Lối về','Ngọn đèn','Bên hồ','Vườn nhỏ','Sách chưa đọc'];
  const books=titles.map((title,index)=>({
    id:`recent-${index}`,title,displayTitle:title,author:'',status:'ready',chapterCount:2,charCount:20,
    createdAt:now,updatedAt:now,...(index===1?{album:'Tác giả mẫu/Series mẫu'}:{}),
  }));
  const chapters=books.flatMap(book=>[0,1].map(order=>({
    id:`${book.id}-${order}`,bookId:book.id,order,revision:1,sourceId:'',
    title:order===0?'Chương 1: Khởi đầu':'Chương 2: Cây cầu',
    text:order===0?'Nội dung chương đầu.':'Đây là câu đánh dấu chương thứ hai.',
  })));
  const progress=books.slice(0,6).map((book,index)=>({
    bookId:book.id,chapterId:`${book.id}-1`,paragraph:0,offset:0,revision:1,reading:true,updatedAt:now-index*60000,
  }));
  await putRows(page,{books:books.slice(0,1),chapters:chapters.slice(0,2),progress:progress.slice(0,1)});
  const recent=titles[0];
  const resume=shelf.getByRole('link',{name:`Đọc tiếp ${recent}`,exact:true});
  const narrow=testInfo.project.name==='android-layout';
  const expand=shelf.getByRole('button',{name:'Mở rộng Truyện vừa đọc',exact:true});
  async function openNarrowShelf(){
    if(narrow){
      await expect(expand).toHaveAttribute('aria-expanded','false');
      await expect(resume).toBeHidden();
      await expand.click();
    }
  }
  await openNarrowShelf();
  await expect(resume).toHaveAccessibleDescription('Chương 2: Cây cầu');
  await expect(page.getByText('Đọc tiếp gần đây',{exact:true})).toHaveCount(0);

  await putRows(page,{books,chapters,progress});
  const rows=shelf.getByRole('listitem');
  const main=page.locator('.library-shelf-main');
  const librarySearch=page.getByRole('searchbox',{name:'Tìm truyện',exact:true});
  await expect(main.locator('.book-card').first()).toBeInViewport();
  if(narrow){
    const box=await shelf.boundingBox();
    expect(box?.height).toBeLessThan(64);
  }else{
    await expect(expand).toBeHidden();
    const shelfBox=await shelf.boundingBox(),mainBox=await librarySearch.boundingBox();
    expect(shelfBox!.x+shelfBox!.width).toBeLessThan(mainBox!.x);
    expect(Math.abs(shelfBox!.y-mainBox!.y)).toBeLessThan(24);
  }
  await openNarrowShelf();
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText(recent);
  await expect(shelf).not.toContainText(titles[1]);
  await expect(rows.nth(1)).toContainText(titles[2]);
  await librarySearch.fill('Sách chưa đọc');
  await expect(main.locator('.book-card')).toHaveCount(1);
  await expect(main.locator('.book-card')).toContainText('Sách chưa đọc');
  await librarySearch.clear();
  await expect(rows).toHaveCount(4);

  await shelf.getByRole('button',{name:`Ẩn ${recent} khỏi Truyện vừa đọc`}).click();
  await expect(resume).toHaveCount(0);
  await expect(rows.nth(3)).toContainText(titles[5]);
  await page.reload();
  await expect(resume).toHaveCount(0);
  await shelf.getByRole('button',{name:'Hiện lại (1)',exact:true}).click();
  await openNarrowShelf();
  await expect(rows).toHaveCount(4);
  if(narrow){
    await shelf.getByRole('button',{name:'Thu gọn Truyện vừa đọc',exact:true}).click();
    await expect(resume).toBeHidden();
  }

  for(const theme of ['light','sepia','dark']){
    await putRows(page,{settings:[{key:'reader',value:{theme,defaultMode:'raw'}}]});
    await expect(page.locator('html')).toHaveAttribute('data-ui-theme',theme);
    await openNarrowShelf();
    await expect(resume).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    const hide=shelf.getByRole('button',{name:`Ẩn ${recent} khỏi Truyện vừa đọc`});
    await expect(hide).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
    await page.evaluate(async()=>{await document.fonts.ready;});
    await shelf.screenshot({path:test.info().outputPath(`recent-reads-${theme}.png`),scale:'css',animations:'disabled'});
    if(theme==='sepia'||theme==='dark'){
      await page.screenshot({path:test.info().outputPath(`home-full-${theme}.png`),scale:'css',animations:'disabled'});
    }
  }

  const details=shelf.getByRole('link',{name:`Mục lục ${recent}`,exact:true});
  await resume.focus();
  await page.keyboard.press('Tab');
  await expect(details).toBeFocused();
  await expect(details).toHaveCSS('outline-style','solid');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region',{name:'Thông tin truyện',exact:true})).toBeVisible();
  await page.getByRole('link',{name:'← Tủ sách',exact:true}).click();
  await openNarrowShelf();
  await resume.click();
  await expect(page.locator('.prose')).toContainText('Đây là câu đánh dấu chương thứ hai.');
});
