// Run against an installed Edge: node tests/browser-smoke.cjs
// Uses a local fixture and mocked extension/network APIs, not a live translation service.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { getContentScriptPaths } = require('./helpers.cjs');
(async () => {
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.route('**/*', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>STV bilingual test</title><style>body{font:20px/2 Georgia;max-width:720px;margin:60px auto;padding:0 20px;color:#172033;background:#f8fafc}h1{font:700 28px Arial}p{background:white;padding:24px;border:1px solid #ddd;border-radius:8px}</style></head><body><h1>Đọc truyện · Đối chiếu tên</h1><p id="story">张三来到这里</p></body></html>` }));
        await page.goto('https://stv.test');
        await page.evaluate(() => {
            const local = { namedata: '$张三=Trương Tam' };
            window.chrome = {
                storage: {
                    local: { get: (keys, cb) => cb(local), set: (value, cb) => { Object.assign(local, value); cb(); } },
                    sync: { get: (keys, cb) => cb({ enable: 'false', heightauto: 'false', scaleauto: 'false', enablescript: 'false', bilingualMode: 'both' }) },
                    onChanged: { addListener() {} }
                },
                runtime: { onMessage: { addListener() {} }, sendMessage: (request, cb) => {
                    if (!window.STVNameStore.handleMessage(request, cb)) cb({ text: new URLSearchParams(request.body).get('content').replace('来到这里', ' đến đây') });
                } }
            };
        });
        await page.addScriptTag({ path: 'src/inject/nameStore.js' });
        for (const scriptPath of getContentScriptPaths()) {
            await page.addScriptTag({ path: scriptPath });
        }
        await page.evaluate(() => triggerManualTranslation());
        await page.locator('#story').hover({ position: { x: 35, y: 40 } });
        await page.getByRole('heading', { name: 'Đối chiếu song ngữ' }).waitFor({ timeout: 5000 });
        await page.getByRole('button', { name: 'Sửa tên trong đoạn', exact: true }).click();
        await page.getByLabel('Tên đã lưu trong đoạn').selectOption('0');
        await page.getByLabel('Tên Việt', { exact: true }).fill('Trương Tiểu Tam');
        // Verify selecting original text within the shadow panel fills the editor.
        await page.evaluate(() => {
            const shadow = document.querySelector('#stv-bilingual-panel').shadowRoot;
            const text = shadow.querySelector('#original').firstChild;
            const range = document.createRange(); range.setStart(text, 0); range.setEnd(text, 2);
            const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
            shadow.querySelector('#original').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
        });
        assert.equal(await page.getByLabel('Tên Hán', { exact: true }).inputValue(), '张三');
        await page.getByRole('button', { name: 'Lưu tên và dịch lại' }).click();
        await page.waitForFunction(() => document.querySelector('#story').firstChild.textContent === 'Trương Tiểu Tam đến đây');
        assert.equal(await page.locator('#stv-bilingual-panel #translated').textContent(), 'Trương Tiểu Tam đến đây');
        fs.mkdirSync('test-results', { recursive: true });
        await page.screenshot({ path: 'test-results/bilingual-desktop.png' });
        await page.setViewportSize({ width: 390, height: 740 });
        await page.getByRole('button', { name: 'Đóng', exact: true }).click();
        await page.locator('[data-stv-bilingual] button').click();
        const card = await page.locator('#stv-bilingual-panel .card').boundingBox();
        assert.ok(card.x >= 0 && card.x + card.width <= 390);
        await page.screenshot({ path: 'test-results/bilingual-mobile.png' });
        await page.evaluate(() => undoTranslation());
        assert.equal(await page.locator('#story').textContent(), '张三来到这里');
        assert.equal(await page.locator('[data-stv-bilingual]').count(), 0);
        assert.deepEqual(errors, []);
        console.log('Browser smoke passed: hover, inline edit, text selection, save, refresh, mobile layout, undo.');
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
