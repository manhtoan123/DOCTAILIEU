import {test,expect} from '@playwright/test';
test('RAW default avoids dictionary download; title opens book details; headphones speak AI with book-only names',async({page})=>{
 let dictionaries=0,tts:string[]=[],requests:any[]=[];
 await page.route('**/api/dictionaries/**',route=>{dictionaries++;return route.abort();});
 await page.route('**/api/ai/translate',route=>{requests.push(route.request().postDataJSON());return route.fulfill({json:{result:'Bản AI đang đọc. Câu tiếp theo.',model:'gemini-3.5-flash',finishReason:'STOP',inputTokens:1,outputTokens:1}});});
 await page.addInitScript(()=>{(window as any).Audio=class{playbackRate=1;removeAttribute(){}load(){}play(){return Promise.resolve();}pause(){}};});
 await page.route('https://ottsy.weilbyte.dev/api/generation',route=>{tts.push(route.request().postDataJSON().text);return route.fulfill({json:{success:true,data:'//PkxAAAAAAA',error:null}});});
 await page.goto('/');await page.getByRole('button',{name:'Đọc truyện mẫu →'}).click();await expect(page.locator('.prose')).toContainText('Buổi sáng');expect(dictionaries).toBe(0);await expect(page.locator('.word-token')).toHaveCount(0);
 await page.getByRole('link',{name:'Mở thông tin và mục lục truyện'}).click();await expect(page.getByRole('region',{name:'Thông tin truyện',exact:true})).toBeVisible();await page.getByRole('link',{name:'Đọc tiếp',exact:true}).click();await page.getByRole('navigation',{name:'Điều hướng chương đầu trang'}).getByRole('button',{name:'☷ Mục lục',exact:true}).click();await expect(page.getByRole('dialog',{name:'Mục lục'})).toBeVisible();await page.getByRole('button',{name:'Đóng',exact:true}).click();
 await page.evaluate(async()=>{const {saveConvertNames}=await import('/src/features/names-convert/services/convert-names.ts');await saveConvertNames('全局=GLOBAL_SENTINEL');});
 await page.getByRole('button',{name:'Nghe truyện nhanh',exact:true}).click();await expect(page.locator('.prose')).toContainText('Bản AI đang đọc');await expect.poll(()=>tts.length).toBeGreaterThan(0);expect(tts.join('')).toContain('Bản AI');expect(requests[0].names).not.toHaveProperty('全局');expect(dictionaries).toBe(0);await expect(page.locator('.spoken-text')).toContainText('Bản AI');
});
test('Tập Name is editable and loadable from Reader and empty album deletes directly',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:'Đọc truyện mẫu →'}).click();
 await page.getByRole('button',{name:'Cài đặt đọc truyện',exact:true}).click();await page.getByRole('button',{name:'✎ Name',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Name riêng của truyện',exact:true});
 await expect(dialog.getByRole('button',{name:'Names chung',exact:true})).toHaveCount(0);
 await dialog.getByRole('button',{name:'Tập Name',exact:true}).click();
 await dialog.getByLabel('Tạo tập mới',{exact:true}).fill('Tập Reader');
 await dialog.getByRole('button',{name:'Tạo tập',exact:true}).click();
 await dialog.getByLabel('Nội dung Tập Name',{exact:true}).fill('$中=Trung');
 await dialog.getByRole('button',{name:'Lưu',exact:true}).click();
 await expect(dialog.getByRole('status').filter({hasText:'Đã lưu Tập Name (1 dòng).'})).toBeVisible();
 await dialog.getByRole('button',{name:'Nạp vào Name riêng',exact:true}).click();
 await expect(dialog.getByLabel('Nội dung Name List',{exact:true})).toHaveValue(/\$中=Trung/);
 await page.goto('/');await page.evaluate(async()=>{const {createAlbum}=await import('/src/features/library/services/album-registry.ts');await createAlbum('Empty synthetic');});await expect(page.getByRole('button',{name:'Xóa Album Empty synthetic và truyện'})).toBeVisible();await page.getByRole('button',{name:'Xóa Album Empty synthetic và truyện'}).click();await expect(page.getByRole('button',{name:'Xóa Album Empty synthetic và truyện'})).toHaveCount(0);
});
