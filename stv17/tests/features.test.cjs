const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const { installNameStore, loadContentScriptsInWindow } = require('./helpers.cjs');
const tick = () => new Promise(resolve => setImmediate(resolve));
async function waitFor(check) {
    for (let i = 0; i < 100; i++) {
        if (check()) return;
        await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.ok(check(), 'timed out waiting for DOM update');
}
function chromeStore(data = {}, legacy = {}) {
    return { runtime: {}, storage: {
        local: { get: (keys, cb) => cb({ ...data }), set: (value, cb) => { Object.assign(data, value); cb(); } },
        sync: { get: (keys, cb) => cb({ ...legacy }) }
    } };
}
async function setup(t, html = '<p id="story">旧文字</p>', options = {}) {
    const dom = new JSDOM(`<!doctype html><html lang="zh"><head><title>旧文字</title></head><body>${html}</body></html>`, {
        url: options.url || 'https://example.test', runScripts: 'outside-only', pretendToBeVisual: true
    });
    t.after(() => dom.window.close());
    const w = dom.window, data = { namedata: '' };
    const chrome = chromeStore(data);
    const store = installNameStore(chrome);
    chrome.storage.sync.get = (keys, cb) => cb({ enable: !!options.enable || !!options.observe, enablescript: !!options.observe,
        heightauto: false, scaleauto: false, delaymutation: 20, bilingualMode: 'off' });
    chrome.storage.onChanged = { addListener() {} };
    chrome.runtime.onMessage = { addListener() {} };
    chrome.runtime.sendMessage = (req, cb) => {
        if (!store.handleMessage(req, cb)) cb({ text: new URLSearchParams(req.body).get('content').replace(/旧文字/g, 'Chữ cũ').replace(/新文字/g, 'Chữ mới') });
    };
    w.chrome = chrome;
    loadContentScriptsInWindow(w);
    await tick();
    return { w, data, store };
}

test('service worker serializes overlapping upserts/appends and survives a failed write', async () => {
    const data = {}, chrome = chromeStore(data, { namedata: '$旧=Old' });
    const store = installNameStore(chrome);
    await Promise.all([
        store.mutate({ kind: 'upsert', source: '张三', target: 'Tên A' }),
        store.mutate({ kind: 'upsert', source: '李四', target: 'Tên B' }),
        store.mutate({ kind: 'append', value: '$王五=Tên C' })
    ]);
    for (const entry of ['$张三=Tên A', '$李四=Tên B', '$王五=Tên C', '$旧=Old']) assert.ok(data.namedata.includes(entry));
    const write = chrome.storage.local.set;
    chrome.storage.local.set = (value, cb) => { chrome.runtime.lastError = { message: 'Quota exceeded' }; cb(); delete chrome.runtime.lastError; };
    await assert.rejects(store.mutate({ kind: 'append', value: '$六=Six' }), /Quota exceeded/);
    chrome.storage.local.set = write;
    await store.mutate({ kind: 'append', value: '$七=Seven' });
    assert.ok(data.namedata.includes('$七=Seven')); assert.ok(!data.namedata.includes('$六=Six'));
});

test('full dictionary editor rejects a stale snapshot without overwriting newer entries', async () => {
    const data = { namedata: '' }, chrome = chromeStore(data, { namedata: '旧=Legacy' });
    const store = installNameStore(chrome);
    chrome.runtime.sendMessage = (req, cb) => store.handleMessage(req, cb);
    const window = {};
    vm.runInNewContext(fs.readFileSync('src/browser_action/storage.js', 'utf8'), { window, chrome });
    assert.equal(await window.STVStorage.getString('namedata', ''), '');
    await store.mutate({ kind: 'append', value: '$新=New' });
    await assert.rejects(window.STVStorage.setString('namedata', '$别=Other'), /đã thay đổi/);
    assert.equal(data.namedata, '$新=New');
    await window.STVStorage.getString('namedata', '');
    await window.STVStorage.setString('namedata', '');
    assert.equal(data.namedata, '');
});

test('content scripts submit concurrent name edits through the shared worker', async t => {
    const { w, data } = await setup(t);
    await Promise.all([w.upsertNamedataEntry('张三', 'Tên A'), w.upsertNamedataEntry('李四', 'Tên B')]);
    assert.ok(data.namedata.includes('$张三=Tên A')); assert.ok(data.namedata.includes('$李四=Tên B'));
});

test('selection replacement rejects changed textarea and contenteditable but accepts unchanged text', async t => {
    const { w } = await setup(t, '<textarea>旧文字 abc</textarea><div contenteditable="true">旧文字 abc</div>');
    const field = w.document.querySelector('textarea');
    field.setSelectionRange(0, 3); const stale = w.buildInputSelectionContext(field);
    field.value = 'NEW ' + field.value;
    assert.equal(w.replaceSelectionText(stale, 'Bản dịch'), false);
    assert.equal(field.value, 'NEW 旧文字 abc');
    field.setSelectionRange(4, 7); const fresh = w.buildInputSelectionContext(field);
    assert.equal(w.replaceSelectionText(fresh, 'Bản dịch'), true);
    assert.equal(field.value, 'NEW Bản dịch abc');
    const host = w.document.querySelector('[contenteditable]');
    const range = w.document.createRange(); range.setStart(host.firstChild, 0); range.setEnd(host.firstChild, 3);
    const selection = w.getSelection(); selection.removeAllRanges(); selection.addRange(range);
    const context = w.buildDocumentSelectionContext();
    host.appendChild(w.document.createTextNode(' NEW'));
    assert.equal(w.replaceSelectionText(context, 'Bản dịch'), false);
    assert.equal(host.textContent, '旧文字 abc NEW');
});

test('generic url query never rewrites page assets, links or forms', async t => {
    const { w } = await setup(t, '<img src="/picture.png"><a href="/next">Link</a><form action="/send"></form>', {
        url: 'https://example.test/view?url=https%3A%2F%2Funrelated.test%2Fbook%2Fchapter.html', enable: true
    });
    assert.equal(w.document.querySelector('img').src, 'https://example.test/picture.png');
    assert.equal(w.document.querySelector('a').href, 'https://example.test/next');
    assert.equal(w.document.querySelector('form').action, 'https://example.test/send');
});

test('configured proxy still rewrites relative assets and accepts encoded percent in source url', async t => {
    const { w } = await setup(t, '<img src="/picture.png">', {
        url: 'https://sangtacviet.com/?url=' + encodeURIComponent('https://source.test/book/chapter%20one.html'), enable: true
    });
    assert.equal(w.document.querySelector('img').src, 'https://source.test/picture.png');
});

test('observer retranslates a reused node and changed attributes; undo preserves subsequent site updates', async t => {
    const { w } = await setup(t, '<p id="story">旧文字</p><img alt="旧文字">', { observe: true });
    await w.triggerManualTranslation();
    const node = w.document.querySelector('#story').firstChild, img = w.document.querySelector('img');
    node.textContent = '新文字'; img.alt = '新文字'; w.document.title = '新文字';
    await waitFor(() => node.textContent === 'Chữ mới' && img.alt === 'Chữ mới');
    await w.realtimeTranslate(true, true);
    assert.equal(w.document.title, 'Chữ mới');
    w.undoTranslation();
    assert.equal(node.textContent, '新文字'); assert.equal(img.alt, '新文字'); assert.equal(w.document.title, '新文字');
    await w.triggerManualTranslation();
    node.textContent = '网站更新'; img.alt = '网站更新'; w.document.title = '网站更新';
    w.undoTranslation();
    assert.equal(node.textContent, '网站更新'); assert.equal(img.alt, '网站更新'); assert.equal(w.document.title, '网站更新');
});

test('open shadow text and attributes translate, update through observer and undo', async t => {
    const { w } = await setup(t, '<div id="host"></div>', { observe: true });
    const root = w.document.querySelector('#host').attachShadow({ mode: 'open' });
    root.innerHTML = '<p>旧文字</p><img alt="旧文字">';
    await w.triggerManualTranslation();
    assert.equal(root.querySelector('p').textContent, 'Chữ cũ'); assert.equal(root.querySelector('img').alt, 'Chữ cũ');
    root.querySelector('p').firstChild.textContent = '新文字'; root.querySelector('img').alt = '新文字';
    await waitFor(() => root.querySelector('p').textContent === 'Chữ mới' && root.querySelector('img').alt === 'Chữ mới');
    w.undoTranslation();
    assert.equal(root.querySelector('p').textContent, '新文字'); assert.equal(root.querySelector('img').alt, '新文字');
});

test('undo restores extension styles and priorities while retaining newer website styles', async t => {
    const { w } = await setup(t, '<p style="height:20px!important;color:red">旧文字</p>');
    const el = w.document.querySelector('p');
    w.setOverflowStyle(el, { height: 'auto', fontSize: '10px', overflow: 'hidden' });
    w.markCalculated(el, 'true');
    el.style.fontSize = '25px';
    w.undoTranslation();
    assert.equal(el.style.height, '20px'); assert.equal(el.style.getPropertyPriority('height'), 'important');
    assert.equal(el.style.fontSize, '25px'); assert.equal(el.style.overflow, ''); assert.equal(el.style.color, 'red');
    assert.equal(el.hasAttribute('data-stv-calculated'), false);
});

test('exclusion save waits for storage and reports write rejection', async t => {
    const dom = new JSDOM('<textarea id="excludes"></textarea><button id="save"></button><button id="addCurrent"></button><p id="message"></p>', { runScripts: 'outside-only' });
    t.after(() => dom.window.close()); const w = dom.window; let rejectWrite;
    w.STVStorage = { el: id => w.document.getElementById(id), getString: async () => '',
        setString: () => new Promise((resolve, reject) => { rejectWrite = reject; }), KEYS: { EXCLUDES: 'excludes' } };
    w.eval(fs.readFileSync('src/browser_action/popup_exclude.js', 'utf8')); await tick();
    w.document.querySelector('#save').click();
    assert.notEqual(w.document.querySelector('#message').innerText, 'Đã lưu thành công.');
    rejectWrite(new Error('Quota exceeded')); await tick();
    assert.match(w.document.querySelector('#message').innerText, /Không lưu được.*Quota exceeded/);
});

test('frame broadcast requires at least one positive content-script acknowledgement', async () => {
    const chrome = { runtime: {}, webNavigation: { getAllFrames: (args, cb) => cb([{ frameId: 0 }, { frameId: 2 }]) },
        tabs: { sendMessage: (id, msg, options, cb) => { chrome.runtime.lastError = { message: 'No receiver' }; cb(); delete chrome.runtime.lastError; } } };
    const worker = { self: {}, chrome };
    vm.runInNewContext(fs.readFileSync('src/inject/contextMenu.js', 'utf8'), worker);
    assert.equal(await worker.self.STVContextMenu.broadcastActionToTab(7, {}), false);
    chrome.tabs.sendMessage = (id, msg, options, cb) => cb({ ok: options.frameId === 0 });
    assert.equal(await worker.self.STVContextMenu.broadcastActionToTab(7, {}), true);
});

test('name editor keeps its source tab and rejects unsuccessful apply acknowledgements', async () => {
    const source = fs.readFileSync('src/browser_action/popup_editname.js', 'utf8');
    const snippet = source.slice(source.indexOf('function applyNamedataToActivePage('), source.indexOf('async function applyChanges('));
    let request;
    const chrome = { runtime: { sendMessage: (req, cb) => { request = req; cb({ ok: false }); } } };
    const context = vm.createContext({ chrome, URLSearchParams, location: { search: '?tabId=42' } });
    vm.runInContext(snippet, context);
    await assert.rejects(context.applyNamedataToActivePage('$张三=Tam'), /Tên đã lưu/);
    assert.equal(request.tabId, 42);
    chrome.runtime.sendMessage = (req, cb) => cb({ ok: true });
    await context.applyNamedataToActivePage('$张三=Tam');
});

test('bilibili danmaku and subtitles translate rapidly while editable inputs stay untouched', async t => {
    const html = `
        <div class="bpx-player-container">
            <div class="bpx-player-video-area">
                <div class="bpx-player-dm-wrap"></div>
                <div class="bpx-player-subtitle-wrap"><span class="bpx-player-subtitle-panel-text">旧文字</span></div>
            </div>
        </div>
        <textarea id="editor">旧文字</textarea>
        <div id="rich" contenteditable="true"><span>旧文字</span></div>
        <input id="search" type="text" value="旧文字" placeholder="旧文字">
    `;
    const { w } = await setup(t, html, { enable: true, observe: true });
    await w.triggerManualTranslation();

    // Subtitle inside .bpx-player-container is translated; editable fields are untouched (except placeholder)
    assert.equal(w.document.querySelector('.bpx-player-subtitle-panel-text').textContent, 'Chữ cũ');
    assert.equal(w.document.querySelector('#editor').value, '旧文字');
    assert.equal(w.document.querySelector('#rich').textContent, '旧文字');
    assert.equal(w.document.querySelector('#search').value, '旧文字');
    assert.equal(w.document.querySelector('#search').placeholder, 'Chữ cũ');

    // Dynamically injected Bilibili danmaku translates via fast-lane without waiting for long deferDelay
    const dm = w.document.createElement('div');
    dm.className = 'bili-dm';
    dm.textContent = '新文字';
    w.document.querySelector('.bpx-player-dm-wrap').appendChild(dm);
    await waitFor(() => dm.textContent === 'Chữ mới');
    assert.equal(dm.textContent, 'Chữ mới');

    // Nested edits inside contenteditable stay untouched even when mutated
    const typed = w.document.createElement('span');
    typed.textContent = '新文字';
    w.document.querySelector('#rich').appendChild(typed);
    await new Promise(resolve => setTimeout(resolve, 60));
    assert.equal(typed.textContent, '新文字');
});

test('popup quick-add name bar validates input, upserts via worker and applies to active tab', async t => {
    const html = fs.readFileSync('src/browser_action/browser_action.html', 'utf8');
    const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'chrome-extension://test/src/browser_action/browser_action.html' });
    t.after(() => dom.window.close());
    const w = dom.window;
    const data = { namedata: '$旧=Old' };
    const chrome = chromeStore(data);
    const store = installNameStore(chrome);
    let appliedReq = null;
    chrome.tabs = { query: (q, cb) => cb([{ id: 9, url: 'https://example.test' }]) };
    chrome.runtime.sendMessage = (req, cb) => {
        if (store.handleMessage(req, cb)) return;
        if (req.type === 'stvApplyNameToActiveTab') { appliedReq = req; cb({ ok: true }); }
    };
    w.chrome = chrome;
    w.eval(fs.readFileSync('src/browser_action/storage.js', 'utf8'));
    w.eval(fs.readFileSync('src/browser_action/popup.js', 'utf8'));
    w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
    await tick();

    const input = w.document.getElementById('quickNameInput');
    const form = w.document.getElementById('quickNameForm');
    const status = w.document.getElementById('quickNameStatus');

    input.value = 'invalid-entry';
    form.dispatchEvent(new w.Event('submit', { cancelable: true }));
    await tick();
    assert.equal(status.className, 'error');
    assert.equal(data.namedata, '$旧=Old');

    input.value = '张三=Trương Tam\n@李四=Lý Tứ';
    form.dispatchEvent(new w.Event('submit', { cancelable: true }));
    await waitFor(() => input.value === '' && status.textContent.includes('2 name'));
    assert.ok(data.namedata.includes('$张三=Trương Tam'));
    assert.ok(data.namedata.includes('@李四=Lý Tứ'));
    assert.equal(appliedReq?.tabId, 9);
    assert.ok(appliedReq?.namedata.includes('$张三=Trương Tam'));
});

test('nameStore never keeps duplicate names across replace, append, upsertMany and upsert', async () => {
    const data = { namedata: '$张三=Cũ 1\n张三=Cũ 2\n@李四=Lý Cũ' };
    const chrome = chromeStore(data);
    const store = installNameStore(chrome);

    // upsertMany replaces same source regardless of prefix and cleans pre-existing duplicates
    await store.mutate({ kind: 'upsertMany', value: '张三=Trương Mới\n@张三=Trương Mới Nhất\n$李四=Lý Mới' });
    assert.deepEqual(data.namedata.split('\n'), ['@张三=Trương Mới Nhất', '$李四=Lý Mới']);

    // upsert with different prefix replaces existing entry for same source
    await store.mutate({ kind: 'upsert', source: '张三', target: 'Trương Cuối', prefix: '$' });
    assert.deepEqual(data.namedata.split('\n'), ['$张三=Trương Cuối', '$李四=Lý Mới']);

    // append overrides existing source without duplicating
    await store.mutate({ kind: 'append', value: '$李四=Lý Append\n$王五=Vương Ngũ' });
    assert.deepEqual(data.namedata.split('\n'), ['$张三=Trương Cuối', '$李四=Lý Append', '$王五=Vương Ngũ']);

    // replace deduplicates full list keeping the latest entry for each source
    await store.mutate({ kind: 'replace', expected: data.namedata, value: '$张三=A\n@张三=B\n$李四=C\n李四=D' });
    assert.deepEqual(data.namedata.split('\n'), ['@张三=B', '李四=D']);
});
