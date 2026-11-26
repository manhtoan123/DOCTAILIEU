const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const pixivNovel = require('../src/inject/pixivNovel.js');
const thuPhongSync = require('../src/inject/thuPhongSync.js');

function createMockStorageArea(initial = {}) {
    const store = { ...initial };
    return {
        store,
        get(keys, cb) {
            const list = Array.isArray(keys) ? keys : [keys];
            const out = {};
            for (const key of list) {
                if (Object.prototype.hasOwnProperty.call(store, key)) {
                    out[key] = store[key];
                }
            }
            if (typeof cb === 'function') cb(out);
            else return Promise.resolve(out);
        },
        set(items, cb) {
            Object.assign(store, items);
            if (typeof cb === 'function') cb();
        },
        remove(keys, cb) {
            const list = Array.isArray(keys) ? keys : [keys];
            for (const key of list) delete store[key];
            if (typeof cb === 'function') cb();
        }
    };
}

test('manifest loads pixivNovel and thuPhongBridge content scripts cleanly', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
    assert.equal(manifest.version, '1.8.1');
    assert.ok(Array.isArray(manifest.permissions) && manifest.permissions.includes('alarms'));
    assert.ok(manifest.content_scripts[0].js.at(-1).endsWith('inject.js'));
    assert.deepEqual(manifest.content_scripts[1].js, ['src/inject/pixivNovel.js']);
    assert.equal(manifest.content_scripts[1].run_at, 'document_start');
    assert.deepEqual(manifest.content_scripts[2].js, ['src/inject/thuPhongBridge.js']);
    assert.ok(manifest.content_scripts[2].matches.includes('https://thu-phong-private.pages.dev/*'));
});

test('pixivNovel helpers clean markup, sanitize filenames, and detect Pixiv URLs', () => {
    const raw = '[chapter:Chương 1][newpage][[rb:青葉城西 > あおばじょうさい]][b:Nhấn] [[emphasismark:Mạnh > ﹅]] [[jumpuri:Ghi chú > https://example.com]][uploadedimage:123][pixivimage:456]';
    const cleaned = pixivNovel.cleanPixivNovelMarkup(raw);
    assert.ok(cleaned.includes('Chương 1'));
    assert.ok(cleaned.includes('青葉城西'));
    assert.ok(cleaned.includes('Nhấn'));
    assert.ok(cleaned.includes('Mạnh'));
    assert.ok(cleaned.includes('Ghi chú (https://example.com)'));
    assert.ok(!cleaned.includes('uploadedimage'));
    assert.ok(!cleaned.includes('pixivimage'));

    assert.equal(pixivNovel.buildSafeFilename({ novelId: '99', title: 'CON' }), 'CON_99.txt');
    assert.equal(pixivNovel.buildSafeFilename({ novelId: '77', title: 'A/B:C*D?' }), 'A_B_C_D__77.txt');
    assert.equal(pixivNovel.buildCopyText({ title: 'Tiêu đề', text: 'Nội dung' }), '【Tiêu đề】\n\nNội dung');
    assert.notEqual(pixivNovel.computeFingerprint('abc'), pixivNovel.computeFingerprint('abd'));
    assert.equal(pixivNovel.getNovelIdFromUrl(new URL('https://www.pixiv.net/novel/show.php?id=123456')), '123456');
    assert.equal(pixivNovel.getNovelIdFromUrl(new URL('https://www.pixiv.net/novel/series/123456')), null);
});

test('pixivNovel widget includes Sao chep file, Dich tam [Ctrl+Shift+D], and Tai ve inside data-stv-ui container', () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
        url: 'https://www.pixiv.net/novel/show.php?id=555666'
    });
    const prevDocument = global.document;
    const prevWindow = global.window;
    const prevLocation = global.location;
    global.document = dom.window.document;
    global.window = dom.window;
    global.location = dom.window.location;
    try {
        const ctrl = pixivNovel.createPixivPageController();
        ctrl.ensurePixivWidget();
        const widget = dom.window.document.getElementById(pixivNovel.WIDGET_ID);
        assert.ok(widget);
        assert.equal(widget.getAttribute('data-stv-ui'), 'true');
        const dichBtn = dom.window.document.getElementById(pixivNovel.DICH_BTN_ID);
        assert.ok(dichBtn);
        assert.match(dichBtn.textContent, /Dịch tạm \[Ctrl\+Shift\+D\]/);
        assert.ok(dom.window.document.getElementById(pixivNovel.COPY_BTN_ID));
        assert.ok(dom.window.document.getElementById(pixivNovel.DL_BTN_ID));
    } finally {
        global.document = prevDocument;
        global.window = prevWindow;
        global.location = prevLocation;
        dom.window.close();
    }
});

test('thuPhongSync initial pull merges existing STV17 names and excludes without wiping local data', async () => {
    const localArea = createMockStorageArea({
        namedata: '@张三=Trương Tam\n$李四=Lý Tứ'
    });
    const syncArea = createMockStorageArea({
        excludes: 'example.com'
    });

    const requests = [];
    let serverNames = '$王五=Vương Ngũ';
    let serverNameRev = 1;
    let serverDomains = ['pixiv.net'];
    let serverExRev = 1;

    const mockFetch = async (url, init = {}) => {
        requests.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
        if ((init.method || 'GET') === 'GET') {
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    ok: true,
                    namedata: serverNames,
                    nameRevision: serverNameRev,
                    excludeDomains: serverDomains,
                    excludesRevision: serverExRev
                })
            };
        }
        const body = JSON.parse(init.body);
        if (body.action === 'upsertNames') {
            serverNames = `${serverNames}\n${body.namedata}`;
            serverNameRev++;
            return {
                ok: true,
                status: 200,
                json: async () => ({ ok: true, namedata: serverNames, nameRevision: serverNameRev })
            };
        }
        if (body.action === 'replaceExcludes') {
            serverDomains = body.domains;
            serverExRev++;
            return {
                ok: true,
                status: 200,
                json: async () => ({ ok: true, excludeDomains: serverDomains, excludesRevision: serverExRev })
            };
        }
        throw new Error('Unexpected action ' + body.action);
    };

    const res = await thuPhongSync.pullFromThuPhong({
        storageArea: localArea,
        syncStorageArea: syncArea,
        fetchImpl: mockFetch,
        origin: 'https://thu-phong-private.pages.dev'
    });

    assert.equal(res.ok, true);
    assert.equal(res.pushedToRemote, true);
    assert.ok(localArea.store.namedata.includes('@张三=Trương Tam'));
    assert.ok(localArea.store.namedata.includes('$王五=Vương Ngũ'));
    assert.ok(syncArea.store.excludes.includes('example.com'));
    assert.ok(syncArea.store.excludes.includes('pixiv.net'));
    assert.equal(thuPhongSync.isSuppressedNameChange(localArea.store.namedata), true);
    assert.equal(thuPhongSync.isSuppressedNameChange('$陈六=Trần Lục'), false);
    assert.equal(thuPhongSync.isSuppressedExcludesChange(syncArea.store.excludes), true);
});

test('thuPhongSync resolves 409 name push conflict by merging remote and local', async () => {
    const localArea = createMockStorageArea({
        namedata: '$林动=Lâm Động',
        thuPhongSyncState: { nameRevision: 1 }
    });
    const syncArea = createMockStorageArea();
    let calls = 0;

    const mockFetch = async (_url, init) => {
        calls++;
        const body = JSON.parse(init.body);
        if (calls === 1) {
            return {
                ok: false,
                status: 409,
                json: async () => ({
                    error: 'conflict',
                    namedata: '$炎帝=Viêm Đế',
                    nameRevision: 2
                })
            };
        }
        assert.equal(body.action, 'replaceNames');
        assert.equal(body.baseNameRevision, 2);
        assert.ok(body.namedata.includes('$炎帝=Viêm Đế'));
        assert.ok(body.namedata.includes('$林动=Lâm Động'));
        return {
            ok: true,
            status: 200,
            json: async () => ({ ok: true, namedata: body.namedata, nameRevision: 3 })
        };
    };

    const res = await thuPhongSync.pushNamesToThuPhong({
        storageArea: localArea,
        syncStorageArea: syncArea,
        fetchImpl: mockFetch,
        force: true
    });
    assert.equal(res.ok, true);
    assert.equal(res.nameRevision, 3);
    assert.ok(localArea.store.namedata.includes('$炎帝=Viêm Đế'));
    assert.ok(localArea.store.namedata.includes('$林动=Lâm Động'));
});

test('thuPhongSync update check compares semver and manages handoffs', async () => {
    const localArea = createMockStorageArea();
    const syncArea = createMockStorageArea();
    const res = await thuPhongSync.checkForExtensionUpdate({
        storageArea: localArea,
        syncStorageArea: syncArea,
        currentVersion: '1.8.0',
        fetchImpl: async () => ({
            ok: true,
            status: 200,
            json: async () => ({
                version: 1,
                release: { version: '1.8.1', sha256: 'a'.repeat(64), bytes: 1024 }
            })
        })
    });
    assert.equal(res.hasUpdate, true);
    assert.equal(res.release.version, '1.8.1');

    const artwork = { id: 'cover', url: 'https://i.pximg.net/novel-cover-master/img/sample.jpg', kind: 'cover' };
    const sent = await thuPhongSync.sendToDichTam({
        text: '测试文本',
        title: 'Tiêu đề',
        sourceUrl: 'https://www.pixiv.net/novel/show.php?id=1',
        images: [artwork]
    }, { storageArea: localArea, syncStorageArea: syncArea });
    assert.equal(sent.ok, true);

    const first = await thuPhongSync.takePendingHandoff(sent.id, localArea);
    assert.equal(first.text, '测试文本');
    assert.deepEqual(first.images, [artwork]);
    const second = await thuPhongSync.takePendingHandoff(sent.id, localArea);
    assert.equal(second, null);
});

test('thuPhongSync handleWebFetch & handleWebSource support Pixiv, ixdzs8 clist/HTML, and HTTP 403 error', async () => {
    const pixivRes = await thuPhongSync.handleWebFetch('https://www.pixiv.net/novel/show.php?id=333', {
        fetchImpl: async () => ({
            ok: true,
            status: 200,
            url: 'https://www.pixiv.net/ajax/novel/333?lang=zh',
            headers: new Headers({ 'Content-Type': 'application/json' }),
            arrayBuffer: async () => new TextEncoder().encode(JSON.stringify({
                error: false,
                body: { title: 'Chuyện ngắn', content: '[chapter:Phần 1]Xin chào[[rb:世界 > せかい]]' }
            })).buffer
        })
    });
    assert.equal(pixivRes.ok, true);
    assert.match(pixivRes.text, /【Chuyện ngắn】/);
    assert.match(pixivRes.text, /Xin chào世界/);

    const ixdzsRes = await thuPhongSync.handleWebSource('toc', 'https://ixdzs8.com/read/603821/', {
        fetchImpl: async () => ({
            ok: true,
            status: 200,
            url: 'https://ixdzs8.com/novel/clist/',
            headers: new Headers({ 'Content-Type': 'application/json' }),
            arrayBuffer: async () => new TextEncoder().encode(JSON.stringify({
                data: [
                    { ctype: '1', ordernum: '0', title: 'Quyển 1' },
                    { ctype: '0', ordernum: '1', title: 'Chương 1' },
                    { ctype: '0', ordernum: '2', title: 'Chương 2' }
                ]
            })).buffer
        })
    });
    assert.equal(ixdzsRes.ok, true);
    assert.equal(ixdzsRes.chapters.length, 2);
    assert.equal(ixdzsRes.chapters[1].url, 'https://ixdzs8.com/read/603821/p2.html');

    const blockedRes = await thuPhongSync.handleWebFetch('https://ixdzs8.com/read/603821/p1.html', {
        fetchImpl: async () => ({
            ok: false,
            status: 403,
            url: 'https://ixdzs8.com/read/603821/p1.html',
            headers: new Headers(),
            arrayBuffer: async () => new ArrayBuffer(0)
        })
    });
    assert.equal(blockedRes.ok, false);
    assert.equal(blockedRes.status, 403);
    assert.match(blockedRes.message, /403/);
});

test('thuPhongBridge exchanges postMessage handshakes and background commands', async () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
        url: 'https://thu-phong-private.pages.dev/dich-tam?handoff=h-1'
    });
    const sentBg = [];
    const posted = [];
    const origPost = dom.window.postMessage.bind(dom.window);
    dom.window.postMessage = (msg, targetOrigin) => {
        posted.push(msg);
        origPost(msg, targetOrigin);
    };

    const chromeMock = {
        runtime: {
            getManifest: () => ({ version: '1.8.0' }),
            sendMessage: (msg, cb) => {
                sentBg.push(msg);
                if (msg.action === 'stvTakeDichTamHandoff') {
                    cb?.({ ok: true, handoff: { id: 'h-1', text: '测试内容', title: 'Pixiv 1' } });
                } else {
                    cb?.({ ok: true });
                }
            },
            onMessage: { addListener: () => {} }
        }
    };

    const bridgeSource = fs.readFileSync(path.join(ROOT, 'src/inject/thuPhongBridge.js'), 'utf8');
    const context = vm.createContext({
        window: dom.window,
        chrome: chromeMock,
        self: dom.window
    });
    dom.window.chrome = chromeMock;
    vm.runInContext(bridgeSource, context);

    assert.ok(posted.some((m) => m.source === 'stv17-extension' && m.type === 'stv17-hello' && m.version === '1.8.0'));

    dom.window.dispatchEvent(new dom.window.MessageEvent('message', {
        source: dom.window,
        origin: 'https://thu-phong-private.pages.dev',
        data: { source: 'thu-phong-web', type: 'stv17-ping' }
    }));
    assert.ok(posted.some((m) => m.source === 'stv17-extension' && m.type === 'stv17-version'));

    dom.window.dispatchEvent(new dom.window.MessageEvent('message', {
        source: dom.window,
        origin: 'https://thu-phong-private.pages.dev',
        data: { source: 'thu-phong-web', type: 'stv17-dich-tam-ready', handoff: 'h-1' }
    }));
    assert.ok(posted.some((m) => m.source === 'stv17-extension' && m.type === 'stv17-import-text' && m.text === '测试内容'));

    dom.window.dispatchEvent(new dom.window.MessageEvent('message', {
        source: dom.window,
        origin: 'https://thu-phong-private.pages.dev',
        data: { source: 'thu-phong-web', type: 'stv17-pack-updated', mode: 'upsert', entries: [{ key: '新', value: 'Mới' }] }
    }));
    assert.ok(sentBg.some((m) => m.action === 'stvApplyRemotePack'));
    dom.window.close();
});

test('thuPhongSync pullFromThuPhong preserves local names and remote hash when POST fails (403/500)', async () => {
    const localArea = createMockStorageArea({ namedata: '旧=Cũ\n' });
    const syncArea = createMockStorageArea({});
    const oldHash = await thuPhongSync.canonicalNamedataHash('旧=Cũ');

    const initial = await thuPhongSync.pullFromThuPhong({
        force: true,
        storageArea: localArea,
        syncStorageArea: syncArea,
        fetchImpl: async () => ({
            ok: true,
            status: 200,
            async json() {
                return {
                    ok: true,
                    namedata: '旧=Cũ',
                    nameRevision: 1,
                    nameHash: oldHash,
                    excludes: '',
                    excludesRevision: 1,
                    excludesHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
                };
            }
        })
    });
    assert.equal(initial.ok, true);

    await localArea.set({ [thuPhongSync.STORAGE_KEYS.NAMEDATA]: '旧=Cũ\n新=Mới' });
    let postAttempted = 0;
    await assert.rejects(
        () => thuPhongSync.pullFromThuPhong({
            force: true,
            storageArea: localArea,
            syncStorageArea: syncArea,
            fetchImpl: async (_url, init = {}) => {
                if ((init.method || 'GET').toUpperCase() === 'POST') {
                    postAttempted += 1;
                    return {
                        ok: false,
                        status: 403,
                        async json() { return { error: 'Forbidden' }; }
                    };
                }
                return {
                    ok: true,
                    status: 200,
                    async json() {
                        return {
                            ok: true,
                            namedata: '旧=Cũ',
                            nameRevision: 1,
                            nameHash: oldHash,
                            excludes: '',
                            excludesRevision: 1,
                            excludesHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
                        };
                    }
                };
            }
        }),
        /HTTP 403/
    );
    assert.equal(postAttempted, 1);
    const localSnapshot = await localArea.get([
        thuPhongSync.STORAGE_KEYS.NAMEDATA,
        thuPhongSync.STORAGE_KEYS.SYNC_STATE
    ]);
    assert.match(localSnapshot.namedata, /新=Mới/);
    assert.equal(localSnapshot[thuPhongSync.STORAGE_KEYS.SYNC_STATE].lastRemoteNameHash, oldHash);

    let pushedNamedata = '';
    const recoveredPull = await thuPhongSync.pullFromThuPhong({
        force: true,
        storageArea: localArea,
        syncStorageArea: syncArea,
        fetchImpl: async (_url, init = {}) => {
            if ((init.method || 'GET').toUpperCase() === 'POST') {
                const body = JSON.parse(init.body);
                pushedNamedata = body.namedata;
                return {
                    ok: true,
                    status: 200,
                    async json() {
                        return {
                            ok: true,
                            namedata: '旧=Cũ\n新=Mới',
                            nameRevision: 2,
                        };
                    }
                };
            }
            return {
                ok: true,
                status: 200,
                async json() {
                    return {
                        ok: true,
                        namedata: '旧=Cũ',
                        nameRevision: 1,
                        nameHash: oldHash,
                        excludes: '',
                        excludesRevision: 1,
                        excludesHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
                    };
                }
            };
        }
    });
    assert.equal(recoveredPull.ok, true);
    assert.match(pushedNamedata, /新=Mới/);
    const afterRecovery = await localArea.get([thuPhongSync.STORAGE_KEYS.NAMEDATA]);
    assert.match(afterRecovery.namedata, /旧=Cũ/);
    assert.match(afterRecovery.namedata, /新=Mới/);
});

test('thuPhongSync pushNamesToThuPhong uses upsertNames when no prior revision is known and applyRemotePackUpdate does not fabricate remote hash', async () => {
    const freshLocal = createMockStorageArea({ namedata: 'LocalOne=Một' });
    const freshSync = createMockStorageArea({});
    let capturedBody = null;

    const pushRes = await thuPhongSync.pushNamesToThuPhong({
        force: true,
        storageArea: freshLocal,
        syncStorageArea: freshSync,
        fetchImpl: async (_url, init = {}) => {
            capturedBody = JSON.parse(init.body);
            return {
                ok: true,
                status: 200,
                async json() {
                    return {
                        ok: true,
                        nameRevision: 4,
                        namedata: 'CloudOld=Cũ\nLocalOne=Một',
                    };
                }
            };
        }
    });
    assert.equal(pushRes.ok, true);
    assert.equal(capturedBody.action, 'upsertNames');
    assert.equal(capturedBody.baseNameRevision, undefined);
    const freshSaved = await freshLocal.get([thuPhongSync.STORAGE_KEYS.NAMEDATA]);
    assert.match(freshSaved.namedata, /CloudOld=Cũ/);
    assert.match(freshSaved.namedata, /LocalOne=Một/);

    const oldHash = await thuPhongSync.canonicalNamedataHash('旧=Cũ');
    const localWithRemote = createMockStorageArea({
        namedata: '旧=Cũ',
        [thuPhongSync.STORAGE_KEYS.SYNC_STATE]: {
            nameRevision: 1,
            excludesRevision: 1,
            lastRemoteNameHash: oldHash,
        }
    });
    await thuPhongSync.applyRemotePackUpdate(
        { mode: 'upsert', entries: [{ key: '新', value: 'Mới' }] },
        { storageArea: localWithRemote, syncStorageArea: createMockStorageArea({}) }
    );
    const afterApply = await localWithRemote.get([thuPhongSync.STORAGE_KEYS.SYNC_STATE]);
    assert.equal(afterApply[thuPhongSync.STORAGE_KEYS.SYNC_STATE].lastRemoteNameHash, oldHash);

    let reconciledOnPull = false;
    const pullRes = await thuPhongSync.pullFromThuPhong({
        force: true,
        storageArea: localWithRemote,
        syncStorageArea: createMockStorageArea({}),
        fetchImpl: async (_url, init = {}) => {
            if ((init.method || 'GET').toUpperCase() === 'POST') {
                reconciledOnPull = true;
                return {
                    ok: true,
                    status: 200,
                    async json() { return { ok: true, namedata: '旧=Cũ\n新=Mới', nameRevision: 2 }; }
                };
            }
            return {
                ok: true,
                status: 200,
                async json() {
                    return {
                        ok: true,
                        namedata: '旧=Cũ',
                        nameRevision: 1,
                        nameHash: oldHash,
                        excludes: '',
                        excludesRevision: 1,
                        excludesHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
                    };
                }
            };
        }
    });
    assert.equal(pullRes.ok, true);
    assert.equal(reconciledOnPull, true);
});

test('popup.js destructures getLocal and setLocal cleanly from STVStorage for pixivUseLocalHelper', () => {
    const popupSrc = fs.readFileSync(path.join(ROOT, 'src/browser_action/popup.js'), 'utf8');
    assert.match(popupSrc, /const\s*\{[^}]*\bgetLocal\b[^}]*\bsetLocal\b[^}]*\}\s*=\s*window\.STVStorage\b/);
});

test('pixivNovel compact mobile viewport renders collapsible STV widget and extracts Pixiv images cleanly', async () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
        url: 'https://www.pixiv.net/novel/show.php?id=998877'
    });
    Object.defineProperty(dom.window, 'innerWidth', { value: 390, configurable: true });
    dom.window.matchMedia = () => ({ matches: true, media: '(pointer: coarse)', addEventListener() {}, removeEventListener() {} });

    const prevDocument = global.document;
    const prevWindow = global.window;
    const prevLocation = global.location;
    global.document = dom.window.document;
    global.window = dom.window;
    global.location = dom.window.location;
    try {
        assert.equal(pixivNovel.isCompactViewport(), true);
        const ctrl = pixivNovel.createPixivPageController();
        ctrl.ensurePixivWidget();
        const widget = dom.window.document.getElementById(pixivNovel.WIDGET_ID);
        const toggleBtn = dom.window.document.getElementById(pixivNovel.TOGGLE_BTN_ID);
        const menu = dom.window.document.getElementById(pixivNovel.MENU_ID);
        const dichBtn = dom.window.document.getElementById(pixivNovel.DICH_BTN_ID);
        assert.ok(widget && toggleBtn && menu && dichBtn);
        assert.equal(toggleBtn.style.width, '48px');
        assert.equal(dichBtn.style.minHeight, '48px');
        assert.equal(widget.getAttribute('data-collapsed'), 'true');
        assert.equal(menu.style.display, 'none');
        assert.equal(dichBtn.textContent.trim(), 'Dịch tạm');
        assert.doesNotMatch(dichBtn.textContent, /Ctrl\+Shift\+D/);

        toggleBtn.click();
        assert.equal(widget.getAttribute('data-collapsed'), 'false');
        assert.equal(menu.style.display, 'flex');

        dom.window.document.body.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true }));
        assert.equal(widget.getAttribute('data-collapsed'), 'true');
        assert.equal(menu.style.display, 'none');
    } finally {
        global.document = prevDocument;
        global.window = prevWindow;
        global.location = prevLocation;
        dom.window.close();
    }

    assert.deepEqual(pixivNovel.collectPixivIllustIds('Hello\n[pixivimage:12345]\n[pixivimage:67890-3]\n[pixivimage:12345]'), ['12345', '67890']);

    const extracted = pixivNovel.extractPixivNovelWithImages(
        {
            id: '998877',
            title: 'Demo',
            userName: 'Tác giả',
            seriesNavData: { title: 'Tuyển tập' },
            coverUrl: 'https://i.pximg.net/novel-cover-master/img/2026/cover.jpg',
            textEmbeddedImages: {
                '111': { urls: { original: 'https://i.pximg.net/img-original/img/111.png' } }
            },
            content: 'Mở bài\n[uploadedimage:111]\n[pixivimage:222-2]\n[pixivimage:333]\nKết bài'
        },
        {
            '222': [
                { urls: { regular: 'https://i.pximg.net/img-master/img/222_p0.jpg' } },
                { urls: { original: 'https://i.pximg.net/img-original/img/222_p1.jpg' } }
            ],
            '333': [
                { urls: { regular: 'https://i.pximg.net/img-master/img/333_p0.jpg' } }
            ]
        }
    );
    assert.match(extracted.text, /\[\[IMG:pixiv-up-111\]\]/);
    assert.match(extracted.text, /\[\[IMG:pixiv-il-222-2\]\]/);
    assert.match(extracted.text, /\[\[IMG:pixiv-il-333-1\]\]/);
    assert.equal(extracted.images[0].id, 'pixiv-cover');
    assert.equal(extracted.images[0].kind, 'cover');
    assert.equal(extracted.images.find((i) => i.id === 'pixiv-up-111').url, 'https://i.pximg.net/img-original/img/111.png');
    assert.equal(extracted.images.find((i) => i.id === 'pixiv-il-222-2').url, 'https://i.pximg.net/img-original/img/222_p1.jpg');
    assert.equal(extracted.images.find((i) => i.id === 'pixiv-il-333-1').url, 'https://i.pximg.net/img-master/img/333_p0.jpg');

    const ignoredDefaultCover = pixivNovel.extractPixivNovelWithImages({
        coverUrl: 'https://s.pximg.net/common/images/novel/default_cover.png',
        content: 'Text only'
    });
    assert.equal(ignoredDefaultCover.images.length, 0);

    const webFetchRes = await thuPhongSync.handleWebFetch('https://www.pixiv.net/novel/show.php?id=888', {
        fetchImpl: async (url) => {
            assert.match(url, /\/ajax\/novel\/888/);
            return Response.json({
                error: false,
                body: {
                    id: '888',
                    title: 'Pixiv Fetch',
                    userName: 'Author888',
                    coverUrl: 'https://i.pximg.net/novel-cover-master/img/888.jpg',
                    textEmbeddedImages: { '55': { urls: { original: 'https://i.pximg.net/img-original/img/55.png' } } },
                    content: 'Chữ đầu\n[uploadedimage:55]\nChữ cuối'
                }
            });
        }
    });
    assert.equal(webFetchRes.ok, true);
    assert.equal(webFetchRes.authorName, 'Author888');
    assert.equal(webFetchRes.images.length, 2);
    assert.match(webFetchRes.text, /\[\[IMG:pixiv-up-55\]\]/);
});
