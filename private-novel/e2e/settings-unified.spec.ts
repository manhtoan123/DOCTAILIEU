import {test,expect,type Page} from '@playwright/test';
const rules='Xưng hô: huynh — muội; giữ ngữ khí cổ phong.';
async function seed(page:Page){
 await page.route('**/api/**',r=>r.fulfill({status:503}));await page.goto('/');return page.evaluate(async()=>{
  const {db}=await import('/src/core/db.ts'),{getPromptStock,savePromptProfile,selectPromptProfile}=await import('/src/features/ai/prompt/prompt-stock.ts'),{AI_DEFAULTS}=await import('/src/features/ai/services/ai-reading.ts');await db.settings.clear();await getPromptStock();
  const a=await savePromptProfile({title:'Mẫu trong sáng',settings:{...AI_DEFAULTS,systemPrompt:'SYSTEM A'}}),b=await savePromptProfile({title:'Mẫu tự nhiên',settings:{...AI_DEFAULTS,systemPrompt:'SYSTEM B'}});
  await db.books.bulkPut(['a','b'].map(id=>({id:'ux-'+id,title:'Truyện '+id,author:'Tác giả',status:'ready',createdAt:1,updatedAt:1,charCount:50,chapterCount:1})));await db.chapters.bulkPut(['a','b'].map(id=>({id:'ux-c-'+id,bookId:'ux-'+id,title:'Chương 1',order:0,text:'Một câu thử. Một câu nữa. Câu tiếp theo.',revision:1,sourceId:''})));await selectPromptProfile('ux-a',a.id);return {a:a.id,b:b.id};
 });
}
test('one settings group edits all template fields and applies defaults only on request',async({page})=>{
 const ids=await seed(page);const before=await page.evaluate(async()=>{const{db}=await import('/src/core/db.ts');return (await db.settings.get('ai-book-settings:ux-a'))?.value;});
 await page.goto('/settings/prompts');await expect(page.getByRole('region',{name:'Dịch AI & Prompt',exact:true})).toBeVisible({timeout:15000});
 if(await page.evaluate(()=>document.documentElement.dataset.surface==='app')){
  await page.getByRole('button',{name:'← Cài đặt',exact:true}).click();
  const nav=page.getByRole('navigation',{name:'Nhóm cài đặt',exact:true});
  await expect(nav.getByRole('button',{name:'Dịch AI & Prompt',exact:true})).toHaveCount(1);
  await nav.getByRole('button',{name:'Dịch AI & Prompt',exact:true}).click();
  await expect(page.getByRole('region',{name:'Dịch AI & Prompt',exact:true})).toBeVisible({timeout:15000});
 }else{
  const nav=page.getByRole('navigation',{name:'Nhóm cài đặt',exact:true});
  await expect(nav.getByRole('button',{name:'Dịch AI & Prompt',exact:true})).toHaveCount(1);
  await expect(nav.getByRole('button',{name:'Dịch AI & Prompt',exact:true})).toHaveAttribute('aria-current','page');
 }
 await page.getByRole('button',{name:'Chọn prompt Mẫu tự nhiên',exact:true}).click();await page.getByRole('button',{name:'Cách dịch',exact:true}).click();await page.getByLabel('Quy tắc xưng hô',{exact:true}).fill(rules);await page.getByRole('button',{name:'Lưu prompt',exact:true}).click();await expect(page.locator('.prompt-editor').getByRole('status').filter({hasText:'Đã lưu cài đặt'})).toBeVisible();
 const saved=await page.evaluate(async id=>{const{getPromptStock}=await import('/src/features/ai/prompt/prompt-stock.ts');return (await getPromptStock()).profiles.find(p=>p.id===id);},ids.b);expect(saved?.settings.addressingRules).toBe(rules);
 await page.getByRole('button',{name:'Nhân bản',exact:true}).click();await expect(page.getByLabel('Tên prompt',{exact:true})).toHaveValue('Mẫu tự nhiên (bản sao)');await page.getByRole('button',{name:'Dùng mặc định',exact:true}).click();
 expect(await page.evaluate(async()=>{const{db}=await import('/src/core/db.ts');return (await db.settings.get('ai-book-settings:ux-a'))?.value;})).toEqual(before);
 await page.reload();
 if(await page.evaluate(()=>window.innerWidth<1024))await page.getByRole('button',{name:'Chọn prompt Mẫu tự nhiên (bản sao)',exact:true}).click();
 await page.getByRole('button',{name:'Cách dịch',exact:true}).click();await expect(page.getByLabel('Quy tắc xưng hô',{exact:true})).toHaveValue(rules);await expect(page.getByRole('button',{name:'Thử prompt',exact:true})).toHaveCount(0);
});
test('drafts survive settings navigation, reload and remote edits without overwriting the other device',async({page})=>{
 const ids=await seed(page);await page.goto('/settings/ai');await page.getByRole('button',{name:'Chọn prompt Mẫu tự nhiên',exact:true}).click();await page.getByLabel('Tên prompt',{exact:true}).fill('Bản đang soạn');if(await page.evaluate(()=>window.innerWidth<1024))await page.getByRole('button',{name:'← Về danh sách prompt',exact:true}).click();await page.getByRole('button',{name:'Chọn prompt Mẫu trong sáng',exact:true}).click();await expect(page.getByRole('dialog',{name:'Thay đổi chưa lưu'})).toBeVisible();await page.getByRole('button',{name:'Tiếp tục sửa',exact:true}).click();
 await page.goto('/settings/ai/ux-a');await page.goto('/settings/ai');await expect(page.getByLabel('Tên prompt',{exact:true})).toHaveValue('Bản đang soạn');await page.reload();await expect(page.getByLabel('Tên prompt',{exact:true})).toHaveValue('Bản đang soạn');
 await page.evaluate(async id=>{const p=await import('/src/features/ai/prompt/prompt-stock.ts');const old=(await p.getPromptStock()).profiles.find(p=>p.id===id)!;await p.savePromptProfile({...old,title:'Bản máy khác'});},ids.b);
 await page.getByRole('button',{name:'Lưu prompt',exact:true}).click();await expect(page.getByRole('alert').filter({hasText:'đã thay đổi'})).toBeVisible();await expect(page.getByLabel('Tên prompt',{exact:true})).toHaveValue('Bản đang soạn');
});
test('reader opens its chosen profile and a saved inactive custom second template survives reopening',async({page})=>{
 await seed(page);await page.goto('/read/ux-a/ux-c-a');await page.getByRole('button',{name:'Tùy chỉnh prompt và model',exact:true}).click();await page.getByRole('button',{name:'Cài đặt dịch AI',exact:true}).click();await expect(page).toHaveURL(/\/settings\/ai\/ux-a$/);await expect(page.getByLabel('Tên prompt',{exact:true})).toHaveValue('Mẫu trong sáng');
 await page.goto('/settings/ai/ux-b');if(await page.evaluate(()=>window.innerWidth<1024))await page.locator('.prompt-card[aria-pressed="true"]').click();await page.getByRole('button',{name:'Cách dịch',exact:true}).click();await page.getByLabel('Quy tắc xưng hô',{exact:true}).fill(rules);await page.getByRole('button',{name:'Lưu prompt',exact:true}).click();await expect(page.locator('.prompt-editor').getByRole('status').filter({hasText:'Đã lưu cài đặt'})).toBeVisible();await page.reload();if(await page.evaluate(()=>window.innerWidth<1024))await page.locator('.prompt-card[aria-pressed="true"]').click();await page.getByRole('button',{name:'Cách dịch',exact:true}).click();await expect(page.getByLabel('Quy tắc xưng hô',{exact:true})).toHaveValue(rules);
 expect(await page.evaluate(async()=>{const{readReaderAiPreferences}=await import('/src/features/ai/types/ai-reader-settings.ts');return !!(await readReaderAiPreferences('ux-b')).settings.hybrid;})).toBe(false);
});
test('book actions use a visible portal, support touch and keyboard, and edit only the selected book',async({page})=>{
 await seed(page);await page.goto('/');const trigger=page.getByRole('button',{name:'Tùy chọn Truyện a',exact:true});await trigger.click();const menu=page.getByRole('dialog',{name:'Tùy chọn Truyện a',exact:true});await expect(menu).toBeVisible();expect(await menu.evaluate(el=>el.parentElement?.parentElement===document.body)).toBe(true);
 const rect=await menu.boundingBox(),viewport=page.viewportSize()!;expect(rect!.x).toBeGreaterThanOrEqual(0);expect(rect!.x+rect!.width).toBeLessThanOrEqual(viewport.width+1);const edit=menu.getByRole('button',{name:'Sửa thông tin',exact:true});const box=await edit.boundingBox();expect(box!.height).toBeGreaterThanOrEqual(48);
 await menu.press('Escape');await expect(menu).toHaveCount(0);await expect(trigger).toBeFocused();await trigger.click();await edit.click();const form=page.getByRole('dialog',{name:'Thông tin truyện',exact:true});await expect(form).toBeVisible();await expect(form.getByLabel('Tên truyện',{exact:true})).toHaveValue('Truyện a');await form.getByLabel('Tên truyện',{exact:true}).fill('Tên đã sửa');await form.getByRole('button',{name:'Lưu',exact:true}).click();await expect(page.getByRole('button',{name:'Tùy chọn Tên đã sửa',exact:true})).toBeVisible();
 expect(await page.evaluate(async()=>{const{db}=await import('/src/core/db.ts');return (await db.books.get('ux-b'))?.title;})).toBe('Truyện b');
});
test('compact editor fits 320px and validation preserves an invalid second draft',async({page})=>{
 await seed(page);await page.setViewportSize({width:320,height:760});await page.goto('/settings/ai');await page.getByRole('button',{name:'Thêm prompt',exact:true}).click();await page.getByLabel('Tên prompt',{exact:true}).fill('Mẫu mới');await page.getByLabel('User Prompt kho',{exact:true}).fill('Bản thiếu biến đang soạn');await expect(page.getByRole('button',{name:'Lưu prompt',exact:true})).toBeDisabled();await expect(page.getByRole('alert')).toContainText('User Prompt cần đúng một {{text}}.');await page.getByRole('button',{name:'Cách dịch',exact:true}).click();await page.getByLabel('Quy tắc xưng hô',{exact:true}).fill('Quy tắc nháp giữ lại');expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);await page.reload();await expect(page.getByLabel('User Prompt kho',{exact:true})).toHaveValue('Bản thiếu biến đang soạn');await page.getByRole('button',{name:'Cách dịch',exact:true}).click();await expect(page.getByLabel('Quy tắc xưng hô',{exact:true})).toHaveValue('Quy tắc nháp giữ lại');
});
