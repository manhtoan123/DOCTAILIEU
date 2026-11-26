// Real browser layout, with a local fixture and mocked translation/storage APIs.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { getContentScriptPaths } = require('./helpers.cjs');

const fixture = `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<style>
body { margin:20px; font:16px/20px sans-serif }
.media { position:relative; width:320px; height:180px; overflow:hidden; margin:12px 0 }
img,video,canvas { display:block; width:320px; height:180px; background:#86c8ef }
.shade { position:absolute; bottom:0; width:320px; height:24px; background:rgba(0,0,0,.7); color:white }
.shade span,.shade ul { display:block; height:20px; width:70px; margin:0; padding:0 }
.shade li,.hidden div { height:20px }
.background { background-image:linear-gradient(#86c8ef,#d4f0fc) }
.background div { width:80px; height:20px }
.hidden { visibility:hidden; height:20px; width:80px }
#ordinary { width:80px; height:20px }
#untouched { position:fixed; top:0; right:0; font-family:monospace }
.rank-card { display:flex; gap:12px; max-width:520px; border:1px solid #ccc; padding:8px; margin-top:16px }
.rank-thumb { width:64px; height:84px; flex:0 0 64px; background:#94a3b8 }
.rank-body { flex:1; min-width:0 }
.rank-body ul { list-style:none; margin:0; padding:0 }
.rank-title { display:block; font-weight:bold }
.pixiv-row { display:flex; gap:12px; width:100%; border:1px solid #444; padding:8px; margin-top:12px; box-sizing:border-box }
.pixiv-body { flex:1 }
.pixiv-nowrap { white-space:nowrap; display:block }
</style></head><body>
<div class="media"><img alt="图片" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='320' height='180'%3E%3Crect width='320' height='180' fill='skyblue'/%3E%3C/svg%3E"><div class="shade"><span>中文内容中文内容</span><ul><li>中文内容中文内容</li></ul></div></div>
<div class="media"><video controls></video><div class="shade"><span>中文内容中文内容</span></div></div>
<div class="media"><canvas></canvas><div class="shade"><span>中文内容中文内容</span></div></div>
<div class="media background"><div>中文内容中文内容</div></div>
<div class="hidden"><div>中文内容中文内容</div></div>
<div id="ordinary">中文内容中文内容</div><span id="untouched">Site icon font</span>
<div class="rank-card"><div class="rank-thumb"></div><div class="rank-body"><ul><li><a class="rank-title" href="#1">中文内容中文内容中文内容中文内容中文内容中文内容中文内容中文内容</a></li></ul></div></div>
<div id="late-feed"></div>
</body></html>`;

(async () => {
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    try {
        // Exercise generic protection, automatic domain guards, and an explicit override.
        for (const [host, mode] of [['example.test', 'auto'], ['x.com', 'auto'], ['mobile.twitter.com', 'auto'], ['www.pixiv.net', 'auto'], ['x.com', 'on']]) {
            const page = await browser.newPage();
            const errors = [];
            page.on('pageerror', error => errors.push(error.message));
            await page.route('https://**/*', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: fixture }));
            await page.goto(`https://${host}`);
            await page.evaluate(({ host, mode }) => {
                window.chrome = {
                    storage: {
                        local: { get: (keys, cb) => cb({ namedata: '' }) },
                        sync: { get: (keys, cb) => cb({ enable: false, enablescript: false, strictarial: true,
                            bilingualMode: 'off', overflowDomainOverrides: { [host]: mode } }) },
                        onChanged: { addListener() {} }
                    },
                    runtime: { onMessage: { addListener() {} }, sendMessage: (request, cb) => cb({
                        text: new URLSearchParams(request.body).get('content').replace(/中文内容/g, 'Nội dung bản dịch dài hơn').replace(/图片/g, 'Hình ảnh')
                    }) }
                };
            }, { host, mode });
            const snapshot = () => page.evaluate(() => Array.from(document.querySelectorAll('.media,.media *, .hidden,.hidden *,#untouched'), el => {
                const style = getComputedStyle(el), box = el.getBoundingClientRect();
                return { tag: el.tagName, inlineStyle: el.getAttribute('style'), x: box.x, y: box.y,
                    width: box.width, height: box.height, opacity: style.opacity, filter: style.filter,
                    background: style.background, overflow: style.overflow,
                    font: el.id === 'untouched' ? style.fontFamily : null };
            }));
            const before = await snapshot();
            for (const scriptPath of getContentScriptPaths()) {
                await page.addScriptTag({ path: scriptPath });
            }
            await page.evaluate(() => triggerManualTranslation());
            assert.match(await page.locator('#ordinary').textContent(), /Nội dung bản dịch/);
            assert.equal(await page.locator('img').getAttribute('alt'), 'Hình ảnh');
            assert.deepEqual(await snapshot(), before, `${host}/${mode}: media, overlays and unrelated fonts must stay unchanged`);
            const noHorizOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
            assert.equal(noHorizOverflow, true, `${host}/${mode}: flex ranking card must never cause horizontal page overflow`);
            if (host === 'example.test' || host === 'www.pixiv.net' || mode === 'on') {
                assert.notEqual(await page.locator('#ordinary').getAttribute('style'), null, 'plain text still gets overflow correction');
            } else {
                assert.equal(await page.locator('#ordinary').getAttribute('style'), null, 'automatic domain protection disables layout rewriting');
            }
            await page.evaluate(() => triggerManualTranslation());
            assert.deepEqual(await snapshot(), before, `${host}/${mode}: repeated translation must preserve media`);
            await page.evaluate(() => undoTranslation());
            assert.equal(await page.locator('#ordinary').textContent(), '中文内容中文内容');
            assert.equal(await page.locator('#ordinary').evaluate(el => el.style.cssText), '', 'undo restores ordinary text layout styles');
            assert.equal(await page.locator('[data-stv-calculated]').count(), 0, 'undo removes overflow markers');
            assert.equal(await page.locator('#stv-global-styles').count(), 0);
            assert.deepEqual(await snapshot(), before, `${host}/${mode}: undo must preserve media`);
            assert.deepEqual(errors, []);
            await page.close();
        }

        // Dedicated real-browser test for late-loaded Pixiv-style flex blowout (no min-width:0 + nowrap long title)
        {
            const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
            const errors = [];
            page.on('pageerror', error => errors.push(error.message));
            await page.route('https://**/*', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: fixture.replace('lang="zh"', 'lang="en"') }));
            await page.goto('https://www.pixiv.net/novel/ranking.php');
            await page.evaluate(() => {
                window.chrome = {
                    storage: {
                        local: { get: (keys, cb) => cb({ namedata: '' }) },
                        sync: { get: (keys, cb) => cb({ enable: false, enablescript: true, delaymutation: 20, overflowMode: 'safe', bilingualMode: 'off' }) },
                        onChanged: { addListener() {} }
                    },
                    runtime: { onMessage: { addListener() {} }, sendMessage: (request, cb) => {
                        if (request.type === 'stvTranslate') {
                            cb({ text: new URLSearchParams(request.body).get('content').replace(/中文内容/g, 'Nội dung bản dịch siêu dài để kiểm tra tràn ngang ') });
                        } else { cb?.({ ok: true }); }
                    } }
                };
            });
            for (const scriptPath of getContentScriptPaths()) {
                await page.addScriptTag({ path: scriptPath });
            }
            // User manually triggers translation (Alt+Z) on English-UI Pixiv
            await page.evaluate(() => triggerManualTranslation());
            // Late-loaded item arrives AFTER initial translation (infinite scroll / lazy load)
            await page.evaluate(() => {
                const feed = document.getElementById('late-feed');
                const row = document.createElement('div');
                row.className = 'pixiv-row';
                row.innerHTML = `<div class="rank-thumb"></div><div class="pixiv-body"><a id="late-title" class="pixiv-nowrap" href="#85">${'中文内容'.repeat(30)}</a></div>`;
                feed.appendChild(row);
            });
            await page.waitForFunction(() => document.getElementById('late-title')?.textContent.includes('Nội dung bản dịch'), null, { timeout: 3000 });
            await page.waitForFunction(() => document.documentElement.scrollWidth <= window.innerWidth, null, { timeout: 3000 });
            const scrollCheck = await page.evaluate(() => ({
                scrollWidth: document.documentElement.scrollWidth,
                innerWidth: window.innerWidth
            }));
            assert.ok(scrollCheck.scrollWidth <= scrollCheck.innerWidth, `late-loaded flex item must not cause horizontal scrollbar (${scrollCheck.scrollWidth} > ${scrollCheck.innerWidth})`);
            await page.evaluate(() => undoTranslation());
            assert.equal(await page.locator('#late-title').evaluate(el => el.style.cssText), '', 'undo clears late-loaded overflow styles');
            assert.deepEqual(errors, []);
            await page.close();
        }
        console.log('Media smoke passed: images, video, canvas, backgrounds, overlays, hidden ancestors, fonts, late-loaded flex overflow, repeated translation and undo.');
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
