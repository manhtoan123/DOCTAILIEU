import {test,expect,type Page} from '@playwright/test';

async function openSample(page:Page){
  await page.route('**/api/**',r=>r.fulfill({status:503,json:{error:'isolated'}}));
  await page.route('**/api/cloud/**',r=>r.fulfill({json:r.request().url().includes('dictionaries')?{version:1,dictionaries:[]}:r.request().url().includes('deletions')?{ids:[],cursor:null}:{books:[],cursor:null}}));
  await page.goto('/');
  await page.getByRole('button',{name:'Đọc truyện mẫu →'}).click();
  await expect(page.locator('.prose')).toContainText('Một chỗ ngồi bên cửa sổ',{timeout:15000});
}

test('Mục 1, 2 & 5 UI flows: 2 new reading themes, dual-voice/pronunciation controls, auto-scroll and TOC locate',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await openSample(page);

  // Mục 1: open Display panel and test Giấy giản dị + Vàng cổ điển + exact pair matching
  await page.getByRole('button',{name:'Cài đặt đọc truyện'}).click();
  const displayDialog=page.getByRole('dialog',{name:'Cài đặt hiển thị',exact:true});
  await expect(displayDialog).toBeVisible();

  const simpleBtn=page.getByRole('button',{name:'Nền nhanh Giấy giản dị',exact:true});
  const goldBtn=page.getByRole('button',{name:'Nền nhanh Vàng cổ điển',exact:true});
  const warmDarkBtn=page.getByRole('button',{name:'Nền nhanh Nâu tối',exact:true});
  await expect(simpleBtn).toBeVisible();
  await expect(goldBtn).toBeVisible();
  await expect(warmDarkBtn).toBeVisible();

  await simpleBtn.click();
  await expect(simpleBtn).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.reader')).toHaveAttribute('data-canvas-preset','simple-paper');
  await expect(page.locator('.reader')).not.toHaveAttribute('data-paper-grain','true');

  await goldBtn.click();
  await expect(goldBtn).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.reader')).toHaveAttribute('data-canvas-preset','classic-gold');
  await expect(page.locator('.reader')).not.toHaveAttribute('data-paper-grain','true');

  await warmDarkBtn.click();
  await expect(warmDarkBtn).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.reader')).toHaveAttribute('data-canvas-preset','warm-dark');
  await expect(page.locator('.reader')).not.toHaveAttribute('data-paper-grain','true');
  expect(await page.locator('.reader').evaluate(el=>getComputedStyle(el).backgroundColor)).toBe('rgb(45, 34, 17)');

  // Verify no horizontal overflow at 390px and 320px
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await page.setViewportSize({width:320,height:568});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

  // Mục 5: auto-scroll toggle & speed control in Display panel
  const autoScrollCheck=displayDialog.getByLabel('Tự cuộn trang');
  await expect(autoScrollCheck).not.toBeChecked();
  await autoScrollCheck.check();
  await expect(displayDialog.getByLabel('Tốc độ tự cuộn')).toBeVisible();
  await autoScrollCheck.uncheck();

  await page.keyboard.press('Escape');
  await expect(displayDialog).toBeHidden();

  // Mục 2: Speech panel pronunciation dictionary (dual-voice removed)
  await page.setViewportSize({width:1280,height:800});
  await page.getByRole('button',{name:'Cài đặt đọc truyện'}).click();
  const speechTab=page.getByRole('tab',{name:'Nghe TTS'});
  if(await speechTab.count()){
    await speechTab.click();
  }else{
    await page.keyboard.press('Escape');
    await page.locator('.reader-more summary').click();
    await page.getByRole('button',{name:'Cài đặt nghe sách'}).click();
  }
  await expect(page.getByLabel('Giọng đôi (tách lời thoại)')).toHaveCount(0);
  await expect(page.getByLabel('Giọng thoại')).toHaveCount(0);

  await page.locator('.tts-pronunciation-details summary').click();
  await page.getByLabel('Từ gốc cần đổi phát âm').fill('HP');
  await page.getByLabel('Cách đọc TTS').fill('máu');
  await page.locator('.tts-pronunciation-form-actions button.primary').click();
  await expect(page.locator('.tts-pronunciation-list')).toContainText('HP');
  await expect(page.locator('.tts-pronunciation-list')).toContainText('máu');
  await page.keyboard.press('Escape');

  // Mục 5: TOC locate button
  await page.getByRole('button',{name:'Mở mục lục nhanh'}).click();
  await expect(page.getByRole('button',{name:'Đến chương đang đọc'})).toBeVisible();
  await page.getByRole('button',{name:'Đến chương đang đọc'}).click();
  await expect(page.locator('.toc [aria-current="page"]')).toBeVisible();
});
