const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('src/inject/inject.js', 'utf8');
function extract(start, end) {
    const s = source.indexOf(start);
    const e = source.indexOf(end, s);
    assert.ok(s >= 0 && e > s, `extract failed for ${start} .. ${end}`);
    return source.slice(s, e);
}
function storage(local = {}, sync = {}, fail = false) {
    const chrome = { runtime: {}, storage: {} };
    for (const [area, data] of Object.entries({ local, sync })) chrome.storage[area] = {
        get(keys, cb) { cb(data); },
        set(values, cb) {
            if (fail) chrome.runtime.lastError = { message: 'Quota exceeded' };
            else Object.assign(data, values);
            cb(); delete chrome.runtime.lastError;
        }
    };
    return chrome;
}
test('name storage preserves an explicit empty local dictionary over legacy sync', async () => {
    const context = vm.createContext({ chrome: storage({ namedata: '' }, { namedata: '旧=old' }) });
    vm.runInContext(extract('async function getNamedata()', 'async function mutateNamedata('), context);
    assert.equal(await context.getNamedata(), '');
});
test('storage rejects failed writes instead of reporting success', async () => {
    const context = vm.createContext({ chrome: storage({}, {}, true), window: {}, document: {} });
    vm.runInContext(fs.readFileSync('src/browser_action/storage.js', 'utf8'), context);
    await assert.rejects(context.window.STVStorage.setString('excludes', 'example.test'), /Quota exceeded/);
});
test('relay sends translation through HTTPS and returns network failures', async () => {
    let url;
    const context = vm.createContext({ self: {}, AbortController, setTimeout, clearTimeout,
        fetch: async (value) => { url = value; return { ok: true, text: async () => 'Bản dịch' }; } });
    vm.runInContext(fs.readFileSync('src/inject/translateRelay.js', 'utf8'), context);
    const send = () => new Promise(resolve => context.self.STVTranslateRelay.handleMessage({ type: 'stvTranslate', server: 'sangtacviet.com', body: 'content=test' }, resolve));
    assert.equal((await send()).text, 'Bản dịch');
    assert.equal(url, 'https://sangtacviet.com/');
    context.fetch = async () => { throw new Error('offline'); };
    assert.equal((await send()).text, null);
});
test('relay aborts a stalled server request', async () => {
    const context = vm.createContext({ self: {}, AbortController, clearTimeout,
        setTimeout: fn => setTimeout(fn, 1),
        fetch: (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))) });
    vm.runInContext(fs.readFileSync('src/inject/translateRelay.js', 'utf8'), context);
    const result = await new Promise(resolve => context.self.STVTranslateRelay.handleMessage({ type: 'stvTranslate', server: 'sangtacviet.com' }, resolve));
    assert.equal(result.text, null);
});
test('undo during an in-flight batch prevents stale DOM writes and releases the lock', async () => {
    let finish;
    let applied = false;
    const context = vm.createContext({
        isExcludedDomain: false, setting: { enable: true, stvserver: 'test' }, autoTranslatePaused: false,
        realtimeTranslateLock: false, activeTranslationGeneration: 0, translationWaiters: [], translationGeneration: 0, translationPending: false,
        isChinesePage: false, document: { body: {}, title: '' }, CHINESE_RE: /中/, SEP: '|', MAX_CONCURRENT_BATCHES: 4,
        translatedNodes: new Map(), pruneDisconnectedTracking() {},
        recurTraver: (root, nodes, texts) => { nodes.push({}); texts.push('中文'); },
        collectAttributeTexts() {}, prioritizeViewportNodes: (nodes, texts) => ({ nodes, texts }),
        splitIntoBatches: texts => [texts], translateBatch: () => new Promise(resolve => { finish = resolve; }),
        applyTranslation: () => { applied = true; }, console
    });
    vm.runInContext(extract('async function runConcurrentPool(', 'function resumeAutoTranslation()'), context);
    vm.runInContext(extract('async function realtimeTranslate(', '// ── AJAX hook'), context);
    const pending = context.realtimeTranslate(true);
    context.translationGeneration++;
    finish(['Tiếng Trung']);
    await pending;
    assert.equal(applied, false);
    assert.equal(context.realtimeTranslateLock, false);
});
test('failed attribute batches remain eligible for retry; textarea input is untouched', () => {
    const attrs = new Map([['placeholder', '中文']]);
    const element = { nodeType: 1, tagName: 'TEXTAREA', value: '用户输入', getAttribute: key => attrs.get(key) ?? null,
        setAttribute: (key, value) => attrs.set(key, value) };
    const context = vm.createContext({
        ATTR_SELECTOR: 'textarea,[placeholder]',
        document: { querySelectorAll: () => [element] },
        translatedAttributes: new Map(), knownShadowRoots: new Set(), observeTranslationRoot() {},
        isIgnore: () => false, CHINESE_RE: /[中用]/,
        STV_ATTR_ATTR: 'data-stv-translated-attr', Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 }
    });
    vm.runInContext(extract('function getAttrByType(', '// ── Network relay'), context);
    for (let attempt = 0; attempt < 2; attempt++) {
        const targets = [], texts = [];
        context.collectAttributeTexts(targets, texts);
        assert.deepEqual(texts, ['中文']);
        assert.equal(targets[0].type, 'placeholder');
        assert.equal(attrs.has('data-stv-translated-attr'), false);
    }
    assert.equal(element.value, '用户输入');
});

test('a response started before a name edit cannot repopulate the translation cache', async () => {
    let complete, cached = false;
    const context = vm.createContext({
        cacheRevision: 1, MAX_BATCH_CHARS: 4500, MAX_CONCURRENT_BATCHES: 4, inFlightRequests: new Map(),
        setting: { provider: 'stv' }, getCached: () => null, replaceName: text => text, SEP: '|',
        withRetry: fn => fn(), stvFetch: () => new Promise(resolve => { complete = resolve; }),
        setCache: () => { cached = true; }, console
    });
    vm.runInContext(extract('function splitOversizedText(', '// ── Apply translations'), context);
    const pending = context.translateBatch(['张三'], 'example.test');
    context.cacheRevision++;
    complete('Tên cũ');
    assert.equal(await pending, null);
    assert.equal(cached, false);
});

test('relay builds valid HTTPS URLs for servers with paths, queries, or scheme prefixes', async () => {
    const requested = [];
    const context = vm.createContext({ self: {}, AbortController, setTimeout, clearTimeout,
        fetch: async (value) => { requested.push(value); return { ok: true, text: async () => 'OK' }; } });
    vm.runInContext(fs.readFileSync('src/inject/translateRelay.js', 'utf8'), context);
    const send = (server) => new Promise(resolve => context.self.STVTranslateRelay.handleMessage({ type: 'stvTranslate', server, body: 'content=test' }, resolve));
    await send('comic.sangtacvietcdn.xyz/tsm.php?cdn=');
    await send('https://sangtacviet.app');
    assert.deepEqual(requested, [
        'https://comic.sangtacvietcdn.xyz/tsm.php?cdn=',
        'https://sangtacviet.app/'
    ]);
    assert.equal((await send('')).text, null);
});

test('translateBatch splits oversized single text nodes and rejoins translated chunks', async () => {
    const sentLengths = [];
    const context = vm.createContext({
        cacheRevision: 1, MAX_BATCH_CHARS: 20, MAX_CONCURRENT_BATCHES: 4, inFlightRequests: new Map(),
        setting: { provider: 'stv' }, getCached: () => null, replaceName: text => text, SEP: '|',
        withRetry: fn => fn(),
        stvFetch: async (body) => {
            const content = new URLSearchParams(body).get('content');
            sentLengths.push(content.length);
            return content.replace(/中文/g, 'Việt');
        },
        setCache: () => {}, console
    });
    vm.runInContext(extract('function splitOversizedText(', '// ── Apply translations'), context);
    const input = '中文第一句。中文第二句。中文第三句。中文第四句。';
    const res = await context.translateBatch([input], 'example.test');
    assert.equal(res[0], 'Việt第一句。Việt第二句。Việt第三句。Việt第四句。');
    assert.ok(sentLengths.length > 1);
    assert.ok(sentLengths.every(len => len <= 20));
});

test('replaceName matches longer literal names before shorter prefixes', () => {
    const matcherCtx = vm.createContext({ globalThis: {} });
    vm.runInContext(fs.readFileSync('src/inject/nameMatcher.js', 'utf8'), matcherCtx);
    const NameMatcher = matcherCtx.globalThis.STVNameMatcher;
    const compiled = NameMatcher.compileNamedata('$张三=Trương Tam\n$张三丰=Trương Tam Phong');
    assert.equal(NameMatcher.replaceWithCompiled('张三丰与张三', compiled), 'Trương Tam Phong与Trương Tam');
});

test('manifest loads modules before inject.js and registers browser commands', () => {
    const manifest = JSON.parse(fs.readFileSync('manifest.json', 'utf8'));
    const scripts = manifest.content_scripts[0].js;
    const bilingualIdx = scripts.indexOf('src/inject/bilingual.js');
    const matcherIdx = scripts.indexOf('src/inject/nameMatcher.js');
    const injectIdx = scripts.indexOf('src/inject/inject.js');
    assert.ok(matcherIdx >= 0 && bilingualIdx >= 0 && injectIdx > bilingualIdx && injectIdx > matcherIdx);
    assert.equal(manifest.content_scripts[0].run_at, 'document_end');
    assert.equal(manifest.commands['toggle-translate'].suggested_key.default, 'Alt+Z');
    assert.equal(manifest.commands['force-translate'].suggested_key.default, 'Alt+A');
});

test('translateBatch deduplicates identical uncached texts in a single request', async () => {
    let sentContent = '';
    const context = vm.createContext({
        cacheRevision: 1, MAX_BATCH_CHARS: 4500, MAX_CONCURRENT_BATCHES: 4, inFlightRequests: new Map(),
        setting: {}, getCached: () => null, replaceName: text => text, SEP: '|',
        withRetry: fn => fn(),
        stvFetch: async (body) => {
            sentContent = new URLSearchParams(body).get('content');
            return sentContent.replace(/前方高能/g, 'Phía trước cao năng').replace(/泪目/g, 'Rưng rưng');
        },
        setCache: () => {}, console
    });
    vm.runInContext(extract('function splitOversizedText(', '// ── Apply translations'), context);
    const res = await context.translateBatch(['前方高能', '前方高能', '泪目', '前方高能'], 'example.test');
    assert.deepEqual(Array.from(res), ['Phía trước cao năng', 'Phía trước cao năng', 'Rưng rưng', 'Phía trước cao năng']);
    assert.equal(sentContent, '前方高能|泪目');
});
