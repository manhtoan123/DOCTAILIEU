const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const { installNameStore, loadContentScriptsInWindow } = require('./helpers.cjs');

const tick = () => new Promise(resolve => setImmediate(resolve));
async function waitFor(check, timeoutMs = 2000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        if (check()) return;
        await new Promise(resolve => setTimeout(resolve, 15));
    }
    assert.ok(check(), 'timed out waiting for condition');
}

function createHarness(t, html = '<p id="story">旧文字</p>', options = {}) {
    const dom = new JSDOM(`<!doctype html><html lang="zh"><head><title>旧文字</title></head><body>${html}</body></html>`, {
        url: options.url || 'https://example.test',
        runScripts: 'outside-only',
        pretendToBeVisual: true
    });
    t.after(() => dom.window.close());
    const w = dom.window;
    const data = { namedata: options.namedata || '' };
    const listeners = [];
    const sentMessages = [];
    let fetchCount = 0;

    const chrome = {
        runtime: {
            onMessage: { addListener: (fn) => listeners.push(fn) },
            sendMessage: (req, cb) => {
                sentMessages.push(req);
                if (store.handleMessage(req, cb)) return;
                if (req.type === 'stvHotkeySync') { cb?.({ ok: true }); return; }
                if (req.type === 'stvTranslate') {
                    fetchCount++;
                    if (options.onTranslate) {
                        options.onTranslate(req, cb, fetchCount);
                        return;
                    }
                    const content = new URLSearchParams(req.body).get('content');
                    cb({ text: content.replace(/旧文字/g, 'Chữ cũ').replace(/新文字/g, 'Chữ mới') });
                }
            }
        },
        storage: {
            local: { get: (keys, cb) => cb({ ...data }), set: (val, cb) => { Object.assign(data, val); cb(); } },
            sync: { get: (keys, cb) => cb({ enable: false, enablescript: false, heightauto: false, scaleauto: false, bilingualMode: 'off', ...options.sync }) },
            onChanged: { addListener() {} }
        }
    };
    const store = installNameStore(chrome);
    w.chrome = chrome;
    loadContentScriptsInWindow(w);

    const dispatchMessage = (msg) => new Promise(resolve => {
        for (const fn of listeners) {
            if (fn(msg, {}, resolve) === true) return;
        }
        resolve(undefined);
    });

    return { w, chrome, sentMessages, dispatchMessage, getFetchCount: () => fetchCount };
}

test('Trie nameMatcher scales to 5,000 names in milliseconds with longest-match-first', () => {
    const ctx = vm.createContext({ globalThis: {} });
    vm.runInContext(fs.readFileSync('src/inject/nameMatcher.js', 'utf8'), ctx);
    const { compileNamedata, replaceWithCompiled } = ctx.globalThis.STVNameMatcher;

    const lines = ['$张三=Trương Tam', '$张三丰=Trương Tam Phong', '$Hero=Anh Hùng', '第(\\d+)章=Chương $1'];
    for (let i = 0; i < 5000; i++) {
        lines.push(`$角色名${i}=Nhân vật ${i}`);
    }
    const raw = lines.join('\n');

    const t0 = performance.now();
    const compiled = compileNamedata(raw);
    const compileMs = performance.now() - t0;

    const sample = '张三丰与张三在角色名4999的面前打开了第12章 Hero'.repeat(20);
    const t1 = performance.now();
    let out = '';
    for (let i = 0; i < 50; i++) out = replaceWithCompiled(sample, compiled, false);
    const replaceMs = performance.now() - t1;

    assert.ok(out.startsWith('Trương Tam Phong与Trương Tam在Nhân vật 4999的面前打开了Chương 12 Anh Hùng'));
    assert.equal(replaceWithCompiled('Trương Tam Hero', compiled, true), 'Trương Tam Anh Hùng');
    assert.ok(compileMs < 500, `compile took ${compileMs.toFixed(1)}ms`);
    assert.ok(replaceMs < 200, `50 replacements over 5000 names took ${replaceMs.toFixed(1)}ms`);
});

test('hotkeys beat page stopPropagation, handle IME/Option e.code, ignore repeat & AltGr', async t => {
    const { w, sentMessages } = createHarness(t, '<div id="app"><input id="box" value="test"></div><p id="story">旧文字</p>');
    await tick();

    // Hostile page listener tries to swallow all keydowns on input & document
    const box = w.document.getElementById('box');
    box.addEventListener('keydown', (e) => { e.stopPropagation(); e.stopImmediatePropagation(); }, false);
    w.document.addEventListener('keydown', (e) => { e.stopPropagation(); e.stopImmediatePropagation(); }, true);

    // 1. AltGr (ctrlKey + altKey) must NOT trigger translation
    box.dispatchEvent(new w.KeyboardEvent('keydown', { altKey: true, ctrlKey: true, code: 'KeyZ', key: 'z', bubbles: true, cancelable: true }));
    await tick();
    assert.equal(w.document.getElementById('story').textContent, '旧文字');

    // 2. macOS Option+Z / IME produces e.key='Ω' or 'Process', with physical e.code='KeyZ' -> MUST trigger!
    box.dispatchEvent(new w.KeyboardEvent('keydown', { altKey: true, code: 'KeyZ', key: 'Ω', bubbles: true, cancelable: true }));
    await waitFor(() => w.document.getElementById('story').textContent === 'Chữ cũ');
    assert.ok(sentMessages.some(m => m.type === 'stvHotkeySync' && m.resolvedAction === 'translatePage'));

    // 3. Key repeat while holding Alt+Z must NOT immediately undo!
    box.dispatchEvent(new w.KeyboardEvent('keydown', { altKey: true, code: 'KeyZ', key: 'z', repeat: true, bubbles: true, cancelable: true }));
    await tick();
    assert.equal(w.document.getElementById('story').textContent, 'Chữ cũ');

    // 4. Genuine Alt+Z after dedup window undoes translation cleanly
    await new Promise(r => setTimeout(r, 150));
    box.dispatchEvent(new w.KeyboardEvent('keydown', { altKey: true, code: 'KeyZ', key: 'Process', bubbles: true, cancelable: true }));
    await waitFor(() => w.document.getElementById('story').textContent === '旧文字');

    // 5. Alt+A with IME e.key='å' forces translation
    box.dispatchEvent(new w.KeyboardEvent('keydown', { altKey: true, code: 'KeyA', key: 'å', bubbles: true, cancelable: true }));
    await waitFor(() => w.document.getElementById('story').textContent === 'Chữ cũ');
});

test('hotkeys deduplicate simultaneous keydown + chrome.commands dispatch', async t => {
    const { w, dispatchMessage } = createHarness(t, '<p id="story">旧文字</p>');
    await tick();

    // Keydown fires toggle-translate -> translates page
    w.document.body.dispatchEvent(new w.KeyboardEvent('keydown', { altKey: true, code: 'KeyZ', key: 'z', bubbles: true, cancelable: true }));
    await waitFor(() => w.document.getElementById('story').textContent === 'Chữ cũ');

    // Immediately after (< 280ms), chrome.commands also arrives for toggle-translate -> must be deduplicated (NOT undo!)
    await dispatchMessage({ action: 'undoTranslation', fromCommand: true, commandName: 'toggle-translate' });
    assert.equal(w.document.getElementById('story').textContent, 'Chữ cũ');
});

test('Alt+Z cancels in-flight stalled translation and Alt+A supersedes without blocking', async t => {
    const callbacks = [];
    const { w } = createHarness(t, '<p id="story">旧文字</p>', {
        onTranslate(req, cb, count) {
            callbacks.push({ req, cb, count });
            if (count >= 2) {
                const content = new URLSearchParams(req.body).get('content');
                cb({ text: content.replace(/旧文字/g, 'Chữ cũ') });
            }
            // First request intentionally stalls!
        }
    });
    await tick();

    // Start stalled translation via Alt+Z
    w.document.body.dispatchEvent(new w.KeyboardEvent('keydown', { altKey: true, code: 'KeyZ', key: 'z', bubbles: true, cancelable: true }));
    await waitFor(() => callbacks.length === 1);

    // Press Alt+A immediately while request #1 is still stalled -> MUST supersede immediately and succeed via request #2!
    w.document.body.dispatchEvent(new w.KeyboardEvent('keydown', { altKey: true, code: 'KeyA', key: 'a', bubbles: true, cancelable: true }));
    await waitFor(() => w.document.getElementById('story').textContent === 'Chữ cũ');
    assert.equal(callbacks.length, 2);

    // Now resolve the old stalled request #1 -> must NOT overwrite or corrupt state
    callbacks[0].cb({ text: 'STALE' });
    await tick();
    assert.equal(w.document.getElementById('story').textContent, 'Chữ cũ');
});

test('background dispatchHotkeyCommand synchronizes toggle state across all frames', async () => {
    const sent = [];
    const frameStates = { 0: true, 2: false };
    const chrome = {
        runtime: {},
        webNavigation: { getAllFrames: (args, cb) => cb([{ frameId: 0 }, { frameId: 2 }]) },
        tabs: {
            sendMessage: (tabId, msg, opts, cb) => {
                if (msg.action === 'getTranslationState') {
                    cb({ ok: true, isActive: frameStates[opts.frameId] });
                    return;
                }
                sent.push({ frameId: opts.frameId, action: msg.action, fromCommand: msg.fromCommand });
                cb({ ok: true });
            }
        }
    };
    const worker = { self: {}, chrome };
    vm.runInNewContext(fs.readFileSync('src/inject/contextMenu.js', 'utf8'), worker);

    // Because frame 0 is translated, toggle-translate must send undoTranslation to BOTH frames
    const ok = await worker.self.STVContextMenu.dispatchHotkeyCommand(11, 'toggle-translate');
    assert.equal(ok, true);
    assert.deepEqual(sent, [
        { frameId: 0, action: 'undoTranslation', fromCommand: true },
        { frameId: 2, action: 'undoTranslation', fromCommand: true }
    ]);

    // When no frame is translated, toggle-translate sends translatePage to BOTH frames
    sent.length = 0;
    frameStates[0] = false;
    await worker.self.STVContextMenu.dispatchHotkeyCommand(11, 'toggle-translate');
    assert.deepEqual(sent, [
        { frameId: 0, action: 'translatePage', fromCommand: true },
        { frameId: 2, action: 'translatePage', fromCommand: true }
    ]);
});

test('applyNamedataAndTranslate reports ok=false when translation server fails', async t => {
    const { dispatchMessage } = createHarness(t, '<p id="story">旧文字</p>', {
        onTranslate(req, cb) { cb({ text: null }); }
    });
    await tick();
    // Override withRetry delay by testing directly via translateBatch failure -> 1 attempt would be slow with 3 retries,
    // so let's verify failure reporting cleanly by setting retries=1 or letting retries finish fast:
    const res = await dispatchMessage({ action: 'applyNamedataAndTranslate', namedata: '$张三=Tam' });
    assert.equal(res.ok, false);
    assert.ok(res.failedBatches > 0);
});

test('translateBatch coalesces concurrent in-flight requests and keeps normal texts batched with oversized ones', async t => {
    const requests = [];
    const { w } = createHarness(t, '<p id="story">旧文字</p>', {
        onTranslate(req, cb) {
            const content = new URLSearchParams(req.body).get('content');
            requests.push(content);
            setTimeout(() => cb({ text: content.replace(/中文/g, 'Việt') }), 15);
        }
    });
    await tick();

    // Two concurrent batches requesting identical text -> only 1 network request!
    const [r1, r2] = await Promise.all([
        w.translateBatch(['中文测试'], 'test.srv'),
        w.translateBatch(['中文测试'], 'test.srv')
    ]);
    assert.deepEqual(Array.from(r1), ['Việt测试']);
    assert.deepEqual(Array.from(r2), ['Việt测试']);
    assert.equal(requests.length, 1);

    // Mixing 2 normal texts + 1 oversized text (>4500 chars) keeps the 2 normal texts in 1 single batch!
    requests.length = 0;
    const huge = '中文句子。'.repeat(1100);
    const mixed = await w.translateBatch(['中文一', huge, '中文二'], 'test.srv');
    assert.equal(mixed[0], 'Việt一');
    assert.equal(mixed[2], 'Việt二');
    assert.equal(mixed[1], huge.replace(/中文/g, 'Việt'));
    // One request should contain BOTH '中文一' and '中文二' joined by SEP
    assert.ok(requests.some(r => r.includes('中文一') && r.includes('中文二')));
});

test('safe overflowFix never forces nowrap on list items or flex children and auto-protects pixiv.net', async t => {
    const html = `
        <ul class="rank-list" style="display:flex;flex-direction:column;width:300px">
            <li id="rank-item" style="width:200px"><a id="rank-title" href="#">旧文字</a></li>
        </ul>
    `;
    const { w } = createHarness(t, html, {
        url: 'https://example.test',
        sync: { overflowMode: 'safe', heightauto: true, scaleauto: true, widthauto: false }
    });
    await tick();

    const li = w.document.getElementById('rank-item');
    const a = w.document.getElementById('rank-title');
    // Simulate horizontal overflow on the link and list item
    Object.defineProperty(a, 'clientWidth', { value: 200, configurable: true });
    Object.defineProperty(a, 'scrollWidth', { value: 520, configurable: true });
    Object.defineProperty(li, 'clientWidth', { value: 200, configurable: true });
    Object.defineProperty(li, 'scrollWidth', { value: 520, configurable: true });

    w.removeOverflow();

    assert.notEqual(li.style.whiteSpace, 'nowrap', '<li> must never be forced to nowrap');
    assert.notEqual(li.style.wordBreak, 'keep-all', '<li> must never be forced to keep-all');
    assert.notEqual(a.style.whiteSpace, 'nowrap', 'multi-line link must never be forced to nowrap');
    assert.equal(a.style.overflowWrap, 'anywhere', 'overflowing multi-line text wraps naturally');
    assert.equal(w.STVOverflowFix.shouldDisableAggressiveOverflowFix('auto', 'www.pixiv.net'), false, 'pixiv gets safe overflow fix automatically');
    assert.equal(w.STVOverflowFix.shouldDisableAggressiveOverflowFix('off', 'www.pixiv.net'), true);

    // Late-loaded text into an already-calculated element must invalidate STV_CALC_ATTR and re-evaluate
    const lateBox = w.document.createElement('p');
    lateBox.textContent = '旧文字';
    w.document.body.appendChild(lateBox);
    w.removeOverflow([lateBox]);
    assert.equal(lateBox.getAttribute('data-stv-calculated'), 'true');
    Object.defineProperty(lateBox, 'clientWidth', { value: 120, configurable: true });
    Object.defineProperty(lateBox, 'scrollWidth', { value: 400, configurable: true });
    w.removeOverflow([lateBox]);
    assert.equal(lateBox.style.overflowWrap, 'anywhere', 'late-loaded text inside previously calculated node gets wrapped');
});

test('popup unified overflowMode select maps legacy settings and saves synced flags', async t => {
    const html = fs.readFileSync('src/browser_action/browser_action.html', 'utf8');
    const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'chrome-extension://test/src/browser_action/browser_action.html' });
    t.after(() => dom.window.close());
    const w = dom.window;
    const syncData = { heightauto: 'true', widthauto: 'true', scaleauto: 'true' };
    w.chrome = {
        runtime: {},
        tabs: { query: (q, cb) => cb([{ id: 1, url: 'https://www.pixiv.net/novel/ranking.php' }]) },
        storage: {
            local: { get: (k, cb) => cb({}), set: (v, cb) => cb() },
            sync: {
                get: (k, cb) => cb({ ...syncData }),
                set: (v, cb) => { Object.assign(syncData, v); cb(); }
            }
        }
    };
    w.eval(fs.readFileSync('src/browser_action/storage.js', 'utf8'));
    w.eval(fs.readFileSync('src/browser_action/popup.js', 'utf8'));
    w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
    await tick();

    const sel = w.document.getElementById('overflowMode');
    assert.equal(sel.value, 'aggressive', 'legacy widthauto=true maps to aggressive');

    sel.value = 'safe';
    sel.dispatchEvent(new w.Event('change'));
    await tick();
    assert.equal(syncData.overflowMode, 'safe');
    assert.equal(syncData.widthauto, 'false');
    assert.equal(syncData.heightauto, 'true');

    sel.value = 'off';
    sel.dispatchEvent(new w.Event('change'));
    await tick();
    assert.equal(syncData.overflowMode, 'off');
    assert.equal(syncData.heightauto, 'false');
    assert.equal(syncData.scaleauto, 'false');
});
