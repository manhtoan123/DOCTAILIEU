import {test,expect,type Page} from '@playwright/test';
import {zipSync,strToU8} from 'fflate';
import {createHash} from 'node:crypto';

const source='Chương 1: Bình minh\n\nVăn bản tổng hợp đầu tiên.\n\nChương 2: Trở về\n\nVăn bản tổng hợp tiếp theo.\n';
const txt={name:'binh-minh.txt',mimeType:'text/plain',buffer:Buffer.from(source)};
test.beforeEach(async({context})=>{await context.route('**/api/**',r=>r.fulfill({status:503,json:{error:'isolated synthetic import dialog fixture'}}));});
async function open(page:Page){await page.goto('/');await page.getByRole('button',{name:'Thêm truyện',exact:true}).click();return page.getByRole('dialog',{name:'Thêm truyện',exact:true});}
async function saved(page:Page){return page.evaluate(async()=>{
 const db=await new Promise<IDBDatabase>(resolve=>{const r=indexedDB.open('thu-phong-v1');r.onsuccess=()=>resolve(r.result);});const read=(name:string)=>new Promise<any[]>(resolve=>{const r=db.transaction(name).objectStore(name).getAll();r.onsuccess=()=>resolve(r.result);});const books=await read('books'),chapters=await read('chapters'),sources=await read('sources'),jobs=await read('importJobs');db.close();return {books,chapters,jobs,sources:await Promise.all(sources.map(async({blob,...s})=>({...s,raw:Array.from(new Uint8Array(await blob.arrayBuffer()))})))};
 });}

test('file first dialog keeps the action visible and imports the chosen TXT without changing its bytes',async({page})=>{
 const dialog=await open(page);await expect(dialog.getByLabel('Hoặc dán nội dung',{exact:true})).not.toBeVisible();await expect(dialog.getByRole('combobox',{name:'Encoding',includeHidden:true})).not.toBeVisible();
 const input=dialog.getByLabel(/^(Chọn|Đổi) file$/);await input.focus();await expect(input).toBeFocused();await input.setInputFiles(txt);await expect(dialog.getByRole('region',{name:'Xem trước chia chương'})).toContainText('2 chương');await expect(dialog.locator('.import-source-card')).toContainText(txt.name);
 await dialog.getByLabel('Tên truyện',{exact:true}).fill('Synthetic TXT layout');await dialog.getByLabel('Album (không bắt buộc)',{exact:true}).fill('Tác giả/Series');const button=dialog.getByRole('button',{name:'Nhập truyện',exact:true});await expect(button).toBeEnabled();const box=await button.boundingBox();expect(box!.y+box!.height).toBeLessThanOrEqual((await page.viewportSize())!.height);expect((await saved(page)).books).toHaveLength(0);
 await button.click();await expect(page.locator('.reader-book-heading h1')).toHaveText('Synthetic TXT layout');const data=await saved(page);expect(data.books).toHaveLength(1);expect(data.books[0]).toMatchObject({status:'ready',album:'Tác giả/Series',chapterCount:2});expect(data.sources[0]).toMatchObject({encoding:'utf-8',raw:Array.from(txt.buffer),sha256:createHash('sha256').update(txt.buffer).digest('hex')});expect(data.jobs).toEqual([expect.objectContaining({bookId:data.books[0].id,phase:'committed'})]);
});

test('paste and advanced controls remain available, invalid regex blocks import, then recovery permits one submit',async({page})=>{
 const dialog=await open(page);await dialog.getByText('Dán nội dung truyện',{exact:true}).click();await dialog.getByLabel('Hoặc dán nội dung',{exact:true}).fill(source);await dialog.getByLabel('Tên truyện',{exact:true}).fill('Synthetic paste layout');const preview=dialog.getByRole('region',{name:'Xem trước chia chương'});await expect(preview).toContainText('2 chương');
 await dialog.getByText('Cách đọc TXT',{exact:true}).click();await expect(dialog.getByRole('combobox',{name:'Encoding',exact:true})).toHaveValue('auto');await dialog.getByText('Regex nhận diện tùy chỉnh',{exact:true}).click();const regex=dialog.getByPlaceholder('Ví dụ: ^第[0-9一二三十百]+章');await regex.fill('[');await expect(preview.getByRole('alert')).toBeVisible();await expect(dialog.getByRole('button',{name:'Nhập truyện',exact:true})).toBeDisabled();await regex.fill('');await expect(preview.getByRole('alert')).toHaveCount(0);await expect(preview).toContainText('2 chương');await dialog.getByText('Cách đọc TXT',{exact:true}).click();
 await dialog.getByRole('button',{name:'Nhập truyện',exact:true}).click();await expect(page.locator('.reader-book-heading h1')).toHaveText('Synthetic paste layout');const data=await saved(page);expect(data.books).toHaveLength(1);expect(data.chapters).toHaveLength(2);expect(data.sources[0].raw).toEqual(Array.from(Buffer.from(source)));expect(data.jobs).toEqual([expect.objectContaining({bookId:data.books[0].id,phase:'committed'})]);
});

test('changing to a file then removing it retains the expanded paste draft and closing writes no book',async({page})=>{
 const dialog=await open(page);await dialog.getByText('Dán nội dung truyện',{exact:true}).click();await dialog.getByRole('textbox',{name:'Hoặc dán nội dung',exact:true}).fill(source);await dialog.getByLabel('Tên truyện',{exact:true}).fill('Draft to preserve');await dialog.getByLabel(/^(Chọn|Đổi) file$/).setInputFiles(txt);await expect(dialog.getByRole('textbox',{name:'Hoặc dán nội dung',exact:true})).toHaveCount(0);await dialog.getByRole('button',{name:'Bỏ chọn',exact:true}).click();await expect(dialog.getByRole('textbox',{name:'Hoặc dán nội dung',exact:true})).toBeVisible();await expect(dialog.getByRole('textbox',{name:'Hoặc dán nội dung',exact:true})).toHaveValue(source);await expect(dialog.getByLabel('Tên truyện',{exact:true})).toHaveValue('Draft to preserve');await dialog.getByRole('button',{name:'Đóng',exact:true}).last().click();const data=await saved(page);expect([data.books.length,data.chapters.length,data.sources.length,data.jobs.length]).toEqual([0,0,0,0]);
});

test('EPUB retains its own import path and reading layout',async({page})=>{
 const dialog=await open(page);const bytes=Buffer.from(zipSync({'mimetype':strToU8('application/epub+zip'),'META-INF/container.xml':strToU8('<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>'),'book.opf':strToU8('<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>Synthetic EPUB</dc:title></metadata><manifest><item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="chapter"/></spine></package>'),'chapter.xhtml':strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Bình minh</h1><p>Văn bản EPUB tổng hợp.</p></body></html>')}));await dialog.getByLabel(/^(Chọn|Đổi) file$/).setInputFiles({name:'synthetic.epub',mimeType:'application/epub+zip',buffer:bytes});await expect(dialog.locator('.import-source-card')).toContainText('synthetic.epub');await expect(dialog.getByText('Cách đọc TXT',{exact:true})).toHaveCount(0);await expect(dialog.getByRole('region',{name:'Xem trước chia chương'})).toHaveCount(0);await dialog.getByRole('button',{name:'Nhập truyện',exact:true}).click();await expect(page.locator('.epub-frame')).toBeVisible();await expect(page.frameLocator('.epub-frame').locator('body')).toContainText('Văn bản EPUB tổng hợp.');const data=await saved(page);expect(data.books).toHaveLength(1);expect(data.books[0].epub).toBeTruthy();expect(data.jobs).toEqual([expect.objectContaining({bookId:data.books[0].id,phase:'committed'})]);
});

test('switching or clearing file resets auto-filled title and duplicate EPUB names existing book and album',async({page})=>{
 const epub=(title:string)=>Buffer.from(zipSync({'mimetype':strToU8('application/epub+zip'),'META-INF/container.xml':strToU8('<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>'),'book.opf':strToU8(`<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>${title}</dc:title></metadata><manifest><item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="chapter"/></spine></package>`),'chapter.xhtml':strToU8(`<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>${title}</h1><p>Nội dung ${title}.</p></body></html>`)}));
 const first=epub('First EPUB'),second=epub('Second EPUB');
 const dialog=await open(page);
 const picker=dialog.getByLabel(/^(Chọn|Đổi) file$/),titleInput=dialog.getByLabel('Tên truyện',{exact:true});
 await picker.setInputFiles({name:'first-book.epub',mimeType:'application/epub+zip',buffer:first});
 await expect(titleInput).toHaveValue('first-book');
 await picker.setInputFiles({name:'second-book.epub',mimeType:'application/epub+zip',buffer:second});
 await expect(titleInput).toHaveValue('second-book');
 await dialog.getByRole('button',{name:'Bỏ chọn',exact:true}).click();
 await expect(titleInput).toHaveValue('');
 await picker.setInputFiles({name:'first-book.epub',mimeType:'application/epub+zip',buffer:first});
 await expect(titleInput).toHaveValue('first-book');
 await dialog.getByLabel('Album (không bắt buộc)',{exact:true}).fill('Tác giả kiểm thử');
 await dialog.getByRole('button',{name:'Nhập truyện',exact:true}).click();
 await expect(page.locator('.epub-frame')).toBeVisible();
 await page.getByRole('link',{name:'← Về Album'}).click();
 const retryDialog=await open(page);
 await retryDialog.getByLabel(/^(Chọn|Đổi) file$/).setInputFiles({name:'renamed-copy.epub',mimeType:'application/epub+zip',buffer:first});
 await retryDialog.getByRole('button',{name:'Nhập truyện',exact:true}).click();
 await expect(retryDialog.getByRole('alert')).toContainText('EPUB này đã có trên thiết bị: "first-book" (Album: Tác giả kiểm thử).');
});

test('custom regex supports cross-line and mid-line lookbehind losslessly in preview and import',async({page})=>{
 const lookbehindText='Mở đầu\nMục 1 bỏ qua\nNội dung 0\n\nMục 2 sau dòng trống\nĐoạn kết。Mục 3 giữa dòng\nHết.';
 const dialog=await open(page);
 await dialog.getByLabel(/^(Chọn|Đổi) file$/).setInputFiles({name:'lookbehind.txt',mimeType:'text/plain',buffer:Buffer.from(lookbehindText)});
 await dialog.getByText('Cách đọc TXT',{exact:true}).click();
 await dialog.getByText('Regex nhận diện tùy chỉnh',{exact:true}).click();
 await dialog.getByPlaceholder('Ví dụ: ^第[0-9一二三十百]+章').fill('(?<=\\n\\n)Mục \\d+.*|(?<=。)Mục \\d+.*');
 const preview=dialog.getByRole('region',{name:'Xem trước chia chương'});
 await expect(preview).toContainText('3 chương');
 await dialog.getByRole('button',{name:'Nhập truyện',exact:true}).click();
 await expect(page.locator('.reader-book-heading h1')).toHaveText('lookbehind');
 const data=await saved(page);
 expect(data.books[0].chapterCount).toBe(3);
 expect(data.chapters.sort((a,b)=>a.order-b.order).map(c=>c.title)).toEqual(['lookbehind','Mục 2 sau dòng trống','Mục 3 giữa dòng']);
 expect(data.chapters.sort((a,b)=>a.order-b.order).map(c=>c.text).join('')).toBe(lookbehindText);
 expect(data.sources[0].raw).toEqual(Array.from(Buffer.from(lookbehindText)));
});

test('staging EPUB appears in Settings About and can be cleared directly from ImportDialog',async({page})=>{
 const bytes=Buffer.from(zipSync({'mimetype':strToU8('application/epub+zip'),'META-INF/container.xml':strToU8('<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>'),'book.opf':strToU8('<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>Staged EPUB</dc:title></metadata><manifest><item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="chapter"/></spine></package>'),'chapter.xhtml':strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Chương 1</h1><p>Nội dung tạm.</p></body></html>')}));
 const dialog=await open(page);
 await dialog.getByLabel(/^(Chọn|Đổi) file$/).setInputFiles({name:'staged-book.epub',mimeType:'application/epub+zip',buffer:bytes});
 await dialog.getByRole('button',{name:'Nhập truyện',exact:true}).click();
 await expect(page.locator('.epub-frame')).toBeVisible();
 await page.evaluate(async()=>{
  const db=await new Promise<IDBDatabase>(resolve=>{const r=indexedDB.open('thu-phong-v1');r.onsuccess=()=>resolve(r.result);});
  await new Promise<void>((resolve,reject)=>{
   const tx=db.transaction('books','readwrite'),store=tx.objectStore('books');
   const getAll=store.getAll();
   getAll.onsuccess=()=>{for(const b of getAll.result)store.put({...b,status:'staging'});};
   tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);
  });
  db.close();
 });
 await page.goto('/settings/about');
 await expect(page.getByRole('heading',{name:'Bản nhập chưa hoàn tất (1)'})).toBeVisible();
 await expect(page.getByText('staged-book')).toBeVisible();
 const retry=await open(page);
 await retry.getByLabel(/^(Chọn|Đổi) file$/).setInputFiles({name:'staged-book.epub',mimeType:'application/epub+zip',buffer:bytes});
 await retry.getByRole('button',{name:'Nhập truyện',exact:true}).click();
 await expect(retry.getByRole('alert')).toContainText('Bản nhập chưa hoàn tất');
 await retry.getByRole('button',{name:'Xóa bản tạm này',exact:true}).click();
 await expect(retry.getByRole('alert')).toHaveCount(0);
 await retry.getByRole('button',{name:'Nhập truyện',exact:true}).click();
 await expect(page.locator('.epub-frame')).toBeVisible();
});
