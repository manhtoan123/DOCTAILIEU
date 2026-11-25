import {expect,test} from '@playwright/test';

const bookId='10000000-0000-4000-8000-000000000011';

test('selection covers Albums, stories and chapter rows without opening them',async({page},testInfo)=>{
  await page.route('**/api/**',route=>{
    const {pathname}=new URL(route.request().url());
    if(route.request().method()==='GET'&&pathname==='/api/cloud/books')
      return route.fulfill({headers:{'X-Library-Access':'public'},json:{books:[],cursor:null,revision:1}});
    if(route.request().method()==='GET'&&pathname==='/api/cloud/deletions')
      return route.fulfill({json:{ids:[],cursor:null}});
    return route.fulfill({status:503,json:{error:'isolated_fixture'}});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Thêm truyện',exact:true}).waitFor();
  await page.evaluate(async bookId=>{
    const db=await new Promise<IDBDatabase>(resolve=>{
      const request=indexedDB.open('thu-phong-v1');request.onsuccess=()=>resolve(request.result);
    });
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction(['books','chapters'],'readwrite');tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);
      const book={id:bookId,title:'Truyện mẫu',album:'Album thử',author:'',status:'ready',chapterCount:1,charCount:8,createdAt:1,updatedAt:1};
      tx.objectStore('books').put(book);
      tx.objectStore('books').put({...book,id:'10000000-0000-4000-8000-000000000012',title:'Truyện Series',album:'Album thử/Series thử'});
      tx.objectStore('chapters').put({id:'10000000-0000-4000-8000-000000000013',bookId,order:0,title:'Chương mẫu',text:'Nội dung',revision:1,sourceId:''});
    });
    db.close();
  },bookId);
  await page.goto('/phong-toi');
  const manage=page.getByRole('button',{name:'Quản lý',exact:true});
  const done=page.getByRole('button',{name:'Xong',exact:true});
  await manage.click();
  const album=page.locator('.album-preview-card');
  await album.locator('.library-select').click({position:{x:85,y:37}});
  await expect(album.getByRole('checkbox')).toBeChecked();
  await expect(page).toHaveURL(/\/phong-toi$/);
  await done.click();
  await page.getByRole('link',{name:'Album thử',exact:true}).click();
  await manage.click();
  const series=page.locator('.series-preview-shelf .album-preview-card');
  await series.locator('.library-select').click({position:{x:85,y:37}});
  await expect(series.getByRole('checkbox')).toBeChecked();
  await series.getByRole('checkbox').press('Space');
  await expect(series.getByRole('checkbox')).not.toBeChecked();
  const card=page.locator('.book-card').filter({hasText:'Truyện mẫu'});
  for(const [view,theme] of [['Lưới','light'],['Danh sách','sepia'],['Thu gọn','dark']]){
    await page.getByRole('group',{name:'Cách xem tủ sách'}).getByRole('button',{name:view,exact:true}).click();
    const checkbox=card.getByRole('checkbox');
    await card.locator('.library-select').click({position:{x:85,y:24}});
    await expect(checkbox).toBeChecked();
    await expect(page.getByRole('link',{name:'Mở sách →'})).toHaveCount(0);
    await page.evaluate(theme=>document.documentElement.dataset.uiTheme=theme,theme);
    await expect(card.locator('h3 a')).toHaveCSS('opacity','1');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await card.screenshot({path:testInfo.outputPath(`selection-${theme}.png`)});
    await checkbox.press('Space');
    await expect(checkbox).not.toBeChecked();
  }
  await done.click();
  await card.getByRole('link',{name:'Truyện mẫu',exact:true}).click();
  await expect(page).toHaveURL(new RegExp('/book/'+bookId+'$'));
  await page.getByRole('button',{name:'Quản lý chương',exact:true}).click();
  await expect(page.getByRole('button',{name:'Sửa',exact:true})).toHaveCount(0);
  const chapter=page.locator('.chapter-manage-row');
  await chapter.locator('.library-select').click({position:{x:85,y:24}});
  await expect(chapter.getByRole('checkbox')).toBeChecked();
  await expect(page).toHaveURL(new RegExp('/book/'+bookId+'$'));
  await expect(page.getByRole('button',{name:'Sửa',exact:true})).toBeEnabled();
  await page.screenshot({path:testInfo.outputPath('selection.png')});
  await done.click();
  await expect(chapter).toHaveCount(0);
  await expect(page.getByRole('link',{name:'Chương mẫu',exact:true})).toBeEnabled();
});
