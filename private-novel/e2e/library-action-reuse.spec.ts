import {expect, test} from '@playwright/test';

test('book menu and album selection share editing and deletion review', async ({page}) => {
  const deleted: string[] = [];
  const shelfId = '10000000-0000-4000-8000-000000000001';
  const roomId = '10000000-0000-4000-8000-000000000002';
  await page.route('**/api/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/cloud/books') return route.fulfill({headers: {'X-Library-Access': 'public'}, json: {books: [], cursor: null}});
    if (path === '/api/cloud/deletions') return route.fulfill({json: {ids: [], cursor: null}});
    if (request.method() === 'DELETE' && path.startsWith('/api/cloud/books/')) {
      const id = decodeURIComponent(path.split('/').at(-1)!);
      deleted.push(id);
      return route.fulfill({json: {id, deleted: true}});
    }
    return route.fulfill({status: 503, json: {error: 'isolated fixture'}});
  });
  await page.goto('/');
  await page.evaluate(async ({shelfId, roomId}) => {
    const base = {author: 'Tác giả cũ', status: 'ready' as const, chapterCount: 0, charCount: 0, createdAt: 1, updatedAt: 1};
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('thu-phong-v1');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('books', 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.objectStore('books').add({...base, id: shelfId, title: 'Truyện tủ sách'});
      tx.objectStore('books').add({...base, id: roomId, title: 'Truyện phòng tối', album: 'Album thử'});
    });
    db.close();
  }, {shelfId, roomId});
  await page.reload();
  const editor = page.getByRole('dialog', {name: 'Thông tin truyện', exact: true});
  const review = page.getByRole('dialog', {name: 'Xác nhận xóa', exact: true});
  const openShelfMenu = () => page.getByRole('button', {name: 'Tùy chọn Truyện tủ sách', exact: true}).click();
  await openShelfMenu();
  await page.getByRole('button', {name: 'Sửa thông tin', exact: true}).click();
  await expect(editor.getByLabel('Ảnh bìa')).toBeVisible();
  await editor.getByLabel('Tác giả').fill('Tác giả tủ sách');
  await editor.getByRole('button', {name: 'Lưu', exact: true}).click();
  await expect(editor).toBeHidden();
  await openShelfMenu();
  await page.getByRole('button', {name: 'Xóa truyện', exact: true}).click();
  await expect(review).toContainText('Truyện tủ sách');
  expect(deleted).toEqual([]);
  await review.getByRole('button', {name: 'Xác nhận xóa', exact: true}).click();
  await expect(review).toBeHidden();
  expect(deleted).toEqual([shelfId]);
  await expect(page.locator('.book-card')).toHaveCount(0);

  await page.goto('/phong-toi');
  await page.getByRole('link', {name: 'Album thử', exact: true}).click();
  await page.getByRole('button', {name: 'Quản lý', exact: true}).click();
  const chooseBook = () => page.getByRole('checkbox', {name: 'Chọn truyện Truyện phòng tối', exact: true}).check();
  await chooseBook();
  const actions = page.getByRole('group', {name: 'Thao tác đã chọn'});
  await actions.getByRole('button', {name: 'Sửa thông tin', exact: true}).click();
  await expect(editor.getByLabel('Ảnh bìa')).toBeVisible();
  await editor.getByLabel('Tác giả').fill('Tác giả phòng tối');
  await editor.getByRole('button', {name: 'Lưu', exact: true}).click();
  await expect(editor).toBeHidden();
  await chooseBook();
  await actions.getByRole('button', {name: 'Xóa', exact: true}).click();
  await expect(review).toContainText('Truyện phòng tối');
  await review.getByRole('button', {name: 'Hủy', exact: true}).click();
  expect(deleted).toEqual([shelfId]);
  await expect(page.locator('.book-card')).toContainText('Tác giả phòng tối');
});
