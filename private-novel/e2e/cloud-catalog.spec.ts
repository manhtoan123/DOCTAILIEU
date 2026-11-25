import {expect,test} from '@playwright/test';

const id=(index:number)=>`00000000-0000-4000-8000-${String(index).padStart(12,'0')}`;

test('album previews keep the same title order across views and expansion',async({page,context})=>{
  const books=['Zeta','Chương mẫu','Beta','Alpha'].map((title,index)=>({
    id:id(index+1),album:'Album mẫu',title,sha256:'a'.repeat(64),bytes:20,updatedAt:4-index,
  }));
  await context.route('**/api/**',route=>{
    const request=route.request(),path=new URL(request.url()).pathname;
    if(request.method()==='GET'&&path==='/api/cloud/books')return route.fulfill({headers:{'X-Library-Access':'public'},json:{books,cursor:null}});
    if(request.method()==='GET'&&path==='/api/cloud/deletions')return route.fulfill({json:{ids:[],cursor:null}});
    return route.fulfill({status:503,json:{error:'isolated_fixture'}});
  });
  await page.goto('/phong-toi',{waitUntil:'domcontentloaded'});
  const titles=page.locator('.album-preview-book-title');
  await expect(titles).toHaveText(['Alpha','Beta','Chương mẫu']);
  await page.getByRole('button',{name:'Lưới gọn',exact:true}).click();
  await expect(titles).toHaveText(['Alpha']);
  await page.getByRole('button',{name:'Danh sách',exact:true}).click();
  await page.getByRole('button',{name:'Xem thêm (1)',exact:true}).click();
  await expect(titles).toHaveText(['Alpha','Beta','Chương mẫu','Zeta']);
});

test('shows local then cached albums while a 14-page refresh runs once',async({page,context})=>{
  let mode:'first'|'fail'|'recover'='first';
  let releases:(()=>void)[]=[];
  let starts=0, pages=0, writes=0;
  await context.route('**/api/**',async route=>{
    const url=new URL(route.request().url());
    if(route.request().method()!=='GET'){
      writes++;
      return route.fulfill({status:503,json:{error:'fixture_write_blocked'}});
    }
    if(url.pathname==='/api/cloud/deletions'){
      return route.fulfill({json:{ids:mode==='recover'?[id(1)]:[],cursor:null}});
    }
    if(url.pathname!=='/api/cloud/books')return route.fulfill({status:503,json:{error:'isolated_fixture'}});
    const cursor=url.searchParams.get('cursor'), index=cursor?Number(cursor.slice(-12))+1:1;
    if(index===1){
      starts++;
      if(mode!=='recover')await new Promise<void>(resolve=>releases.push(resolve));
    }
    pages++;
    if(mode==='fail'&&index===2)return route.fulfill({status:503,json:{error:'cloud_unavailable'}});
    return route.fulfill({
      headers:{'X-Library-Access':'public'},
      json:{
        books:[{id:id(index),album:`Tác giả mẫu ${index}`,title:`Truyện mẫu ${index}`,sha256:'a'.repeat(64),bytes:20,updatedAt:1}],
        cursor:index===14?null:id(index),
      },
    });
  });
  await page.goto('/phong-toi',{waitUntil:'domcontentloaded'});
  await expect.poll(()=>starts).toBe(1);
  await expect(page.getByText('Đang tải tủ sách…')).toBeVisible();
  releases.splice(0).forEach(release=>release());
  await expect(page.getByRole('heading',{name:'Album tác giả (14)'})).toBeVisible();
  expect(pages).toBe(14);

  mode='fail';
  await page.reload({waitUntil:'domcontentloaded'});
  await expect.poll(()=>starts).toBe(2);
  await expect(page.getByRole('heading',{name:'Album tác giả (14)'})).toBeVisible();
  await expect(page.getByText('Đang cập nhật Kho chung…')).toBeVisible();
  await expect(page.getByRole('button',{name:'Quản lý',exact:true})).toBeDisabled();
  await page.evaluate(()=>{for(let i=0;i<6;i++)window.dispatchEvent(new Event('focus'));});
  releases.splice(0).forEach(release=>release());
  await expect(page.getByText(/Kho chung chưa cập nhật/)).toBeVisible();
  expect(starts).toBe(2);
  await expect(page.getByRole('heading',{name:'Album tác giả (14)'})).toBeVisible();

  mode='recover';
  await page.getByRole('button',{name:'Thử lại kho',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Album tác giả (13)'})).toBeVisible();
  await expect(page.getByRole('link',{name:'Tác giả mẫu 1',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Quản lý',exact:true})).toBeEnabled();
  expect(writes).toBe(0);
});

test('shows all six conflicts and refreshes after one successful upload',async({page,context})=>{
  const ids=Array.from({length:7},(_,index)=>id(index+1));
  const remote=ids.slice(0,5).map((id,index)=>({
    id,title:`Bản Kho chung ${index+1}`,album:'Tác giả mẫu',sha256:'a'.repeat(64),bytes:20,updatedAt:1,
  }));
  let puts=0;
  let holdAuto=false,autoStarted=false;
  let releaseAuto=()=>{};
  const autoGate=new Promise<void>(resolve=>{releaseAuto=resolve;});
  let holdRecheck=false;
  let releaseRecheck=()=>{};
  const recheckGate=new Promise<void>(resolve=>{releaseRecheck=resolve;});
  await context.route('**/api/**',async route=>{
    const request=route.request(),path=new URL(request.url()).pathname;
    if(path==='/api/cloud/deletions'){
      if(holdAuto){holdAuto=false;autoStarted=true;await autoGate;}
      return route.fulfill({json:{ids:[],cursor:null}});
    }
    if(path==='/api/cloud/books')return route.fulfill({headers:{'X-Library-Access':'public'},json:{books:remote,cursor:null}});
    if(path.startsWith('/api/cloud/books/')&&request.method()==='PUT'){
      puts++;
      if(holdRecheck)await recheckGate;
      const bookId=path.split('/').at(-1)!;
      if(bookId!==ids[6])return route.fulfill({status:409,json:{error:'immutable_snapshot_conflict'}});
      const sha256=request.headers()['x-content-sha256'];
      remote.push({id:bookId,title:'Bản vừa đồng bộ',album:'Tác giả mới',sha256,bytes:request.postDataBuffer()!.length,updatedAt:1});
      return route.fulfill({status:201,json:{id:bookId,sha256}});
    }
    return route.fulfill({status:503,json:{error:'isolated_fixture'}});
  });
  await page.goto('/phong-toi',{waitUntil:'domcontentloaded'});
  await expect(page.getByRole('heading',{name:'Album tác giả (1)'})).toBeVisible();
  await page.evaluate(async ids=>{
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{
      const req=indexedDB.open('thu-phong-v1');
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(req.error);
    });
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction(['books','chapters'],'readwrite');
      ids.forEach((id,index)=>{
        tx.objectStore('books').add({id,title:`Bản local ${index+1}`,author:'',status:'ready',album:'Tác giả mẫu',createdAt:1,updatedAt:1,chapterCount:1,charCount:3});
        tx.objectStore('chapters').add({id:crypto.randomUUID(),bookId:id,order:0,title:'Chương một',text:'山门。',sourceId:'',revision:1});
      });
      tx.oncomplete=()=>resolve();
      tx.onerror=()=>reject(tx.error);
    });
    db.close();
  },ids);
  await page.reload({waitUntil:'domcontentloaded'});
  const summary=page.getByText('6 truyện chưa đồng bộ xong',{exact:true});
  await expect(summary).toBeVisible();
  await summary.click();
  const issues=page.locator('details').filter({has:summary});
  await expect(issues.getByRole('listitem')).toHaveCount(6);
  await expect(issues.getByText(/Bản Kho chung 20 byte/)).toHaveCount(5);
  await expect(page.getByText('Đã đưa 1 bản đọc lên Kho chung.',{exact:true})).toBeVisible();
  expect(puts).toBe(7);
  await expect(issues.getByRole('listitem').filter({hasText:'Bản local 1'}).getByRole('button',{name:'Tải bản đọc trên thiết bị'})).toBeVisible();
  const [withoutCatalog]=await Promise.all([
    page.waitForEvent('download'),
    issues.getByRole('listitem').filter({hasText:'Bản local 6'}).getByRole('button',{name:'Tải bản đọc trên thiết bị'}).click(),
  ]);
  expect(withoutCatalog.suggestedFilename()).toMatch(new RegExp(`^thuphong-${ids[5]}-chua-co-sha-kho-[a-f0-9]{64}\\.snapshot$`));
  expect(puts).toBe(7);
  holdAuto=true;
  holdRecheck=true;
  try{
    await page.evaluate(()=>window.dispatchEvent(new Event('online')));
    await expect.poll(()=>autoStarted).toBe(true);
    await issues.getByRole('button',{name:'Kiểm tra lại sau khi xử lý'}).click();
    await expect(issues.getByRole('button',{name:'Đã xếp hàng kiểm tra'})).toBeDisabled();
    expect(puts).toBe(7);
    releaseAuto();
    await expect(page.getByText('Đang kiểm tra lại đồng bộ với Kho chung…',{exact:true})).toBeVisible();
  }finally{releaseAuto();releaseRecheck();}
  await expect(page.getByText('Đã kiểm tra lại. Còn 6 truyện chưa đồng bộ xong.',{exact:true})).toBeVisible();
  await expect(issues.getByRole('listitem')).toHaveCount(6);
  expect(puts).toBe(13);
});
