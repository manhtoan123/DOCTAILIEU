import {createHash} from 'node:crypto';
import {expect,test} from '@playwright/test';

test('Reader converts residual Han on first read and from saved AI output',async({page})=>{
  let aiRequests=0;
  await page.route('**/api/**',route=>{
    if(!route.request().url().endsWith('/api/ai/translate'))return route.fulfill({status:503});
    aiRequests++;
    const {model}=route.request().postDataJSON();
    return route.fulfill({json:{model,result:'Cảnh vật trở nên âm森 rợn người.',finishReason:'STOP',inputTokens:7,outputTokens:9}});
  });
  await page.goto('/');
  const dictionary='森=sâm';
  await page.evaluate(async({dictionary,sha256})=>{
    localStorage.setItem('convert-backend','local');
    const db=await new Promise<IDBDatabase>(resolve=>{
      const request=indexedDB.open('thu-phong-v1');
      request.onsuccess=()=>resolve(request.result);
    });
    await new Promise<void>((resolve,reject)=>{
      const txn=db.transaction(['books','chapters','dictionaries','settings'],'readwrite');
      txn.oncomplete=()=>resolve();txn.onerror=()=>reject(txn.error);
      txn.objectStore('books').put({id:'han-book',title:'Truyện kiểm thử',author:'',status:'ready',createdAt:1,updatedAt:1,charCount:10,chapterCount:1});
      txn.objectStore('chapters').put({id:'han-chapter',bookId:'han-book',order:0,title:'Chương mẫu',text:'村庄晚上的景色非常安静。',revision:1,sourceId:''});
      txn.objectStore('dictionaries').put({kind:'vp',name:'Từ điển mẫu',blob:new Blob([dictionary]),sha256,updatedAt:1});
      txn.objectStore('settings').put({key:'reader-options',value:{preloadAi:false}});
    });
    db.close();
  },{dictionary,sha256:createHash('sha256').update(dictionary).digest('hex')});
  await page.goto('/read/han-book/han-chapter');
  await page.getByRole('button',{name:'Dịch AI',exact:true}).click();
  const prose=page.locator('.prose');
  await expect(prose).toContainText('Cảnh vật trở nên âm sâm rợn người.');
  expect(aiRequests).toBe(1);
  await page.reload();
  await page.getByRole('button',{name:'Dịch AI',exact:true}).click();
  await expect(prose).toContainText('Cảnh vật trở nên âm sâm rợn người.');
  expect(aiRequests).toBe(1);
});
