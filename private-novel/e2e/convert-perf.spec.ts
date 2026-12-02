import {test,expect} from '@playwright/test';

test('instant default convert mode, zero % flash on fast load, and instant N+1 pre-converted chapter turn',async({page})=>{
  await page.route('**/api/**',r=>r.fulfill({status:503,json:{error:'isolated'}}));
  await page.route('**/api/cloud/**',r=>r.fulfill({json:r.request().url().includes('dictionaries')?{version:1,dictionaries:[]}:r.request().url().includes('deletions')?{ids:[],cursor:null}:{books:[],cursor:null}}));

  await page.addInitScript(()=>{
    const NativeWorker=window.Worker;
    const convertCalls:string[]=[];
    Object.assign(window,{__convertCalls:convertCalls});
    window.Worker=class extends NativeWorker{
      postMessage(message:unknown,options?:StructuredSerializeOptions){
        const msg=message as {type?:string;text?:string};
        if(msg?.type==='convert'&&typeof msg.text==='string')convertCalls.push(msg.text);
        super.postMessage(message,options||{});
      }
    };
  });

  await page.goto('/',{waitUntil:'domcontentloaded'});
  await page.evaluate(async()=>{
    localStorage.setItem('reader-default-mode','convert');
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{const r=indexedDB.open('thu-phong-v1');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
    try{
      await new Promise<void>((resolve,reject)=>{
        const tx=db.transaction(['dictionaries','settings','books','chapters'],'readwrite');
        tx.objectStore('dictionaries').put({kind:'vp',name:'Vietphrase.txt',blob:new Blob(['你好=xin chào\n山门=sơn môn\n天下=thiên hạ\n剑道=kiếm đạo']),sha256:'perf-vp-v1',updatedAt:1});
        tx.objectStore('settings').put({key:'reader',value:{theme:'sepia',font:'literata',fontSize:19,lineHeight:1.65,width:760,voiceId:'tiktok-female-1',ttsRate:1,ttsPitch:1,ttsFlex:0,highlightColor:'',background:'',textColor:'',align:'left',textShadow:false,defaultMode:'convert'}});
        tx.objectStore('books').put({id:'perf-book',title:'Truyện kiểm tra hiệu suất',author:'',status:'ready',chapterCount:2,charCount:20,createdAt:1,updatedAt:1});
        tx.objectStore('chapters').put({id:'perf-ch1',bookId:'perf-book',title:'Chương 1',text:'你好山门。',order:0,revision:1,sourceId:''});
        tx.objectStore('chapters').put({id:'perf-ch2',bookId:'perf-book',title:'Chương 2',text:'天下剑道。',order:1,revision:1,sourceId:''});
        tx.oncomplete=()=>resolve();
        tx.onerror=()=>reject(tx.error);
      });
    }finally{db.close();}
  });

  await page.goto('/read/perf-book/perf-ch1',{waitUntil:'domcontentloaded'});
  await expect(page.locator('.prose')).toContainText('Xin chào sơn môn.',{timeout:15000});
  await expect(page.locator('.worker-status')).toHaveCount(0);

  // Wait for silent N+1 background prefetch to complete
  await expect.poll(async()=>page.evaluate(()=>((window as unknown as {__convertCalls:string[]}).__convertCalls).includes('天下剑道。')),{timeout:5000}).toBe(true);
  const callsBeforeNext=await page.evaluate(()=>((window as unknown as {__convertCalls:string[]}).__convertCalls).length);

  // Turning to Chapter 2 must hit hot RAM LRU with ZERO additional Worker convert calls
  const t0=Date.now();
  await page.getByRole('link',{name:'Chương sau →'}).first().click();
  await expect(page.locator('.prose')).toContainText('Thiên hạ kiếm đạo.',{timeout:5000});
  const turnMs=Date.now()-t0;
  const callsAfterNext=await page.evaluate(()=>((window as unknown as {__convertCalls:string[]}).__convertCalls).length);
  expect(callsAfterNext).toBe(callsBeforeNext);
  expect(turnMs).toBeLessThan(1500);
});
