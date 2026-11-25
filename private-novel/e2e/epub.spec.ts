import {test,expect,type Page} from '@playwright/test';
import {zipSync,strToU8} from 'fflate';
import {createHash} from 'node:crypto';
import type {Book, Chapter} from '../src/core/domain';

async function putFixtureRows(page:Page,store:'settings'|'dictionaries',rows:{key?:string;kind?:string;value?:unknown;text?:string;name?:string;sha256?:string;updatedAt?:number}[]){
 await page.evaluate(async({store,rows})=>{
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
   const request=indexedDB.open('thu-phong-v1');
   request.onsuccess=()=>resolve(request.result);
   request.onerror=()=>reject(request.error);
  });
  try{
   await new Promise<void>((resolve,reject)=>{
    const tx=db.transaction(store,'readwrite');
    for(const {text,...row} of rows){
     tx.objectStore(store).put(text===undefined?row:{...row,blob:new Blob([text])});
    }
    tx.oncomplete=()=>resolve();
    tx.onabort=()=>reject(tx.error);
    tx.onerror=()=>reject(tx.error);
   });
  }finally{db.close();}
 },{store,rows});
}

async function readImportedEpub(page:Page,title?:string){
 return page.evaluate(async title=>{
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
   const request=indexedDB.open('thu-phong-v1');
   request.onsuccess=()=>resolve(request.result);
   request.onerror=()=>reject(request.error);
  });
  try{
   const rows=<T>(store:string)=>new Promise<T[]>((resolve,reject)=>{
    const request=db.transaction(store).objectStore(store).getAll();
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
   });
   const book=(await rows<Book>('books')).find(row=>row.epub&&(!title||row.title===title));
   if(!book?.epub)throw Error('Missing synthetic EPUB');
   const chapters=(await rows<Chapter>('chapters')).filter(chapter=>chapter.bookId===book.id).sort((a,b)=>a.order-b.order);
   return {bookId:book.id,book,epub:book.epub,chapters};
  }finally{db.close();}
 },title);
}
let png:Buffer;async function validPng(page:Page){return Buffer.from(await page.evaluate(async()=>{const canvas=document.createElement('canvas');canvas.width=canvas.height=1;canvas.getContext('2d')!.fillRect(0,0,1,1);const blob=await new Promise<Blob>(resolve=>canvas.toBlob(b=>resolve(b!),'image/png'));return [...new Uint8Array(await blob.arrayBuffer())];}));}
const fixture=(withCover=true)=>Buffer.from(zipSync({'mimetype':strToU8('application/epub+zip'),'META-INF/container.xml':strToU8('<container><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>'),'OEBPS/book.opf':strToU8('<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>EPUB bố cục</dc:title>' + (withCover?'<meta name="cover" content="cover"/>':'') + '</metadata><manifest><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/><item id="cover" href="image.png" media-type="image/png"/></manifest><spine><itemref idref="c"/></spine></package>'),'OEBPS/c.xhtml':strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><head><link rel="stylesheet" href="style.css"/></head><body><h1>第一章</h1><p>你好 <em>林儿</em></p><table><tr><td>山水</td></tr></table><img src="image.png" alt="ảnh chương"/></body></html>'),'OEBPS/style.css':strToU8('body{overflow-y:scroll!important}h1{color:rgb(210,30,40)}em{font-weight:bold}table{border:2px solid #333}'),'OEBPS/image.png':png}));
const oversizedFixture=()=>Buffer.from(zipSync({'mimetype':strToU8('application/epub+zip'),'META-INF/container.xml':strToU8('<container><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>'),'OEBPS/book.opf':strToU8('<package><metadata><title>Long spine item</title></metadata><manifest><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/></spine></package>'),'OEBPS/c.xhtml':strToU8(`<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Long item</h1><p>${'甲'.repeat(70000)}</p><p>${'乙'.repeat(70000)}</p></body></html>`)}));

function anthologyFixture(lastStart = 'b') {
 const point = (title: string, href: string, children = '') =>
  `<navPoint><navLabel><text>${title}</text></navLabel><content src="${href}"/>${children}</navPoint>`;
 return Buffer.from(zipSync({
  mimetype: strToU8('application/epub+zip'),
  'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>'),
  'book.opf': strToU8('<package><metadata><title>Tuyển tập</title></metadata><manifest><item id="first" href="first.xhtml" media-type="application/xhtml+xml"/><item id="last" href="last.xhtml" media-type="application/xhtml+xml"/><item id="toc" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest><spine toc="toc"><itemref idref="first"/><itemref idref="last"/></spine></package>'),
  'toc.ncx': strToU8('<ncx><navMap>' + point('Tuyển tập', 'first.xhtml',
   point('Truyện A', 'first.xhtml#a', point('Chương 1', 'first.xhtml#a1') + point('Chương 2', 'first.xhtml#a2'))
   + point('Truyện B', 'first.xhtml#' + lastStart, point('Chương 1', 'last.xhtml#b1')),
  ) + '</navMap></ncx>'),
  'first.xhtml': strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><head><link rel="stylesheet" href="style.css"/></head><body><p>Trang đầu</p><h1 id="a">Truyện A</h1><h2 id="a1">Chương 1</h2><p>Riêng A1</p><h2 id="a2">Chương 2</h2><p>Riêng A2</p><h1 id="b">Truyện B</h1><p>Mở đầu B</p></body></html>'),
  'last.xhtml': strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><body><h2 id="b1">Chương 1</h2><p>Riêng B1</p></body></html>'),
  'style.css': strToU8('h1{color:rgb(210,30,40)}'),
 }));
}
async function isolated(page:Page){await page.route('**/api/cloud/**',r=>r.fulfill({json:r.request().url().includes('dictionaries')?{version:1,dictionaries:[]}:{books:[],ids:[],cursor:null,public:true}}));await page.route('**/api/prompts**',r=>r.fulfill({json:{revision:0,rows:[]}}));await page.route(/\/api\/state(?:\?|$)/,r=>r.fulfill({status:503,json:{error:'isolated'}}));await page.route('**/api/ai/keys',r=>r.fulfill({json:{keys:[]}}));await page.goto('/',{waitUntil:'domcontentloaded'});await page.getByRole('button',{name:'Thêm truyện',exact:true}).waitFor();await putFixtureRows(page,'settings',[{key:'reader-options',value:{preloadAi:false,autoNext:false}}]);}

test('EPUB anthology uses TOC anchors and publishes all stories in one Album', async ({page}) => {
 await isolated(page);
 const buffer = anthologyFixture();
 await page.getByRole('button',{name:'Thêm truyện',exact:true}).click();
 await page.getByLabel(/^(Chọn|Đổi) file$/).setInputFiles({name:'Tuyển tập.epub',mimeType:'application/epub+zip',buffer});
 await page.getByRole('button',{name:'Tách EPUB thành nhiều truyện',exact:true}).click({timeout:45000});
 await page.getByLabel('Album đích').fill('Album EPUB');
 await expect(page.getByLabel('Truyện xem trước').locator('option')).toHaveText(['1. Truyện A · 2 chương','2. Truyện B · 2 chương']);
 const preview = page.frameLocator('iframe[title="Chữ và ảnh tài liệu"]').locator('body');
 await expect(preview).toContainText('Riêng A1');
 await expect(preview).not.toContainText('Riêng A2');
 await page.getByLabel('Chương xem trước').selectOption('1');
 await expect(preview).toContainText('Riêng A2');
 await expect(preview).not.toContainText('Mở đầu B');
 await page.getByRole('button',{name:'Nhập 2 truyện',exact:true}).click();
 await expect(page.frameLocator('.epub-frame').locator('h1')).toHaveCSS('color','rgb(210, 30, 40)');
 const saved = await page.evaluate(async () => {
  const db = await new Promise<IDBDatabase>((resolve,reject)=>{
   const request = indexedDB.open('thu-phong-v1');
   request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
  });
  try {
   const rows = <T>(store:string) => new Promise<T[]>((resolve,reject)=>{
    const request=db.transaction(store).objectStore(store).getAll();
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
   });
   const [books,chapters,sources] = await Promise.all([
    rows<Book>('books'),rows<Chapter>('chapters'),rows<{id:string;bookId:string;sha256:string;blob:Blob}>('sources'),
   ]);
   return Promise.all(books.sort((a,b)=>a.title.localeCompare(b.title)).map(async book=>{
    const source=sources.find(row=>row.bookId===book.id)!;
    const cache=(await rows<{key:string;value:unknown}>('settings')).find(item=>item.key===`epub-original:${source.sha256}`);
    if(!(cache?.value instanceof Blob)||source.blob.size)throw Error('Tuyển tập phải lưu một Blob dùng chung.');
    const bytes=await cache.value.arrayBuffer();
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),byte=>byte.toString(16).padStart(2,'0')).join('');
    return {title:book.title,album:book.album,status:book.status,sourceId:source.id,sha256:source.sha256,hash,
     chapters:chapters.filter(chapter=>chapter.bookId===book.id).sort((a,b)=>a.order-b.order).map(chapter=>chapter.text)};
   }));
  } finally {db.close();}
 });
 expect(saved.map(book=>[book.title,book.album,book.status])).toEqual([
  ['Truyện A','Album EPUB','ready'],['Truyện B','Album EPUB','ready'],
 ]);
 const hash=createHash('sha256').update(buffer).digest('hex');
 expect(saved.every(book=>book.sha256===hash&&book.hash===hash)).toBe(true);
 expect(new Set(saved.map(book=>book.sourceId)).size).toBe(2);
 expect(saved[0].chapters).toEqual(['Truyện A\nChương 1\nRiêng A1','Chương 2\nRiêng A2']);
 expect(saved[1].chapters).toEqual(['Truyện B\nMở đầu B','Chương 1\nRiêng B1']);
});

test('EPUB separates numbered stories within a series, keeps a matching image pack and uses the first story image',async({page})=>{
 await isolated(page);
 const image=await validPng(page);
 const point=(title:string,id:string,children='')=>`<navPoint><navLabel><text>${title}</text></navLabel><content src="story.xhtml#${id}"/>${children}</navPoint>`;
 const buffer=Buffer.from(zipSync({
  mimetype:strToU8('application/epub+zip'),
  'META-INF/container.xml':strToU8('<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>'),
  'book.opf':strToU8('<package><manifest><item id="s" href="story.xhtml" media-type="application/xhtml+xml"/><item id="n" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest><spine toc="n"><itemref idref="s"/></spine></package>'),
  'toc.ncx':strToU8('<ncx><navMap>'+point('Tuyển tập','intro')+point('Series mẫu','series',
   point('第1篇 A','a',point('第01章','a1'))+point('第1篇 A 图包','pack')+
   point('第7篇 B','b',point('第01章','b1'))+point('第8篇 C','c',point('第01章','c1')))+
   '</navMap></ncx>'),
  'story.xhtml':strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><body><h1 id="intro">Tuyển tập</h1><h2 id="series">Tựa series</h2><img src="series.png"/><h3 id="a">Truyện A</h3><img src="a.png"/><h4 id="a1">Chương A</h4><h4 id="pack">Ảnh thêm của A</h4><h3 id="b">Truyện B</h3><h4 id="b1">Chương B</h4><h3 id="c">Truyện C</h3><h4 id="c1">Chương C</h4></body></html>'),
  'series.png':image,'a.png':image,
 }));
 await page.getByRole('button',{name:'Thêm truyện',exact:true}).click();
 await page.getByLabel(/^(Chọn|Đổi) file$/).setInputFiles({name:'Nested.epub',mimeType:'application/epub+zip',buffer});
 await page.getByRole('button',{name:'Tách EPUB thành nhiều truyện',exact:true}).click({timeout:45000});
 await expect(page.getByLabel('Truyện xem trước').locator('option')).toHaveCount(3);
 await page.getByLabel('Tách EPUB theo').selectOption('2');
 await expect(page.getByLabel('Truyện xem trước').locator('option')).toHaveCount(4);
 await page.getByLabel('Tách EPUB theo').selectOption('auto');
 await expect(page.getByLabel('Truyện xem trước').locator('option')).toHaveCount(3);
 for(const width of [860,390]){
  await page.setViewportSize({width,height:834});
  for(const theme of ['light','sepia','dark']){
   await page.evaluate(theme=>{document.documentElement.dataset.uiTheme=theme;},theme);
   const dialog=page.getByRole('dialog',{name:'Thêm truyện'});
   expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
   await expect(page.getByLabel('Tách EPUB theo')).toHaveValue('auto');
  }
 }
 await expect(page.getByRole('img',{name:'Bìa lấy từ ảnh đầu truyện'})).toBeVisible();
 await expect(page.getByLabel('Chương xem trước').locator('option')).toHaveCount(2);
 await page.getByLabel('Chương xem trước').selectOption('1');
 const preview=page.frameLocator('iframe[title="Chữ và ảnh tài liệu"]').locator('body');
 await expect(preview).toContainText('Ảnh thêm của A');
 await expect(preview).not.toContainText('Truyện B');
 await page.getByLabel('Album đích').fill('Album EPUB');
 await page.getByRole('button',{name:'Nhập 3 truyện',exact:true}).click();
 await expect(page.frameLocator('.epub-frame').locator('body')).toContainText('Chương A');
 const saved=await readImportedEpub(page,'第1篇 A');
 expect(saved.book.album).toBe('Album EPUB/Series mẫu');
 expect(saved.epub.coverPath).toBe('a.png');
 expect(saved.epub.source.sha256).toBe(createHash('sha256').update(buffer).digest('hex'));
});

test('numbered EPUB groups survive a leading TOC, a large font and a missing preview image', async ({page}) => {
 await isolated(page);
 const paths=['toc.xhtml','text/titlepage_1.xhtml','text/page_1_1.html','text/titlepage_2.xhtml','text/page_2_1.html'];
 const chapters=['Mục lục','Bìa A','Nội dung A','Bìa B','Nội dung B'];
 const rows=paths.map((path,i)=>[
  path,strToU8(`<html xmlns="http://www.w3.org/1999/xhtml"><body><p>${chapters[i]}</p>${i===2?'<img src="missing.png"/>':''}</body></html>`),
 ]);
 const buffer=Buffer.from(zipSync({
  mimetype:strToU8('application/epub+zip'),
  'META-INF/container.xml':strToU8('<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>'),
  'book.opf':strToU8(`<package><manifest>${paths.map((path,i)=>`<item id="i${i}" href="${path}" media-type="application/xhtml+xml"/>`).join('')}<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="font" href="font.ttf" media-type="font/ttf"/></manifest><spine toc="ncx">${paths.map((_,i)=>`<itemref idref="i${i}"/>`).join('')}</spine></package>`),
  'toc.ncx':strToU8('<ncx><navMap><navPoint><navLabel><text>Truyện A</text></navLabel><content src="text/titlepage_1.xhtml"/></navPoint><navPoint><navLabel><text>Truyện B</text></navLabel><content src="text/titlepage_2.xhtml"/></navPoint></navMap></ncx>'),
  'font.ttf':new Uint8Array(17*1048576),
  ...Object.fromEntries(rows),
 }));
 await page.getByRole('button',{name:'Thêm truyện',exact:true}).click();
 await page.getByLabel(/^(Chọn|Đổi) file$/).setInputFiles({name:'Numbered.epub',mimeType:'application/epub+zip',buffer});
 await page.getByRole('button',{name:'Tách EPUB thành nhiều truyện',exact:true}).click({timeout:45000});
 await expect(page.getByLabel('Truyện xem trước').locator('option')).toHaveText(['1. Truyện A · 1 chương','2. Truyện B · 1 chương']);
 await expect(page.frameLocator('iframe[title="Chữ và ảnh tài liệu"]').locator('body')).toContainText('Nội dung A');
 await expect(page.getByText('1 ảnh không hiển thị trong bản xem trước.')).toBeVisible();
 await page.getByLabel('Album đích').fill('Album EPUB');
 await page.getByRole('button',{name:'Nhập 2 truyện',exact:true}).click();
 await expect(page.frameLocator('.epub-frame').locator('body')).toContainText('Bìa A');
 const saved=await readImportedEpub(page,'Truyện A');
 expect(saved.chapters.map(chapter=>chapter.text)).toEqual(['Bìa A\nNội dung A']);
 expect(saved.epub.source.sha256).toBe(createHash('sha256').update(buffer).digest('hex'));
});

test('selected anthology EPUB exposes all 38 stories and their chapter sections in preview', async ({page}) => {
 test.skip(!process.env.EPUB_SELECTED_FILE, 'Uses the explicitly selected read-only EPUB fixture.');
 await isolated(page);
 await page.getByRole('button',{name:'Thêm truyện',exact:true}).click();
 await page.getByLabel(/^(Chọn|Đổi) file$/).setInputFiles(process.env.EPUB_SELECTED_FILE!);
 await page.getByRole('button',{name:'Tách EPUB thành nhiều truyện',exact:true}).click({timeout:45000});
 await expect(page.getByLabel('Truyện xem trước').locator('option')).toHaveCount(38);
 const chapterSelect=page.getByLabel('Truyện xem trước'), chapterOptions=page.getByLabel('Chương xem trước').locator('option');
 let chapterTotal=0;
 for(let index=0;index<38;index++){
  await chapterSelect.selectOption(String(index));
  await expect.poll(()=>chapterOptions.count()).toBeGreaterThan(0);
  chapterTotal+=await chapterOptions.count();
 }
 expect(chapterTotal).toBe(181);
});

test('selected numbered anthology exposes its stories without importing the file',async({page})=>{
 test.skip(!process.env.EPUB_NUMBERED_FILE,'Uses the explicitly selected read-only EPUB fixture.');
 await isolated(page);
 await page.setViewportSize({width:860,height:834});
 await page.getByRole('button',{name:'Thêm truyện',exact:true}).click();
 await page.getByLabel(/^(Chọn|Đổi) file$/).setInputFiles(process.env.EPUB_NUMBERED_FILE!);
 await page.getByRole('button',{name:'Tách EPUB thành nhiều truyện',exact:true}).click({timeout:45000});
 const stories=page.getByLabel('Truyện xem trước');
 await expect(stories.locator('option')).toHaveCount(150);
 for(const [index,ordinal] of [[0,1],[1,7],[2,8]]){
  await stories.selectOption(String(index));
  await expect(stories.locator('option:checked')).toContainText(`第${ordinal}篇`);
  await expect(page.getByRole('img',{name:'Bìa lấy từ ảnh đầu truyện'})).toBeVisible();
 }
 await page.getByLabel('Album đích').fill('Album kiểm tra');
 await expect(page.getByRole('button',{name:'Nhập 150 truyện'})).toBeEnabled();
});
test('EPUB without declared cover uses its first content image',async({page})=>{
 await isolated(page);png=await validPng(page);
 await page.getByRole('button',{name:'Thêm truyện',exact:true}).click();
 await page.getByLabel(/^(Chọn|Đổi) file$/).setInputFiles({name:'cover-fallback.epub',mimeType:'application/epub+zip',buffer:fixture(false)});
 await page.getByRole('button',{name:'Nhập truyện',exact:true}).click();
 await expect(page.frameLocator('.epub-frame').locator('h1')).toHaveText('第一章');
 const {book,epub}=await readImportedEpub(page);
 expect(epub.coverPath).toBe('OEBPS/image.png');
 expect(book.cover).toBeDefined();
});
test('EPUB first chapter keeps styles/images/table in raw, Convert and AI; cover shelf/background remain usable',async({page})=>{
 await isolated(page);png=await validPng(page);let calls=0;await page.route('**/api/ai/translate',r=>{calls++;const input=r.request().postDataJSON(),row=JSON.parse(input.text);return r.fulfill({json:{result:JSON.stringify(Object.fromEntries(Object.keys(row).map(key=>[key,'Dịch đoạn '+key]))),model:input.model,finishReason:'STOP',inputTokens:1,outputTokens:1}});});
 await page.getByRole('button',{name:'Thêm truyện',exact:true}).click();await page.getByLabel(/^(Chọn|Đổi) file$/).setInputFiles({name:'EPUB bố cục.epub',mimeType:'application/epub+zip',buffer:fixture()});await page.getByRole('button',{name:'Nhập truyện',exact:true}).click();const frame=page.frameLocator('.epub-frame');await expect(frame.locator('h1')).toHaveText('第一章');await expect(frame.locator('body')).toHaveCSS('overflow-y','visible');
 await expect(page.locator('.reader')).toHaveCSS('background-image',/paper-grain\.png/);
 await expect(frame.locator('html')).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
await expect.poll(()=>frame.locator('html').evaluate(el=>el.scrollHeight-el.clientHeight)).toBeLessThanOrEqual(1);await expect(frame.locator('h1')).toHaveCSS('color','rgb(210, 30, 40)');await expect(frame.locator('em')).toHaveText('林儿');await expect(frame.locator('table')).toHaveCount(1);await expect.poll(()=>frame.locator('img').evaluate(img=>(img as HTMLImageElement).naturalWidth)).toBe(1);expect(calls).toBe(0);
 await putFixtureRows(page,'dictionaries',[{kind:'vp',name:'VP-test.txt',sha256:'a'.repeat(64),text:'你好=Xin chào\n林儿=Lâm Nhi\n山水=Sơn thủy\n第一章=Chương đầu\n',updatedAt:1},{kind:'hanviet',name:'HV-test.txt',sha256:'b'.repeat(64),text:'你=nhĩ\n好=hảo\n林=lâm\n儿=nhi\n山=sơn\n水=thủy\n',updatedAt:1}]);await page.getByRole('button',{name:'Convert',exact:true}).click();await expect(frame.locator('em')).toHaveText(/Lâm Nhi/i);await expect(frame.locator('table')).toContainText(/Sơn thủy/i);await expect.poll(()=>frame.locator('img').evaluate(img=>(img as HTMLImageElement).naturalWidth)).toBe(1);
 await page.getByRole('button',{name:'Bản gốc',exact:true}).click();await page.getByRole('button',{name:'Dịch AI',exact:true}).click();await expect(frame.locator('h1')).toHaveText('Dịch đoạn 0');await expect(frame.locator('em')).toHaveText('Dịch đoạn 2');await expect(frame.locator('table')).toHaveCount(1);await expect(frame.locator('h1')).toHaveCSS('color','rgb(210, 30, 40)');expect(calls).toBe(1);await page.goto('/',{waitUntil:'domcontentloaded'});await expect(page.locator('.cover-shelf .cover img')).toHaveCount(1);await page.goto('/settings/appearance',{waitUntil:'domcontentloaded'});await page.getByLabel('Chọn ảnh nền tủ truyện').setInputFiles({name:'background.png',mimeType:'image/png',buffer:png});await expect(page.locator('.shell')).toHaveClass(/has-library-background/);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.getByRole('button',{name:'Bỏ ảnh nền',exact:true}).click();await expect(page.locator('.shell')).not.toHaveClass(/has-library-background/);
});
test('EPUB uses page scrolling and readable text when its bridge fails',async({page})=>{
 await isolated(page);png=await validPng(page);
 await putFixtureRows(page,'settings',[{key:'reader',value:{theme:'dark'}}]);
 await page.evaluate(()=>{
  const state={paused:true,latest:undefined as MessageEvent|undefined};
  Object.assign(window,{epubSmokeState:state});
  window.addEventListener('message',event=>{
   if(state.paused&&event.data?.epub&&event.data.paintReady===true){
    state.latest=event;
    event.stopImmediatePropagation();
   }
  },true);
 });
 await page.getByRole('button',{name:'Thêm truyện',exact:true}).click();
 await page.getByLabel(/^(Chọn|Đổi) file$/).setInputFiles({name:'EPUB mẫu.epub',mimeType:'application/epub+zip',buffer:fixture()});
 await page.getByRole('button',{name:'Nhập truyện',exact:true}).click();
 await expect(page.getByText(/Đang đọc dạng văn bản/)).toBeVisible({timeout:12000});
 await expect(page.locator('.epub-frame')).toHaveCount(0);
 await expect(page.locator('.prose')).toContainText('山水');
 await page.getByRole('button',{name:'Thử lại bố cục'}).click();
 await expect(page.locator('.epub-frame')).toHaveCSS('opacity','0');
 await expect(page.frameLocator('.epub-frame').locator('html')).toHaveCSS('background-color','rgb(22, 27, 25)');
 await page.waitForFunction(()=>{
  const state=(window as unknown as {epubSmokeState:{latest?:MessageEvent}}).epubSmokeState;
  return !!state.latest&&state.latest.source===document.querySelector<HTMLIFrameElement>('.epub-frame')?.contentWindow;
 });
 await page.evaluate(()=>{
  const state=(window as unknown as {epubSmokeState:{paused:boolean;latest?:MessageEvent}}).epubSmokeState;
  state.paused=false;
  const event=state.latest!;
  window.dispatchEvent(new MessageEvent('message',{source:event.source,data:event.data,origin:event.origin}));
 });
 await expect(page.locator('.epub-frame')).toHaveCSS('opacity','1');
 await expect(page.frameLocator('.epub-frame').locator('html')).toHaveCSS('background-color','rgb(22, 27, 25)');
 await expect(page.frameLocator('.epub-frame').locator('h1')).toHaveText('第一章');
});
test('EPUB layout opens even when the standalone bridge request is unavailable',async({page})=>{
 await isolated(page);png=await validPng(page);
 await page.route('**/epub-bridge-v2.js',route=>route.abort());
 await page.getByRole('button',{name:'Thêm truyện',exact:true}).click();
 await page.getByLabel(/^(Chọn|Đổi) file$/).setInputFiles({name:'Bridge.epub',mimeType:'application/epub+zip',buffer:fixture()});
 await page.getByRole('button',{name:'Nhập truyện',exact:true}).click();
 await expect(page.locator('.epub-frame')).toHaveCSS('opacity','1');
 expect(await page.frameLocator('.epub-frame').locator('script[nonce]').getAttribute('src')).toBeNull();
 await expect(page.frameLocator('.epub-frame').locator('img')).toHaveJSProperty('naturalWidth',1);
});
test('oversized EPUB spine item is split into bounded layout chapters before import',async({page})=>{
 await isolated(page);await page.getByRole('button',{name:'Thêm truyện',exact:true}).click();await page.getByLabel(/^(Chọn|Đổi) file$/).setInputFiles({name:'Long spine item.epub',mimeType:'application/epub+zip',buffer:oversizedFixture()});await expect(page.getByText('Chương dài này sẽ được chia thành 2 phần khi nhập.')).toBeVisible();await page.getByRole('button',{name:'Nhập truyện',exact:true}).click();const firstFrame=page.frameLocator('.epub-frame');await expect(firstFrame.locator('h1')).toHaveText('Long item');
 const imported=await readImportedEpub(page);expect(imported.epub.spine).toEqual(['OEBPS/c.xhtml','OEBPS/c.xhtml']);expect(imported.chapters.map(chapter=>chapter.title)).toEqual(['Mục 1','Mục 1 · phần 2']);expect(imported.chapters.every(chapter=>chapter.text.length<=128000&&chapter.epub?.path==='OEBPS/c.xhtml')).toBe(true);expect(imported.chapters[0].epub?.body).toContain('甲');expect(imported.chapters[1].epub?.body).toContain('乙');await page.goto(`/read/${imported.bookId}/${imported.chapters[1].id}`);await expect(page.frameLocator('.epub-frame').locator('body')).toContainText('乙');
});
test('selected EPUB: only first story chapter layout/Convert/AI mapping, isolated cloud and mocked AI',async({page})=>{
 test.skip(!process.env.EPUB_SELECTED_FILE,'Actual EPUB is used only when explicitly supplied.');test.setTimeout(180000);await isolated(page);let requests=0;await page.route('**/api/ai/translate',r=>{requests++;const input=r.request().postDataJSON();return r.fulfill({json:{result:JSON.stringify(JSON.parse(input.text)),model:input.model,finishReason:'STOP',inputTokens:0,outputTokens:0}});});
 await page.getByRole('button',{name:'Thêm truyện',exact:true}).click();await page.getByLabel(/^(Chọn|Đổi) file$/).setInputFiles(process.env.EPUB_SELECTED_FILE!);await page.getByRole('button',{name:'Nhập truyện',exact:true}).click();await expect(page.locator('.epub-frame')).toBeVisible({timeout:90000});
 const imported=await readImportedEpub(page);const chapter=imported.chapters.find(c=>/^第一章/.test(c.title));
 if(!chapter?.epub)throw Error('Missing EPUB chapter in selected fixture');
 const selected={bookId:imported.bookId,chapterId:chapter.id,chapters:imported.chapters.length,chars:chapter.text.length,nodes:chapter.epub.nodes.length,images:(chapter.epub.body.match(/<img\b/g)||[]).length,sourceBytes:imported.epub.source.bytes};expect(selected.chapters).toBe(21);expect(selected.sourceBytes).toBe(50432417);expect(selected.nodes).toBeGreaterThan(800);await page.goto(`/read/${selected.bookId}/${selected.chapterId}`);const frame=page.frameLocator('.epub-frame');await expect(frame.locator('body')).toBeVisible();await expect(frame.locator('img')).toHaveCount(selected.images);await expect.poll(()=>frame.locator('img').evaluateAll(imgs=>imgs.every(img=>(img as HTMLImageElement).naturalWidth>0)),{timeout:60000}).toBe(true);const originalStructure=await frame.locator('body').evaluate(b=>({p:b.querySelectorAll('p').length,tables:b.querySelectorAll('table').length,images:b.querySelectorAll('img').length}));
 await putFixtureRows(page,'dictionaries',[{kind:'vp',name:'VP-test.txt',sha256:'a'.repeat(64),text:'剑仙=Kiếm tiên\n',updatedAt:1},{kind:'hanviet',name:'HV-test.txt',sha256:'b'.repeat(64),text:'剑=kiếm\n仙=tiên\n',updatedAt:1}]);await page.getByRole('button',{name:'Convert',exact:true}).click();await expect(page.locator('.reader-convert-status')).toHaveCount(0);await expect(frame.locator('body')).toContainText(/Kiếm tiên/i,{timeout:60000});await page.getByRole('button',{name:'Bản gốc',exact:true}).click();await page.getByRole('button',{name:'Dịch AI',exact:true}).click();await expect(page.locator('.reader-convert-status')).toHaveCount(0,{timeout:90000});await expect(frame.locator('body')).toBeVisible();expect(await frame.locator('body').evaluate(b=>({p:b.querySelectorAll('p').length,tables:b.querySelectorAll('table').length,images:b.querySelectorAll('img').length}))).toEqual(originalStructure);expect(requests).toBeGreaterThan(1);console.log(JSON.stringify({sample:'first-story-chapter-only',chapters:selected.chapters,chars:selected.chars,nodes:selected.nodes,images:selected.images,aiRequestsMocked:requests,sourceBytes:selected.sourceBytes}));
});
