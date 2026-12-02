import type {Page} from '@playwright/test';

const PRESET_LABEL:Record<'light'|'sepia'|'dark',string>={
  light:'Nền nhanh Trắng',
  sepia:'Nền nhanh Giấy',
  dark:'Nền nhanh Tối dịu',
};

export async function openSpeechPanel(page:Page){
  const surface=await page.locator('html').getAttribute('data-surface');
  if(surface==='app'){
    const mini=page.getByRole('button',{name:'Mở bảng Nghe sách',exact:true});
    if(await mini.isVisible().catch(()=>false)){
      await mini.click();
      return;
    }
    const more=page.locator('details.reader-more summary');
    if(!(await page.locator('details.reader-more').evaluate(el=>(el as HTMLDetailsElement).open).catch(()=>false))){
      await more.click();
    }
    await page.getByRole('button',{name:'Cài đặt nghe sách',exact:true}).click();
    return;
  }
  const tab=page.getByRole('tab',{name:'Nghe TTS',exact:true});
  if(!(await tab.isVisible().catch(()=>false))){
    await page.getByRole('button',{name:'Cài đặt đọc truyện',exact:true}).click();
  }
  await tab.click();
}

export async function openNamePanel(page:Page){
  const surface=await page.locator('html').getAttribute('data-surface');
  if(surface==='app'){
    await page.getByRole('button',{name:'Name riêng của truyện',exact:true}).click();
    return;
  }
  const tab=page.getByRole('tab',{name:'Name',exact:true});
  if(!(await tab.isVisible().catch(()=>false))){
    await page.getByRole('button',{name:'Cài đặt đọc truyện',exact:true}).click();
  }
  await tab.click();
}

export async function selectReaderTheme(page:Page,theme:'light'|'sepia'|'dark'){
  await page.getByRole('button',{name:PRESET_LABEL[theme],exact:true}).click();
}
