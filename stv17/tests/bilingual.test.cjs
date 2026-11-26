const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { installNameStore, loadContentScriptsInWindow } = require('./helpers.cjs');
const moduleSource = fs.readFileSync('src/inject/bilingual.js', 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
function setup(options = {}) {
    const dom = new JSDOM('<!doctype html><html lang="zh"><body><p id="paragraph">Trương Tam đến đây</p><a id="link">Liên kết</a></body></html>', { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://example.test' });
    dom.window.eval(moduleSource);
    const controller = dom.window.STVBilingual.create({ getNames: () => [], saveName: async () => {}, retranslate: async () => {}, ...options });
    const node = dom.window.document.getElementById('paragraph').firstChild;
    controller.record(node, '张三来到这里', node.textContent);
    return { dom, window: dom.window, document: dom.window.document, controller, node };
}
function openEditor(document) {
    const annotation = document.querySelector('[data-stv-bilingual]');
    annotation.shadowRoot.querySelector('button').click();
    return document.getElementById('stv-bilingual-panel').shadowRoot;
}
test('mode changes reuse original text without wrapping page nodes or leaving duplicate annotations', t => {
    const { dom, document, controller, node } = setup(); t.after(() => dom.window.close());
    assert.equal(document.querySelector('[data-stv-bilingual]'), null);
    controller.setMode('inline'); controller.setMode('both');
    assert.equal(document.querySelectorAll('[data-stv-bilingual]').length, 1);
    assert.equal(document.getElementById('paragraph').firstChild, node);
    assert.equal(document.querySelector('[data-stv-bilingual]').shadowRoot.querySelector('.original').textContent, '张三来到这里');
    controller.setMode('off'); assert.equal(document.querySelector('[data-stv-bilingual]'), null);
    controller.setMode('inline'); controller.clear();
    assert.equal(document.querySelector('[data-stv-bilingual]'), null);
    assert.equal(node.textContent, 'Trương Tam đến đây');
});
test('inline editor updates an existing name then requests translation', async t => {
    const saved = []; let refreshed = 0;
    const { dom, document, controller } = setup({
        getNames: () => [{ source: '张三', value: 'Trương Tam', prefix: '@' }],
        saveName: async (...args) => saved.push(args), retranslate: async () => { refreshed++; }
    }); t.after(() => dom.window.close());
    controller.setMode('inline'); const root = openEditor(document);
    root.getElementById('existing').value = '0'; root.getElementById('existing').onchange();
    assert.equal(root.getElementById('source').value, '张三');
    root.getElementById('target').value = 'Trương Tiểu Tam';
    root.getElementById('editor').dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    await tick();
    assert.deepEqual(saved, [['张三', 'Trương Tiểu Tam', '@']]); assert.equal(refreshed, 1);
    assert.match(root.getElementById('status').textContent, /Đã lưu tên/);
});
test('invalid names and failed writes leave the editor open without retranslating', async t => {
    let writes = 0, refreshed = 0;
    const { dom, document, controller } = setup({ saveName: async () => { writes++; throw new Error('Quota exceeded'); }, retranslate: () => { refreshed++; } });
    t.after(() => dom.window.close()); controller.setMode('both'); const root = openEditor(document);
    const submit = async () => { root.getElementById('editor').dispatchEvent(new dom.window.Event('submit', { cancelable: true })); await tick(); };
    root.getElementById('source').value = '不存在'; root.getElementById('target').value = 'Tên';
    await submit(); assert.equal(writes, 0);
    root.getElementById('source').value = '张三'; await submit();
    assert.equal(writes, 1); assert.equal(refreshed, 0);
    assert.match(root.getElementById('status').textContent, /Quota exceeded/);
    assert.equal(root.getElementById('save').disabled, false);
    assert.equal(document.getElementById('stv-bilingual-panel').hidden, false);
});
test('hover displays original text safely and Escape closes the panel', async t => {
    const { dom, document, controller, node } = setup(); t.after(() => dom.window.close());
    controller.record(node, '<img src=x onerror=alert(1)>张三', node.textContent);
    document.getElementById('paragraph').dispatchEvent(new dom.window.MouseEvent('pointerover', { bubbles: true, clientX: 10, clientY: 10 }));
    await new Promise(resolve => setTimeout(resolve, 350));
    const panel = document.getElementById('stv-bilingual-panel');
    assert.equal(panel.hidden, false); assert.equal(panel.shadowRoot.querySelector('#original img'), null);
    assert.match(panel.shadowRoot.getElementById('original').textContent, /<img/);
    document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(panel.hidden, true);
});
test('inline annotations skip links and disappear when their source becomes stale', t => {
    const { dom, document, controller, node } = setup(); t.after(() => dom.window.close());
    controller.setMode('inline'); const link = document.getElementById('link').firstChild;
    controller.record(link, '链接', link.textContent); assert.equal(document.querySelectorAll('[data-stv-bilingual]').length, 1);
    node.textContent = 'Nội dung mới'; controller.prune(); assert.equal(document.querySelector('[data-stv-bilingual]'), null);
});
test('full content script saves inline name, refreshes translation and cleanly undoes bilingual display', async t => {
    const dom = new JSDOM('<!doctype html><html lang="zh"><head><title>Test</title></head><body><p id="story">张三来到这里</p></body></html>', { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://example.test' });
    t.after(() => dom.window.close()); const { window } = dom;
    const data = { namedata: '$张三=Trương Tam' };
    window.chrome = {
        storage: { local: { get: (keys, cb) => cb(data), set: (value, cb) => { Object.assign(data, value); cb(); } },
            sync: { get: (keys, cb) => cb({ enable: 'false', heightauto: 'false', scaleauto: 'false', enablescript: 'false', bilingualMode: 'both' }) },
            onChanged: { addListener() {} } },
        runtime: { onMessage: { addListener() {} }, sendMessage: (request, cb) => cb({ text: new URLSearchParams(request.body).get('content').replace('来到这里', ' đến đây') }) }
    };
    const store = installNameStore(window.chrome);
    const translate = window.chrome.runtime.sendMessage;
    window.chrome.runtime.sendMessage = (request, cb) => {
        if (!store.handleMessage(request, cb)) translate(request, cb);
    };
    loadContentScriptsInWindow(window); await tick();
    await window.triggerManualTranslation();
    assert.equal(window.document.getElementById('story').firstChild.textContent, 'Trương Tam đến đây');
    const root = openEditor(window.document);
    root.getElementById('source').value = '张三'; root.getElementById('target').value = 'Trương Mới';
    root.getElementById('editor').dispatchEvent(new window.Event('submit', { cancelable: true })); await tick();
    assert.equal(data.namedata, '$张三=Trương Mới');
    assert.equal(window.document.getElementById('story').firstChild.textContent, 'Trương Mới đến đây');
    window.undoTranslation();
    assert.equal(window.document.getElementById('story').textContent, '张三来到这里');
    assert.equal(window.document.querySelector('[data-stv-bilingual]'), null);
    assert.equal(window.document.getElementById('stv-bilingual-panel').hidden, true);
});
