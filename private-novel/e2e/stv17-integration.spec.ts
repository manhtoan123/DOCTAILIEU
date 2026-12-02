import {expect,test,type Page} from '@playwright/test';

const RELEASE_SHA='a'.repeat(64);

async function installApiMocks(page:Page){
  await page.route('**/api/**',async route=>{
    const url=new URL(route.request().url());
    if(url.pathname==='/api/stv17/release'){
      await route.fulfill({
        status:200,
        json:{
          version:1,
          updatedAt:'2026-11-26T12:00:00Z',
          release:{
            version:'1.8.0',
            buildId:'1.8.0-e2e',
            bytes:4096,
            sha256:RELEASE_SHA,
            downloadPath:`/api/stv17/release/${RELEASE_SHA}`,
            notes:'Bản tích hợp STV17 & Thư Phòng',
          },
        },
      });
      return;
    }
    if(url.pathname==='/api/web-fetch'){
      await route.fulfill({
        status:200,
        json:{
          ok:true,
          title:'Pixiv URL Demo',
          text:'【Pixiv URL Demo】\n\n张三来到新世界。',
          finalUrl:'https://www.pixiv.net/novel/show.php?id=9911',
          site:'pixiv',
        },
      });
      return;
    }
    if(url.pathname==='/api/web-source'){
      const body=route.request().postDataJSON() as {action?:string;url?:string}|null;
      if(body?.action==='toc'){
        await route.fulfill({
          status:200,
          json:{
            ok:true,
            action:'toc',
            title:'Truyện Nguồn Web',
            finalUrl:'https://ixdzs8.com/read/603821/',
            chapters:[
              {title:'Chương 1: Khởi đầu',url:'https://ixdzs8.com/read/603821/p1.html',order:0},
              {title:'Chương 2: Tiếp nối',url:'https://ixdzs8.com/read/603821/p2.html',order:1},
              {title:'Chương 3: Nguồn mới',url:'https://ixdzs8.com/read/603821/p3.html',order:2},
            ],
          },
        });
        return;
      }
      if(body?.action==='chapter'){
        await route.fulfill({
          status:200,
          json:{
            ok:true,
            action:'chapter',
            title:'Chương 3: Nguồn mới',
            text:'Nội dung chương 3 tự động tải về từ nguồn web.',
            finalUrl:body.url,
          },
        });
        return;
      }
    }
    await route.fulfill({status:503,json:{error:'isolated synthetic stv17 fixture'}});
  });
}

test('dich-tam defaults to STV17 pack, fetches web URL, handles STV17 Pixiv handoff, saves to STV17 pack, and stays clean on reload across themes',async({page})=>{
  await installApiMocks(page);
  await page.goto('/');
  await page.evaluate(async()=>{
    localStorage.setItem('convert-backend','local');
    const path='/src/core/db.ts';
    const {db}=await import(/* @vite-ignore */path);
    await db.dictionaries.put({
      kind:'vp',
      name:'E2E VP',
      blob:new Blob(['来到=đến\n新世界=tân thế giới\ngặp=gặp\ntại=tại\n书房=thư phòng']),
      sha256:'e2e-vp',
      updatedAt:1,
    });
  });

  await page.goto('/dich-tam');
  await page.evaluate(()=>{
    (window as unknown as {capturedBridge:unknown[]}).capturedBridge=[];
    window.addEventListener('message',event=>{
      if(event.data?.source==='thu-phong-web'){
        (window as unknown as {capturedBridge:unknown[]}).capturedBridge.push(event.data);
      }
    });
  });

  const packSelect=page.getByLabel('Tập Name',{exact:true});
  await expect(packSelect).toHaveValue('stv17');
  await expect(page.locator('.temporary-stv17-pill')).toContainText('Tải / Cập nhật STV17');

  // 1. Fetch text from URL via /api/web-fetch and auto-convert immediately.
  const urlInput=page.getByLabel('Link văn bản cần tải',{exact:true});
  await urlInput.fill('https://www.pixiv.net/novel/show.php?id=9911');
  await page.getByRole('button',{name:'Lấy text & Dịch',exact:true}).click();
  await expect(page.getByLabel('Văn bản gốc',{exact:true})).toHaveValue(/张三来到新世界/);
  await expect(page.locator('.temporary-preview')).toContainText(/Đến tân thế giới/i);

  // 2. Simulate STV17 extension hello + incoming Pixiv handoff -> auto-translates immediately.
  await page.evaluate(()=>{
    window.postMessage({source:'stv17-extension',type:'stv17-hello',version:'1.8.0'},window.location.origin);
    window.postMessage({
      source:'stv17-extension',
      type:'stv17-import-text',
      id:'pixiv-e2e-1',
      title:'Pixiv Handoff',
      text:'【Pixiv Handoff】\n\n李四 gặp 张三 tại 书房.',
      sourceUrl:'https://www.pixiv.net/novel/show.php?id=8822',
      autoTranslate:true,
    },window.location.origin);
  });
  await expect(page.locator('.temporary-stv17-pill')).toContainText('STV17 v1.8.0 · Đã nối');
  await expect(page.getByLabel('Văn bản gốc',{exact:true})).toHaveValue(/李四/);
  await expect(page.locator('.temporary-preview')).toContainText(/thư phòng/i);

  // 3. Switch back to Nguồn & Name tab on mobile if needed, edit temporary names, and save directly into Tập Name "STV17" -> emits stv17-pack-updated.
  const inputTab=page.getByRole('tab',{name:'Nguồn & Name',exact:true});
  if(await inputTab.isVisible())await inputTab.click();
  const namesBox=page.getByLabel('Danh sách Name tạm',{exact:true});
  await namesBox.fill('$张三=Trương Tam\n$李四=Lý Tứ');
  await page.getByRole('button',{name:/Lưu vào tập STV17/}).click();
  await expect(page.locator('.temporary-preview')).toContainText('Trương Tam');
  await expect(page.locator('.temporary-preview')).toContainText('Lý Tứ');
  await expect.poll(()=>page.evaluate(()=>
    ((window as unknown as {capturedBridge:Array<{type?:string;packId?:string;namedata?:string}>}).capturedBridge||[])
      .find(msg=>msg.type==='stv17-pack-updated'&&msg.packId==='stv17')?.namedata??'',
  )).toContain('$张三=Trương Tam');

  // 4. Reload keeps Danh sách Name tạm empty while Tập Name STV17 persists 2 entries.
  await page.reload();
  await expect(page.getByLabel('Danh sách Name tạm',{exact:true})).toHaveValue('');
  await expect(packSelect).toContainText('STV17 (mặc định · 2 mục)');

  // 5. Verify all 3 themes and mobile/desktop viewport have zero horizontal overflow.
  for(const theme of ['light','sepia','dark'] as const){
    await page.evaluate(async t=>{
      const path='/src/features/reader/services/reader-theme.ts';
      const {setReaderTheme}=await import(/* @vite-ignore */path);
      await setReaderTheme(t);
    },theme);
    await expect(page.locator('html')).toHaveAttribute('data-ui-theme',theme);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  }
});

test('Dịch tạm receives Pixiv artwork and opens the book saved in PIXIV',async({page})=>{
  await installApiMocks(page);
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
  await page.route('**/api/pixiv-image?*',route=>route.fulfill({contentType:'image/png',body:png}));
  await page.goto('/dich-tam');
  await expect(page.getByRole('heading',{name:'Dịch tạm',exact:true})).toBeVisible({timeout:15000});
  const resultTab=page.getByRole('tab',{name:/Đọc kết quả/});
  if(await resultTab.isVisible())await resultTab.click();
  const save=page.getByRole('button',{name:'Lưu vào album "PIXIV"',exact:true});
  await expect(save).toBeDisabled();
  await page.evaluate(()=>{
    window.postMessage({
      source:'stv17-extension',
      type:'stv17-import-text',
      id:'pixiv-artwork',
      title:'Truyện có ảnh Pixiv',
      authorName:'Tác giả thử',
      text:'Trước hình.\n\n[[IMG:illustration]]\n\nSau hình.',
      sourceUrl:'https://www.pixiv.net/novel/show.php?id=8822',
      images:[{id:'illustration',url:'https://i.pximg.net/img-original/img/2026/demo.png',alt:'Minh họa thử',kind:'embedded'}],
      autoTranslate:false,
    },window.location.origin);
  });

  const preview=page.getByRole('region',{name:'Đọc thử'});
  const image=preview.getByRole('img',{name:'Minh họa thử'});
  await expect(image).toBeVisible();
  await expect.poll(()=>image.evaluate((img:HTMLImageElement)=>img.naturalWidth)).toBe(1);
  await save.click();
  await expect(preview.getByRole('status')).toContainText('Album "PIXIV" (EPUB · 1 ảnh)');
  await preview.getByRole('button',{name:'Mở đọc ngay',exact:true}).click();
  await expect(page).toHaveURL(/\/r\/[^/]+\/[^/]+$/);
  const stored=await page.evaluate(async()=>{
    const path='/src/core/db.ts';
    const {db}=await import(/* @vite-ignore */path);
    const routePath='/src/features/reader/services/reader-route.ts';
    const {parseReaderRoute}=await import(/* @vite-ignore */routePath);
    const {bookId}=parseReaderRoute(location.pathname);
    const book=await db.books.get(bookId);
    const chapters=await db.chapters.where('bookId').equals(bookId).toArray();
    return {album:book.album,author:book.author,status:book.status,hasStoredImage:chapters.some((chapter:{epub?:{body:string}})=>chapter.epub?.body.includes('data-epub-src'))};
  });
  expect(stored).toEqual({album:'PIXIV',author:'Tác giả thử',status:'ready',hasStoredImage:true});
  const readerImage=page.frameLocator('iframe[title="Nội dung EPUB giữ bố cục"]').getByRole('img',{name:'Minh họa thử'});
  await expect.poll(()=>readerImage.evaluate((img:HTMLImageElement)=>img.naturalWidth)).toBe(1);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});

test('settings about renders STV17 release panel and saves Ngoại Lệ STV17 cleanly',async({page})=>{
  await installApiMocks(page);
  await page.goto('/settings/about');

  const panel=page.getByRole('region',{name:'Tiện ích trình duyệt STV17',exact:true});
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('Phiên bản STV17 mới nhất: v1.8.0');
  const dlLink=panel.getByRole('link',{name:/Tải STV17 v1\.8\.0 \(\.zip\)/});
  await expect(dlLink).toHaveAttribute('href',new RegExp(`/api/stv17/release/${RELEASE_SHA}$`));

  await page.evaluate(()=>{
    (window as unknown as {excludeEvents:unknown[]}).excludeEvents=[];
    window.addEventListener('message',event=>{
      if(event.data?.source==='thu-phong-web'&&event.data?.type==='stv17-excludes-updated'){
        (window as unknown as {excludeEvents:unknown[]}).excludeEvents.push(event.data);
      }
    });
  });

  await panel.locator('summary',{hasText:'Quản lý đồng bộ Tập Name STV17 & Ngoại Lệ'}).click();
  await panel.getByLabel('Danh sách Ngoại Lệ STV17',{exact:true}).fill('https://www.Pixiv.net/novel\nexample.com');
  await panel.getByRole('button',{name:'Lưu Ngoại Lệ STV17',exact:true}).click();

  await expect(panel.getByLabel('Danh sách Ngoại Lệ STV17',{exact:true})).toHaveValue('pixiv.net\nexample.com');
  await expect.poll(()=>page.evaluate(()=>
    ((window as unknown as {excludeEvents:Array<{domains?:string[]}>}).excludeEvents||[])[0]?.domains??[],
  )).toEqual(['pixiv.net','example.com']);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});

test('story detail EmbedWebSource checks TOC and auto-appends new chapters preserving reading progress',async({page})=>{
  await installApiMocks(page);
  await page.goto('/');
  await page.evaluate(async()=>{
    const path='/src/core/db.ts';
    const {db}=await import(/* @vite-ignore */path);
    await db.transaction('rw',[db.books,db.chapters,db.progress],async()=>{
      await db.books.put({
        id:'web-book',
        title:'Truyện Nguồn Web',
        author:'Tác giả web',
        status:'ready',
        chapterCount:2,
        charCount:40,
        createdAt:1,
        updatedAt:1,
      });
      await db.chapters.bulkPut([
        {id:'wb-1',bookId:'web-book',order:0,title:'Chương 1: Khởi đầu',text:'Nội dung 1',revision:1,sourceId:'s0'},
        {id:'wb-2',bookId:'web-book',order:1,title:'Chương 2: Tiếp nối',text:'Nội dung 2',revision:1,sourceId:'s0'},
      ]);
      await db.progress.put({bookId:'web-book',chapterId:'wb-2',paragraph:0,offset:3,revision:1,updatedAt:5});
    });
  });

  await page.goto('/book/web-book');
  const detail=page.getByRole('region',{name:'Thông tin truyện',exact:true});
  await expect(detail.locator('.story-chapter-list a')).toHaveCount(2);

  const webSource=detail.locator('details.web-source-update');
  await webSource.locator('summary').click();
  await webSource.getByLabel('Link nguồn truyện',{exact:true}).fill('https://ixdzs8.com/read/603821/');
  await webSource.getByRole('button',{name:'Kiểm tra & cập nhật chương mới',exact:true}).click();

  await expect(webSource.getByRole('status')).toContainText('Đã tự động thêm 1 chương mới.');
  await expect(detail.locator('.story-chapter-list a')).toHaveCount(3);
  await expect(detail.getByRole('link',{name:'Chương 3: Nguồn mới',exact:true})).toBeVisible();
  await expect(detail.getByRole('link',{name:'Chương 2: Tiếp nối',exact:true})).toHaveAttribute('aria-current','true');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
