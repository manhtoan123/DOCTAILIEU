(function (root) {
    'use strict';

    const DEFAULT_THU_PHONG_ORIGIN = 'https://thu-phong-private.pages.dev';
    const STORAGE_KEYS = Object.freeze({
        NAMEDATA: 'namedata',
        EXCLUDES: 'excludes',
        THU_PHONG_ORIGIN: 'thuPhongOrigin',
        THU_PHONG_AUTO_SYNC: 'thuPhongAutoSync',
        SYNC_STATE: 'thuPhongSyncState',
        PENDING_HANDOFFS: 'thuPhongPendingHandoffs'
    });
    const MAX_NAMEDATA_BYTES = 880 * 1024;
    const CONTROL_CHAR_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
    const MAX_TOC_CHAPTERS = 10000;
    const MAX_HANDOFFS = 8;
    const HANDOFF_TTL_MS = 5 * 60 * 1000;
    const LOCAL_HELPER_BASE = 'http://localhost:19527';

    const NAMED_ENTITIES = {
        nbsp: ' ',
        amp: '&',
        lt: '<',
        gt: '>',
        quot: '"',
        apos: "'",
        ldquo: '\u201c',
        rdquo: '\u201d',
        lsquo: '\u2018',
        rsquo: '\u2019',
        hellip: '\u2026',
        mdash: '\u2014',
        ndash: '\u2013',
        middot: '\u00b7',
        copy: '\u00a9'
    };

    const syncRuntime = {
        queue: Promise.resolve(),
        suppressedNameHash: '',
        suppressedNameUntil: 0,
        suppressedExcludesHash: '',
        suppressedExcludesUntil: 0
    };

    function getChrome() {
        return typeof root.chrome !== 'undefined' ? root.chrome : (typeof chrome !== 'undefined' ? chrome : null);
    }

    function getFetch(fetchImpl) {
        if (typeof fetchImpl === 'function') return fetchImpl;
        if (typeof root.fetch === 'function') return root.fetch.bind(root);
        if (typeof fetch === 'function') return fetch;
        throw new Error('Trình duyệt không hỗ trợ fetch API.');
    }

    function normalizeThuPhongOrigin(raw) {
        const text = String(raw || '').trim();
        if (!text) return DEFAULT_THU_PHONG_ORIGIN;
        try {
            const parsed = new URL(text);
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
                return DEFAULT_THU_PHONG_ORIGIN;
            }
            return parsed.origin.replace(/\/+$/, '');
        } catch {
            return DEFAULT_THU_PHONG_ORIGIN;
        }
    }

    function parseSemver(raw) {
        const clean = String(raw || '').trim().replace(/^v/i, '');
        const match = /^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/.exec(clean);
        if (!match) return null;
        return {
            major: Number(match[1]),
            minor: Number(match[2]),
            patch: Number(match[3]),
            pre: match[4] || ''
        };
    }

    function compareVersions(a, b) {
        const pa = parseSemver(a);
        const pb = parseSemver(b);
        if (!pa || !pb) return String(a || '').localeCompare(String(b || ''));
        if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
        if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
        if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
        if (pa.pre === pb.pre) return 0;
        if (!pa.pre) return 1;
        if (!pb.pre) return -1;
        return pa.pre.localeCompare(pb.pre);
    }

    function computeTextHash(text) {
        const str = String(text || '');
        let h1 = 0x811c9dc5;
        let h2 = 5381;
        for (let i = 0; i < str.length; i++) {
            const ch = str.charCodeAt(i);
            h1 ^= ch;
            h1 = Math.imul(h1, 0x01000193);
            h2 = ((h2 << 5) + h2) ^ ch;
        }
        return `${str.length}:${(h1 >>> 0).toString(16)}:${(h2 >>> 0).toString(16)}`;
    }

    function parseNamedataEntries(rawText) {
        const map = new Map();
        const prefixMap = new Map();
        const clean = String(rawText || '').replace(/^\uFEFF/, '');
        for (const rawLine of clean.split(/\r?\n/)) {
            const trimmed = rawLine.trim();
            if (!trimmed || trimmed === '"' || trimmed === "'" || trimmed.startsWith('#')) continue;
            const eq = trimmed.indexOf('=');
            if (eq < 1) continue;
            const rawKey = trimmed.slice(0, eq).trim();
            const prefix = rawKey.startsWith('@') ? '@' : '$';
            const key = rawKey.replace(/^[\$@]+/, '').trim();
            const value = trimmed.slice(eq + 1).trim();
            if (
                !key ||
                key.startsWith('#') ||
                !value ||
                key.length > 256 ||
                value.length > 4096 ||
                /[\r\n=]/.test(key) ||
                /[\r\n]/.test(value) ||
                CONTROL_CHAR_RE.test(key) ||
                CONTROL_CHAR_RE.test(value)
            ) {
                continue;
            }
            map.set(key, value);
            if (!prefixMap.has(key) || prefix === '@') {
                prefixMap.set(key, prefix);
            }
        }
        return { map, prefixMap };
    }

    function serializeNamedataMap(map, prefixMap) {
        const lines = [];
        for (const [key, value] of map.entries()) {
            const prefix = prefixMap && prefixMap.get(key) === '@' ? '@' : '$';
            lines.push(`${prefix}${key}=${value}`);
        }
        return lines.join('\n');
    }

    function serializeCanonicalNamedata(rawText) {
        const parsed = parseNamedataEntries(rawText);
        const lines = [];
        for (const [key, value] of parsed.map.entries()) {
            lines.push(`$${key}=${value}`);
        }
        return lines.join('\n');
    }

    function canonicalNamedataHash(rawText) {
        const parsed = parseNamedataEntries(rawText);
        const sorted = [...parsed.map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
        return computeTextHash(sorted.map(([k, v]) => `${k}=${v}`).join('\n'));
    }

    function mergeLocalAndRemoteNamedata(localText, remoteText, prefer = 'remote') {
        const localParsed = parseNamedataEntries(localText);
        const remoteParsed = parseNamedataEntries(remoteText);
        const mergedMap = new Map();
        const mergedPrefix = new Map();

        if (prefer === 'local') {
            for (const [k, v] of remoteParsed.map.entries()) {
                mergedMap.set(k, v);
                mergedPrefix.set(k, localParsed.prefixMap.get(k) || '$');
            }
            for (const [k, v] of localParsed.map.entries()) {
                mergedMap.set(k, v);
                mergedPrefix.set(k, localParsed.prefixMap.get(k) || '$');
            }
        } else {
            for (const [k, v] of localParsed.map.entries()) {
                mergedMap.set(k, v);
                mergedPrefix.set(k, localParsed.prefixMap.get(k) || '$');
            }
            for (const [k, v] of remoteParsed.map.entries()) {
                mergedMap.set(k, v);
                mergedPrefix.set(k, localParsed.prefixMap.get(k) || '$');
            }
        }

        const missingOnRemote = new Map();
        for (const [k, v] of mergedMap.entries()) {
            if (!remoteParsed.map.has(k) || remoteParsed.map.get(k) !== v) {
                missingOnRemote.set(k, v);
            }
        }

        return {
            text: serializeNamedataMap(mergedMap, mergedPrefix),
            canonicalText: serializeCanonicalNamedata(serializeNamedataMap(mergedMap, mergedPrefix)),
            missingOnRemoteCount: missingOnRemote.size,
            missingOnRemoteText: serializeNamedataMap(missingOnRemote)
        };
    }

    function applyRemotePackUpdateToLocalText(localText, payload) {
        const localParsed = parseNamedataEntries(localText);
        if (payload && payload.mode === 'upsert' && Array.isArray(payload.entries) && payload.entries.length > 0) {
            for (const item of payload.entries) {
                if (!item || typeof item.key !== 'string' || typeof item.value !== 'string') continue;
                const key = item.key.replace(/^[\$@]+/, '').trim();
                const value = item.value.trim();
                if (!key || !value) continue;
                localParsed.map.set(key, value);
                if (!localParsed.prefixMap.has(key)) localParsed.prefixMap.set(key, '$');
            }
            return serializeNamedataMap(localParsed.map, localParsed.prefixMap);
        }
        const remoteParsed = parseNamedataEntries(typeof payload?.namedata === 'string' ? payload.namedata : '');
        const prefixMap = new Map();
        for (const key of remoteParsed.map.keys()) {
            prefixMap.set(key, localParsed.prefixMap.get(key) === '@' ? '@' : '$');
        }
        return serializeNamedataMap(remoteParsed.map, prefixMap);
    }

    function normalizeExcludeDomain(raw) {
        let entry = String(raw || '').trim();
        if (!entry || entry.startsWith('#')) return '';
        if (/^https?:\/\//i.test(entry)) {
            try {
                entry = new URL(entry).hostname || '';
            } catch {
                return '';
            }
        }
        entry = entry
            .replace(/^\*\./, '')
            .replace(/^www\./i, '')
            .replace(/:\d+$/, '')
            .split('/')[0]
            .split('?')[0]
            .split('#')[0]
            .trim()
            .toLowerCase()
            .replace(/^www\./, '');
        if (!entry || /[\s\\/?#:]/.test(entry) || entry.length > 256) return '';
        return entry;
    }

    function parseExcludeDomains(rawText) {
        const seen = new Set();
        const domains = [];
        const lines = Array.isArray(rawText) ? rawText : String(rawText || '').split(/\r?\n/);
        for (const line of lines) {
            const domain = normalizeExcludeDomain(line);
            if (!domain || seen.has(domain)) continue;
            seen.add(domain);
            domains.push(domain);
            if (domains.length >= 2000) break;
        }
        return domains;
    }

    function formatExcludeDomains(domains) {
        return parseExcludeDomains(domains).join('\n');
    }

    function canonicalExcludesHash(rawText) {
        return computeTextHash(parseExcludeDomains(rawText).sort().join('\n'));
    }

    function storageGet(storageArea, keys) {
        return new Promise((resolve) => {
            if (!storageArea || typeof storageArea.get !== 'function') {
                resolve({});
                return;
            }
            storageArea.get(keys, (items) => {
                resolve(items || {});
            });
        });
    }

    function storageSet(storageArea, items) {
        return new Promise((resolve, reject) => {
            if (!storageArea || typeof storageArea.set !== 'function') {
                resolve();
                return;
            }
            storageArea.set(items, () => {
                const c = getChrome();
                if (c?.runtime?.lastError) {
                    reject(new Error(c.runtime.lastError.message));
                    return;
                }
                resolve();
            });
        });
    }

    function defaultStorageArea(overrideArea) {
        if (overrideArea) return overrideArea;
        return getChrome()?.storage?.local || null;
    }

    function defaultSyncStorageArea(options = {}) {
        if (options.syncStorageArea) return options.syncStorageArea;
        if (options.storageArea) return options.storageArea;
        return getChrome()?.storage?.sync || getChrome()?.storage?.local || null;
    }

    async function readSyncState(optionsOrArea) {
        const opts = (optionsOrArea && (optionsOrArea.storageArea || optionsOrArea.syncStorageArea))
            ? optionsOrArea
            : { storageArea: optionsOrArea };
        const localArea = defaultStorageArea(opts.storageArea);
        const syncArea = defaultSyncStorageArea(opts);
        const [localItems, syncItems] = await Promise.all([
            storageGet(localArea, [
                STORAGE_KEYS.NAMEDATA,
                STORAGE_KEYS.EXCLUDES,
                STORAGE_KEYS.THU_PHONG_ORIGIN,
                STORAGE_KEYS.THU_PHONG_AUTO_SYNC,
                STORAGE_KEYS.SYNC_STATE
            ]),
            syncArea && syncArea !== localArea
                ? storageGet(syncArea, [
                    STORAGE_KEYS.EXCLUDES,
                    STORAGE_KEYS.THU_PHONG_ORIGIN,
                    STORAGE_KEYS.THU_PHONG_AUTO_SYNC
                ])
                : Promise.resolve({})
        ]);
        const state = localItems[STORAGE_KEYS.SYNC_STATE] && typeof localItems[STORAGE_KEYS.SYNC_STATE] === 'object'
            ? { ...localItems[STORAGE_KEYS.SYNC_STATE] }
            : {};
        const excludes = typeof syncItems[STORAGE_KEYS.EXCLUDES] === 'string'
            ? syncItems[STORAGE_KEYS.EXCLUDES]
            : (typeof localItems[STORAGE_KEYS.EXCLUDES] === 'string' ? localItems[STORAGE_KEYS.EXCLUDES] : '');
        const rawOrigin = syncItems[STORAGE_KEYS.THU_PHONG_ORIGIN] ?? localItems[STORAGE_KEYS.THU_PHONG_ORIGIN] ?? state.origin;
        const rawAutoSync = syncItems[STORAGE_KEYS.THU_PHONG_AUTO_SYNC] ?? localItems[STORAGE_KEYS.THU_PHONG_AUTO_SYNC];
        return {
            namedata: typeof localItems[STORAGE_KEYS.NAMEDATA] === 'string' ? localItems[STORAGE_KEYS.NAMEDATA] : '',
            excludes,
            origin: normalizeThuPhongOrigin(rawOrigin),
            autoSync: rawAutoSync !== false && rawAutoSync !== 'false',
            state,
            localArea,
            syncArea
        };
    }

    async function writeSyncState(storageArea, patch) {
        const area = defaultStorageArea(storageArea);
        const items = await storageGet(area, [STORAGE_KEYS.SYNC_STATE]);
        const prev = items[STORAGE_KEYS.SYNC_STATE] && typeof items[STORAGE_KEYS.SYNC_STATE] === 'object'
            ? items[STORAGE_KEYS.SYNC_STATE]
            : {};
        const next = { ...prev, ...patch };
        await storageSet(area, { [STORAGE_KEYS.SYNC_STATE]: next });
        return next;
    }

    function enqueueSyncTask(fn) {
        const run = syncRuntime.queue.then(fn, fn);
        syncRuntime.queue = run.catch(() => {});
        return run;
    }

    function markSuppressedNameWrite(rawText) {
        syncRuntime.suppressedNameHash = canonicalNamedataHash(rawText);
        syncRuntime.suppressedNameUntil = Date.now() + 5000;
    }

    function markSuppressedExcludesWrite(rawText) {
        syncRuntime.suppressedExcludesHash = canonicalExcludesHash(rawText);
        syncRuntime.suppressedExcludesUntil = Date.now() + 5000;
    }

    function isSuppressedNameChange(newValue) {
        if (!syncRuntime.suppressedNameHash) return false;
        if (Date.now() > syncRuntime.suppressedNameUntil) {
            syncRuntime.suppressedNameHash = '';
            return false;
        }
        return canonicalNamedataHash(newValue) === syncRuntime.suppressedNameHash;
    }

    function isSuppressedExcludesChange(newValue) {
        if (!syncRuntime.suppressedExcludesHash) return false;
        if (Date.now() > syncRuntime.suppressedExcludesUntil) {
            syncRuntime.suppressedExcludesHash = '';
            return false;
        }
        return canonicalExcludesHash(newValue) === syncRuntime.suppressedExcludesHash;
    }

    function notifyThuPhongTabsSynced(origin, kind = 'all') {
        const c = getChrome();
        if (!c?.tabs?.query || !c?.tabs?.sendMessage) return;
        const patterns = [
            `${normalizeThuPhongOrigin(origin)}/*`,
            'https://thu-phong-private.pages.dev/*',
            'http://127.0.0.1/*',
            'http://localhost/*'
        ];
        try {
            c.tabs.query({ url: [...new Set(patterns)] }, (tabs) => {
                if (!Array.isArray(tabs)) return;
                for (const tab of tabs) {
                    if (tab && typeof tab.id === 'number') {
                        c.tabs.sendMessage(tab.id, { action: 'stvThuPhongSynced', kind }, () => {
                            void c.runtime?.lastError;
                        });
                    }
                }
            });
        } catch {
            // Ignore in test environments without full chrome.tabs support.
        }
    }

    function getCurrentExtensionVersion(overrideVersion) {
        if (overrideVersion) return String(overrideVersion);
        try {
            const manifest = getChrome()?.runtime?.getManifest?.();
            if (manifest?.version) return String(manifest.version);
        } catch {
            // Ignore
        }
        return '1.8.1';
    }

    function updateExtensionBadge(hasUpdate) {
        const c = getChrome();
        if (!c?.action?.setBadgeText) return;
        try {
            c.action.setBadgeText({ text: hasUpdate ? 'NEW' : '' });
            if (hasUpdate && c.action.setBadgeBackgroundColor) {
                c.action.setBadgeBackgroundColor({ color: '#16a34a' });
            }
        } catch {
            // Ignore
        }
    }

    function extractConflictNamedata(conflict) {
        if (typeof conflict?.namedata === 'string') return conflict.namedata;
        if (typeof conflict?.currentNamedata === 'string') return conflict.currentNamedata;
        return '';
    }

    function extractConflictDomains(conflict) {
        if (Array.isArray(conflict?.excludeDomains)) return conflict.excludeDomains;
        if (Array.isArray(conflict?.domains)) return conflict.domains;
        if (Array.isArray(conflict?.currentDomains)) return conflict.currentDomains;
        if (typeof conflict?.excludes === 'string') return parseExcludeDomains(conflict.excludes);
        return [];
    }

    async function pullFromThuPhong(options = {}) {
        return enqueueSyncTask(async () => {
            const loaded = await readSyncState(options);
            const area = loaded.localArea;
            const syncArea = loaded.syncArea;
            const fetchFn = getFetch(options.fetchImpl);
            const origin = normalizeThuPhongOrigin(options.origin || loaded.origin);
            const state = loaded.state || {};

            const response = await fetchFn(`${origin}/api/stv17/sync`, {
                method: 'GET',
                cache: 'no-store',
                headers: { Accept: 'application/json' }
            });
            if (!response.ok) {
                const msg = `Đồng bộ Thư Phòng thất bại (HTTP ${response.status}).`;
                await writeSyncState(area, { origin, lastError: msg });
                throw new Error(msg);
            }
            const remote = await response.json();
            if (!remote || !remote.ok) {
                const msg = remote?.error || 'Dữ liệu đồng bộ Thư Phòng không hợp lệ.';
                await writeSyncState(area, { origin, lastError: msg });
                throw new Error(msg);
            }

            let finalNamedata = loaded.namedata;
            let finalNameRev = Number.isFinite(remote.nameRevision) ? remote.nameRevision : 0;
            let finalExcludes = loaded.excludes;
            let finalExRev = Number.isFinite(remote.excludesRevision) ? remote.excludesRevision : 0;
            let pushedToRemote = false;

            const remoteNamedata = typeof remote.namedata === 'string' ? remote.namedata : '';
            const remoteNameHash = canonicalNamedataHash(remoteNamedata);
            const localNameHash = canonicalNamedataHash(loaded.namedata);
            const remoteNameChanged = !state.lastRemoteNameHash || remoteNameHash !== state.lastRemoteNameHash;
            const previousLocalNameHash = state.lastLocalNameHash || state.lastRemoteNameHash;
            const localNameChanged = Boolean(previousLocalNameHash && localNameHash !== previousLocalNameHash);

            let confirmedRemoteNameHash = remoteNameHash;
            let confirmedLocalNameHash = localNameHash;
            let namePushFailed = false;
            let pushErrorMessage = '';

            if (remoteNameHash === localNameHash) {
                confirmedRemoteNameHash = remoteNameHash;
                confirmedLocalNameHash = remoteNameHash;
            } else if (!state.lastRemoteNameHash) {
                const merged = mergeLocalAndRemoteNamedata(loaded.namedata, remoteNamedata, 'remote');
                finalNamedata = merged.text;
                if (merged.missingOnRemoteCount > 0) {
                    const pushRes = await fetchFn(`${origin}/api/stv17/sync`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            action: 'upsertNames',
                            namedata: merged.missingOnRemoteText,
                            baseNameRevision: finalNameRev
                        })
                    });
                    if (pushRes.ok) {
                        const pushJson = await pushRes.json();
                        if (Number.isFinite(pushJson.nameRevision)) finalNameRev = pushJson.nameRevision;
                        if (typeof pushJson.namedata === 'string') {
                            finalNamedata = applyRemotePackUpdateToLocalText(finalNamedata, {
                                mode: 'replace',
                                namedata: pushJson.namedata
                            });
                        }
                        const syncedHash = canonicalNamedataHash(finalNamedata);
                        confirmedRemoteNameHash = syncedHash;
                        confirmedLocalNameHash = syncedHash;
                        pushedToRemote = true;
                    } else {
                        namePushFailed = true;
                        pushErrorMessage = pushRes.status === 413
                            ? 'Tập Name STV17 vượt quá giới hạn đồng bộ 880 KB.'
                            : `Đẩy Name STV17 thất bại (HTTP ${pushRes.status}).`;
                        confirmedRemoteNameHash = '';
                        confirmedLocalNameHash = '';
                    }
                } else {
                    const syncedHash = canonicalNamedataHash(finalNamedata);
                    confirmedRemoteNameHash = syncedHash;
                    confirmedLocalNameHash = syncedHash;
                }
            } else if (remoteNameChanged && localNameChanged) {
                const merged = mergeLocalAndRemoteNamedata(loaded.namedata, remoteNamedata, 'local');
                finalNamedata = merged.text;
                const pushRes = await fetchFn(`${origin}/api/stv17/sync`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        action: 'replaceNames',
                        namedata: merged.canonicalText,
                        baseNameRevision: finalNameRev
                    })
                });
                if (pushRes.ok) {
                    const pushJson = await pushRes.json();
                    if (Number.isFinite(pushJson.nameRevision)) finalNameRev = pushJson.nameRevision;
                    if (typeof pushJson.namedata === 'string') {
                        finalNamedata = applyRemotePackUpdateToLocalText(finalNamedata, {
                            mode: 'replace',
                            namedata: pushJson.namedata
                        });
                    }
                    const syncedHash = canonicalNamedataHash(finalNamedata);
                    confirmedRemoteNameHash = syncedHash;
                    confirmedLocalNameHash = syncedHash;
                    pushedToRemote = true;
                } else {
                    namePushFailed = true;
                    pushErrorMessage = pushRes.status === 413
                        ? 'Tập Name STV17 vượt quá giới hạn đồng bộ 880 KB.'
                        : `Đẩy Name STV17 thất bại (HTTP ${pushRes.status}).`;
                    confirmedRemoteNameHash = remoteNameHash;
                    confirmedLocalNameHash = remoteNameHash;
                }
            } else if (localNameChanged) {
                const pushRes = await fetchFn(`${origin}/api/stv17/sync`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        action: 'replaceNames',
                        namedata: serializeCanonicalNamedata(loaded.namedata),
                        baseNameRevision: finalNameRev
                    })
                });
                if (pushRes.ok) {
                    const pushJson = await pushRes.json();
                    if (Number.isFinite(pushJson.nameRevision)) finalNameRev = pushJson.nameRevision;
                    if (typeof pushJson.namedata === 'string' && canonicalNamedataHash(pushJson.namedata) !== localNameHash) {
                        finalNamedata = applyRemotePackUpdateToLocalText(loaded.namedata, {
                            mode: 'replace',
                            namedata: pushJson.namedata
                        });
                    }
                    const syncedHash = canonicalNamedataHash(finalNamedata);
                    confirmedRemoteNameHash = syncedHash;
                    confirmedLocalNameHash = syncedHash;
                    pushedToRemote = true;
                } else {
                    namePushFailed = true;
                    pushErrorMessage = pushRes.status === 413
                        ? 'Tập Name STV17 vượt quá giới hạn đồng bộ 880 KB.'
                        : `Đẩy Name STV17 thất bại (HTTP ${pushRes.status}).`;
                    confirmedRemoteNameHash = remoteNameHash;
                    confirmedLocalNameHash = state.lastLocalNameHash || remoteNameHash;
                }
            } else if (remoteNameChanged && remoteNameHash !== localNameHash) {
                finalNamedata = applyRemotePackUpdateToLocalText(loaded.namedata, {
                    mode: 'replace',
                    namedata: remoteNamedata
                });
                confirmedRemoteNameHash = remoteNameHash;
                confirmedLocalNameHash = canonicalNamedataHash(finalNamedata);
            }

            const remoteExText = formatExcludeDomains(remote.excludeDomains || remote.excludes || '');
            const remoteExHash = canonicalExcludesHash(remoteExText);
            const localExHash = canonicalExcludesHash(loaded.excludes);
            const remoteExChanged = !state.lastRemoteExcludesHash || remoteExHash !== state.lastRemoteExcludesHash;
            const previousLocalExHash = state.lastLocalExcludesHash || state.lastRemoteExcludesHash;
            const localExChanged = Boolean(previousLocalExHash && localExHash !== previousLocalExHash);

            let confirmedRemoteExHash = remoteExHash;
            let confirmedLocalExHash = localExHash;
            let excludesPushFailed = false;

            if (remoteExHash === localExHash) {
                confirmedRemoteExHash = remoteExHash;
                confirmedLocalExHash = remoteExHash;
            } else if (!state.lastRemoteExcludesHash) {
                const localDomains = parseExcludeDomains(loaded.excludes);
                const remoteDomains = parseExcludeDomains(remoteExText);
                const unionDomains = [...new Set([...localDomains, ...remoteDomains])];
                finalExcludes = unionDomains.join('\n');
                if (unionDomains.length > remoteDomains.length) {
                    const pushRes = await fetchFn(`${origin}/api/stv17/sync`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            action: 'replaceExcludes',
                            domains: unionDomains,
                            baseExcludesRevision: finalExRev
                        })
                    });
                    if (pushRes.ok) {
                        const pushJson = await pushRes.json();
                        if (Number.isFinite(pushJson.excludesRevision)) finalExRev = pushJson.excludesRevision;
                        finalExcludes = formatExcludeDomains(pushJson.excludeDomains || pushJson.excludes || unionDomains);
                        const syncedExHash = canonicalExcludesHash(finalExcludes);
                        confirmedRemoteExHash = syncedExHash;
                        confirmedLocalExHash = syncedExHash;
                        pushedToRemote = true;
                    } else {
                        excludesPushFailed = true;
                        pushErrorMessage = pushErrorMessage || `Đẩy Ngoại lệ STV17 thất bại (HTTP ${pushRes.status}).`;
                        confirmedRemoteExHash = '';
                        confirmedLocalExHash = '';
                    }
                } else {
                    const syncedExHash = canonicalExcludesHash(finalExcludes);
                    confirmedRemoteExHash = syncedExHash;
                    confirmedLocalExHash = syncedExHash;
                }
            } else if (remoteExChanged && localExChanged) {
                const unionDomains = [...new Set([...parseExcludeDomains(remoteExText), ...parseExcludeDomains(loaded.excludes)])];
                finalExcludes = unionDomains.join('\n');
                const pushRes = await fetchFn(`${origin}/api/stv17/sync`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        action: 'replaceExcludes',
                        domains: unionDomains,
                        baseExcludesRevision: finalExRev
                    })
                });
                if (pushRes.ok) {
                    const pushJson = await pushRes.json();
                    if (Number.isFinite(pushJson.excludesRevision)) finalExRev = pushJson.excludesRevision;
                    finalExcludes = formatExcludeDomains(pushJson.excludeDomains || pushJson.excludes || unionDomains);
                    const syncedExHash = canonicalExcludesHash(finalExcludes);
                    confirmedRemoteExHash = syncedExHash;
                    confirmedLocalExHash = syncedExHash;
                    pushedToRemote = true;
                } else {
                    excludesPushFailed = true;
                    pushErrorMessage = pushErrorMessage || `Đẩy Ngoại lệ STV17 thất bại (HTTP ${pushRes.status}).`;
                    confirmedRemoteExHash = remoteExHash;
                    confirmedLocalExHash = remoteExHash;
                }
            } else if (localExChanged) {
                const localDomains = parseExcludeDomains(loaded.excludes);
                const pushRes = await fetchFn(`${origin}/api/stv17/sync`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        action: 'replaceExcludes',
                        domains: localDomains,
                        baseExcludesRevision: finalExRev
                    })
                });
                if (pushRes.ok) {
                    const pushJson = await pushRes.json();
                    if (Number.isFinite(pushJson.excludesRevision)) finalExRev = pushJson.excludesRevision;
                    finalExcludes = formatExcludeDomains(pushJson.excludeDomains || pushJson.excludes || localDomains);
                    const syncedExHash = canonicalExcludesHash(finalExcludes);
                    confirmedRemoteExHash = syncedExHash;
                    confirmedLocalExHash = syncedExHash;
                    pushedToRemote = true;
                } else {
                    excludesPushFailed = true;
                    pushErrorMessage = pushErrorMessage || `Đẩy Ngoại lệ STV17 thất bại (HTTP ${pushRes.status}).`;
                    confirmedRemoteExHash = remoteExHash;
                    confirmedLocalExHash = state.lastLocalExcludesHash || remoteExHash;
                }
            } else if (remoteExChanged && remoteExHash !== localExHash) {
                finalExcludes = remoteExText;
                confirmedRemoteExHash = remoteExHash;
                confirmedLocalExHash = canonicalExcludesHash(finalExcludes);
            }

            if (finalNamedata !== loaded.namedata) {
                markSuppressedNameWrite(finalNamedata);
                await storageSet(area, { [STORAGE_KEYS.NAMEDATA]: finalNamedata });
            }
            if (finalExcludes !== loaded.excludes) {
                markSuppressedExcludesWrite(finalExcludes);
                await storageSet(syncArea, { [STORAGE_KEYS.EXCLUDES]: finalExcludes });
            }

            const nextState = await writeSyncState(area, {
                origin,
                nameRevision: finalNameRev,
                excludesRevision: finalExRev,
                lastLocalNameHash: confirmedLocalNameHash,
                lastRemoteNameHash: confirmedRemoteNameHash,
                lastLocalExcludesHash: confirmedLocalExHash,
                lastRemoteExcludesHash: confirmedRemoteExHash,
                ...(namePushFailed || excludesPushFailed
                    ? { lastError: pushErrorMessage }
                    : { lastSyncedAt: Date.now(), lastError: '' })
            });

            if (pushedToRemote) {
                notifyThuPhongTabsSynced(origin, 'all');
            }

            if (namePushFailed || excludesPushFailed) {
                throw new Error(pushErrorMessage);
            }

            return {
                ok: true,
                origin,
                namedata: finalNamedata,
                excludes: finalExcludes,
                nameRevision: finalNameRev,
                excludesRevision: finalExRev,
                pushedToRemote,
                state: nextState
            };
        });
    }

    async function pushNamesToThuPhong(options = {}) {
        return enqueueSyncTask(async () => {
            const loaded = await readSyncState(options);
            const area = loaded.localArea;
            const fetchFn = getFetch(options.fetchImpl);
            const origin = normalizeThuPhongOrigin(options.origin || loaded.origin);
            let localText = typeof options.namedata === 'string' ? options.namedata : loaded.namedata;
            const hasInitialRevision = typeof loaded.state?.nameRevision === 'number';
            const action = (!hasInitialRevision || options.action === 'upsertNames')
                ? 'upsertNames'
                : 'replaceNames';

            if (!options.force && isSuppressedNameChange(localText)) {
                return { ok: true, skipped: true };
            }

            const payloadText = action === 'upsertNames' && typeof options.patchNamedata === 'string'
                ? options.patchNamedata
                : serializeCanonicalNamedata(localText);
            if (new TextEncoder().encode(payloadText).byteLength > MAX_NAMEDATA_BYTES) {
                throw new Error('Tập Name STV17 vượt quá giới hạn đồng bộ 880 KB.');
            }

            let response = await fetchFn(`${origin}/api/stv17/sync`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action,
                    namedata: payloadText,
                    baseNameRevision: hasInitialRevision ? loaded.state.nameRevision : undefined
                })
            });

            if (response.status === 409) {
                const conflict = await response.json().catch(() => ({}));
                const currentRemote = extractConflictNamedata(conflict);
                const currentRev = Number.isFinite(conflict.nameRevision) ? conflict.nameRevision : 0;
                const merged = mergeLocalAndRemoteNamedata(localText, currentRemote, 'local');
                localText = merged.text;
                markSuppressedNameWrite(localText);
                await storageSet(area, { [STORAGE_KEYS.NAMEDATA]: localText });
                response = await fetchFn(`${origin}/api/stv17/sync`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        action: 'replaceNames',
                        namedata: merged.canonicalText,
                        baseNameRevision: currentRev
                    })
                });
            }

            if (!response.ok) {
                const msg = response.status === 413
                    ? 'Tập Name STV17 vượt quá giới hạn đồng bộ 880 KB.'
                    : `Đẩy Name STV17 thất bại (HTTP ${response.status}).`;
                await writeSyncState(area, { origin, lastError: msg });
                throw new Error(msg);
            }

            const resJson = await response.json();
            const syncedRemote = typeof resJson.namedata === 'string' ? resJson.namedata : payloadText;
            const syncedRemoteHash = canonicalNamedataHash(syncedRemote);
            if ((action === 'replaceNames' || (!hasInitialRevision && typeof resJson.namedata === 'string')) && syncedRemoteHash !== canonicalNamedataHash(localText)) {
                localText = applyRemotePackUpdateToLocalText(localText, {
                    mode: 'replace',
                    namedata: syncedRemote
                });
                markSuppressedNameWrite(localText);
                await storageSet(area, { [STORAGE_KEYS.NAMEDATA]: localText });
            }

            const finalLocalHash = canonicalNamedataHash(localText);
            await writeSyncState(area, {
                origin,
                nameRevision: Number.isFinite(resJson.nameRevision) ? resJson.nameRevision : (loaded.state?.nameRevision || 0),
                lastLocalNameHash: finalLocalHash,
                lastRemoteNameHash: finalLocalHash === syncedRemoteHash ? syncedRemoteHash : (loaded.state?.lastRemoteNameHash || ''),
                lastSyncedAt: Date.now(),
                lastError: ''
            });
            notifyThuPhongTabsSynced(origin, 'names');
            return { ok: true, nameRevision: resJson.nameRevision };
        });
    }

    async function pushExcludesToThuPhong(options = {}) {
        return enqueueSyncTask(async () => {
            const loaded = await readSyncState(options);
            const area = loaded.localArea;
            const syncArea = loaded.syncArea;
            const fetchFn = getFetch(options.fetchImpl);
            const origin = normalizeThuPhongOrigin(options.origin || loaded.origin);
            let rawExcludes = typeof options.excludes === 'string' ? options.excludes : loaded.excludes;

            if (!options.force && isSuppressedExcludesChange(rawExcludes)) {
                return { ok: true, skipped: true };
            }

            const domains = parseExcludeDomains(rawExcludes);
            const hasInitialExRev = typeof loaded.state?.excludesRevision === 'number';
            let response = await fetchFn(`${origin}/api/stv17/sync`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'replaceExcludes',
                    domains,
                    baseExcludesRevision: hasInitialExRev ? loaded.state.excludesRevision : undefined
                })
            });

            if (response.status === 409) {
                const conflict = await response.json().catch(() => ({}));
                const remoteDomains = extractConflictDomains(conflict);
                const mergedDomains = [...new Set([...remoteDomains, ...domains])];
                rawExcludes = mergedDomains.join('\n');
                markSuppressedExcludesWrite(rawExcludes);
                await storageSet(syncArea, { [STORAGE_KEYS.EXCLUDES]: rawExcludes });
                response = await fetchFn(`${origin}/api/stv17/sync`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        action: 'replaceExcludes',
                        domains: mergedDomains,
                        baseExcludesRevision: Number.isFinite(conflict.excludesRevision) ? conflict.excludesRevision : 0
                    })
                });
            }

            if (!response.ok) {
                const msg = `Đẩy Ngoại lệ STV17 thất bại (HTTP ${response.status}).`;
                await writeSyncState(area, { origin, lastError: msg });
                throw new Error(msg);
            }

            const resJson = await response.json();
            const finalDomains = parseExcludeDomains(resJson.excludeDomains || resJson.excludes || domains);
            const finalText = formatExcludeDomains(finalDomains);
            const hash = canonicalExcludesHash(finalDomains);
            if (hash !== canonicalExcludesHash(rawExcludes)) {
                markSuppressedExcludesWrite(finalText);
                await storageSet(syncArea, { [STORAGE_KEYS.EXCLUDES]: finalText });
            }
            await writeSyncState(area, {
                origin,
                excludesRevision: Number.isFinite(resJson.excludesRevision) ? resJson.excludesRevision : (loaded.state?.excludesRevision || 0),
                lastLocalExcludesHash: hash,
                lastRemoteExcludesHash: hash,
                lastSyncedAt: Date.now(),
                lastError: ''
            });
            notifyThuPhongTabsSynced(origin, 'excludes');
            return { ok: true, excludesRevision: resJson.excludesRevision };
        });
    }

    async function applyRemotePackUpdate(payload, options = {}) {
        return enqueueSyncTask(async () => {
            const loaded = await readSyncState(options);
            const area = loaded.localArea;
            const nextNamedata = applyRemotePackUpdateToLocalText(loaded.namedata, payload);
            const hash = canonicalNamedataHash(nextNamedata);
            if (hash !== canonicalNamedataHash(loaded.namedata)) {
                markSuppressedNameWrite(nextNamedata);
                await storageSet(area, { [STORAGE_KEYS.NAMEDATA]: nextNamedata });
            }
            const patch = {
                lastError: ''
            };
            if (typeof payload?.confirmedRevision === 'number') {
                patch.nameRevision = payload.confirmedRevision;
                patch.lastRemoteNameHash = hash;
                patch.lastLocalNameHash = hash;
                patch.lastSyncedAt = Date.now();
            }
            await writeSyncState(area, patch);
            return { ok: true, namedata: nextNamedata };
        });
    }

    async function applyRemoteExcludesUpdate(payload, options = {}) {
        return enqueueSyncTask(async () => {
            const loaded = await readSyncState(options);
            const area = loaded.localArea;
            const syncArea = loaded.syncArea;
            const nextExcludes = formatExcludeDomains(payload?.domains || payload?.excludes || '');
            const hash = canonicalExcludesHash(nextExcludes);
            if (hash !== canonicalExcludesHash(loaded.excludes)) {
                markSuppressedExcludesWrite(nextExcludes);
                await storageSet(syncArea, { [STORAGE_KEYS.EXCLUDES]: nextExcludes });
            }
            const patch = {
                lastError: ''
            };
            if (typeof payload?.confirmedRevision === 'number') {
                patch.excludesRevision = payload.confirmedRevision;
                patch.lastRemoteExcludesHash = hash;
                patch.lastLocalExcludesHash = hash;
                patch.lastSyncedAt = Date.now();
            }
            await writeSyncState(area, patch);
            return { ok: true, excludes: nextExcludes };
        });
    }

    async function checkForExtensionUpdate(options = {}) {
        const loaded = await readSyncState(options);
        const area = loaded.localArea;
        const fetchFn = getFetch(options.fetchImpl);
        const origin = normalizeThuPhongOrigin(options.origin || loaded.origin);
        const currentVersion = getCurrentExtensionVersion(options.currentVersion);

        const response = await fetchFn(`${origin}/api/stv17/release`, {
            method: 'GET',
            cache: 'no-store',
            headers: { Accept: 'application/json' }
        });
        if (!response.ok) {
            throw new Error(`Không kiểm tra được bản cập nhật STV17 (HTTP ${response.status}).`);
        }
        const manifest = await response.json();
        const remote = manifest?.release || null;
        const hasUpdate = Boolean(remote?.version && compareVersions(remote.version, currentVersion) > 0);
        updateExtensionBadge(hasUpdate);
        await writeSyncState(area, {
            origin,
            currentVersion,
            remoteRelease: remote,
            hasUpdate,
            lastReleaseCheckAt: Date.now()
        });
        return {
            ok: true,
            origin,
            currentVersion,
            hasUpdate,
            release: remote
        };
    }

    async function savePendingHandoff(handoff, storageArea) {
        const area = defaultStorageArea(storageArea);
        const now = Date.now();
        const items = await storageGet(area, [STORAGE_KEYS.PENDING_HANDOFFS]);
        const list = Array.isArray(items[STORAGE_KEYS.PENDING_HANDOFFS]) ? items[STORAGE_KEYS.PENDING_HANDOFFS] : [];
        const active = list.filter((item) => item && item.id && (now - (item.createdAt || 0) < HANDOFF_TTL_MS));
        active.push(handoff);
        while (active.length > MAX_HANDOFFS) active.shift();
        await storageSet(area, { [STORAGE_KEYS.PENDING_HANDOFFS]: active });
    }

    async function takePendingHandoff(handoffId, storageArea) {
        const area = defaultStorageArea(storageArea);
        const now = Date.now();
        const items = await storageGet(area, [STORAGE_KEYS.PENDING_HANDOFFS]);
        const list = Array.isArray(items[STORAGE_KEYS.PENDING_HANDOFFS]) ? items[STORAGE_KEYS.PENDING_HANDOFFS] : [];
        const valid = list.filter((item) => item && item.id && (now - (item.createdAt || 0) < HANDOFF_TTL_MS));
        let picked = null;
        const remaining = [];
        if (handoffId) {
            for (const item of valid) {
                if (!picked && item.id === handoffId) picked = item;
                else remaining.push(item);
            }
        } else if (valid.length > 0) {
            picked = valid[valid.length - 1];
            remaining.push(...valid.slice(0, -1));
        }
        await storageSet(area, { [STORAGE_KEYS.PENDING_HANDOFFS]: remaining });
        return picked;
    }

    function sanitizeHandoffImages(rawImages) {
        if (!Array.isArray(rawImages) || !rawImages.length) return undefined;
        const out = [];
        const seen = new Set();
        let totalInlineBytes = 0;
        for (const item of rawImages) {
            if (!item || typeof item !== 'object') continue;
            const id = typeof item.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(item.id) ? item.id : '';
            if (!id || seen.has(id)) continue;
            const url = typeof item.url === 'string' && /^https?:\/\//i.test(item.url.trim())
                ? item.url.trim().slice(0, 2000)
                : '';
            const rawDataUrl = typeof item.dataUrl === 'string' && /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(item.dataUrl.trim())
                ? item.dataUrl.trim()
                : '';
            let dataUrl = '';
            if (rawDataUrl && totalInlineBytes + rawDataUrl.length <= 4 * 1024 * 1024) {
                dataUrl = rawDataUrl;
                totalInlineBytes += rawDataUrl.length;
            }
            if (!url && !dataUrl) continue;
            seen.add(id);
            const alt = typeof item.alt === 'string' && item.alt.trim() ? item.alt.trim().slice(0, 200) : undefined;
            const kind = ['embedded', 'illust', 'cover', 'web', 'pasted', 'uploaded'].includes(item.kind) ? item.kind : undefined;
            out.push({
                id,
                ...(url ? { url } : {}),
                ...(dataUrl ? { dataUrl } : {}),
                ...(alt ? { alt } : {}),
                ...(kind ? { kind } : {})
            });
            if (out.length >= 40) break;
        }
        return out.length ? out : undefined;
    }

    async function sendToDichTam(payload, options = {}) {
        const text = String(payload?.text || '').trim();
        const images = sanitizeHandoffImages(payload?.images);
        if (!text && !images) {
            throw new Error('Không có nội dung để gửi sang Dịch tạm.');
        }
        const loaded = await readSyncState(options);
        const area = loaded.localArea;
        const origin = normalizeThuPhongOrigin(options.origin || loaded.origin);
        const handoff = {
            id: (typeof crypto !== 'undefined' && crypto.randomUUID)
                ? crypto.randomUUID()
                : `stv-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
            text: text.slice(0, 1000000),
            title: typeof payload?.title === 'string' ? payload.title.trim() : undefined,
            authorName: typeof payload?.authorName === 'string' ? payload.authorName.trim() : undefined,
            seriesTitle: typeof payload?.seriesTitle === 'string' ? payload.seriesTitle.trim() : undefined,
            sourceUrl: typeof payload?.sourceUrl === 'string' ? payload.sourceUrl.trim() : undefined,
            ...(images ? { images } : {}),
            autoTranslate: payload?.autoTranslate !== false,
            createdAt: Date.now()
        };

        await savePendingHandoff(handoff, area);

        const c = getChrome();
        if (!c?.tabs?.query || !c?.tabs?.create) {
            return { ok: true, id: handoff.id, mode: 'stored' };
        }

        const existingTabs = await new Promise((resolve) => {
            c.tabs.query({ url: [`${origin}/dich-tam*`] }, (tabs) => resolve(Array.isArray(tabs) ? tabs : []));
        });
        const reuseTab = existingTabs[0];
        if (reuseTab && typeof reuseTab.id === 'number') {
            if (typeof reuseTab.windowId === 'number' && c.windows?.update) {
                c.windows.update(reuseTab.windowId, { focused: true }, () => { void c.runtime?.lastError; });
            }
            await new Promise((resolve) => {
                c.tabs.update(reuseTab.id, { active: true }, () => resolve());
            });
            const delivered = await new Promise((resolve) => {
                c.tabs.sendMessage(reuseTab.id, { action: 'stvDeliverDichTam', payload: handoff }, (resp) => {
                    if (c.runtime?.lastError) {
                        resolve(false);
                        return;
                    }
                    resolve(Boolean(resp?.ok));
                });
            });
            if (delivered) {
                await takePendingHandoff(handoff.id, area);
                return { ok: true, id: handoff.id, mode: 'tab-reused', tabId: reuseTab.id };
            }
        }

        const targetUrl = `${origin}/dich-tam?handoff=${encodeURIComponent(handoff.id)}`;
        const created = await new Promise((resolve, reject) => {
            c.tabs.create({ url: targetUrl, active: true }, (tab) => {
                if (c.runtime?.lastError) reject(new Error(c.runtime.lastError.message));
                else resolve(tab);
            });
        });
        return { ok: true, id: handoff.id, mode: 'tab-opened', tabId: created?.id };
    }

    function normalizeCharset(raw) {
        const value = String(raw || '').trim().toLowerCase().replace(/^["']|["']$/g, '');
        if (!value) return '';
        if (value === 'gbk' || value === 'gb2312' || value === 'gb-2312' || value === 'gb_2312-80' || value === 'x-gbk') {
            return 'gb18030';
        }
        if (value === 'utf8') return 'utf-8';
        return value;
    }

    function decodeResponseBytes(bytes, contentType = '') {
        const headerCharset = normalizeCharset(/charset\s*=\s*([^\s;]+)/i.exec(contentType)?.[1]);
        if (headerCharset) {
            try {
                return new TextDecoder(headerCharset, { fatal: false, ignoreBOM: false }).decode(bytes);
            } catch {
                // fallback
            }
        }
        const headAscii = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.byteLength, 2048)));
        const metaCharset = normalizeCharset(
            /<meta[^>]+charset\s*=\s*["']?\s*([A-Za-z0-9_-]+)/i.exec(headAscii)?.[1]
            || /<meta[^>]+content\s*=\s*["'][^"']*charset\s*=\s*([A-Za-z0-9_-]+)/i.exec(headAscii)?.[1]
        );
        if (metaCharset && metaCharset !== 'utf-8') {
            try {
                return new TextDecoder(metaCharset, { fatal: false, ignoreBOM: false }).decode(bytes);
            } catch {
                // fallback
            }
        }
        try {
            return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
        } catch {
            try {
                return new TextDecoder('gb18030', { fatal: false, ignoreBOM: false }).decode(bytes);
            } catch {
                return new TextDecoder('utf-8', { fatal: false, ignoreBOM: false }).decode(bytes);
            }
        }
    }

    function decodeHtmlEntities(html) {
        return String(html || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (full, entity) => {
            if (entity.startsWith('#x') || entity.startsWith('#X')) {
                const code = parseInt(entity.slice(2), 16);
                return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
            }
            if (entity.startsWith('#')) {
                const code = parseInt(entity.slice(1), 10);
                return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
            }
            return NAMED_ENTITIES[entity.toLowerCase()] ?? full;
        });
    }

    function extractBalancedTagInnerHtml(html, openTagRegex) {
        const match = openTagRegex.exec(html);
        if (!match || match.index === undefined) return null;
        const fullOpen = match[0];
        const tagNameMatch = /^<([a-z0-9]+)/i.exec(fullOpen);
        if (!tagNameMatch) return null;
        const tagName = tagNameMatch[1].toLowerCase();
        const contentStart = match.index + fullOpen.length;

        const tagRe = new RegExp(`<(\\/)?${tagName}(?=[\\s>/])[^>]*>`, 'gi');
        tagRe.lastIndex = contentStart;
        let depth = 1;
        for (;;) {
            const token = tagRe.exec(html);
            if (!token) return html.slice(contentStart);
            if (token[1] === '/') {
                depth--;
                if (depth === 0) return html.slice(contentStart, token.index);
            } else if (!token[0].endsWith('/>')) {
                depth++;
            }
        }
    }

    function stripBoilerplateTags(html) {
        return String(html || '')
            .replace(/<!--[\s\S]*?-->/g, '')
            .replace(/<(script|style|noscript|svg|iframe|template|form|nav|header|footer|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
    }

    function htmlFragmentToText(fragment) {
        const cleaned = stripBoilerplateTags(fragment)
            .replace(/<p\b[^>]*class\s*=\s*["'][^"']*\babg\b[^"']*["'][^>]*>[\s\S]*?<\/p>/gi, '')
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<\/(?:p|div|li|h[1-6]|tr|blockquote|section|article)>/gi, '\n')
            .replace(/<[^>]+>/g, '');

        const lines = decodeHtmlEntities(cleaned)
            .replace(/\r\n?/g, '\n')
            .replace(/\u00a0/g, ' ')
            .split('\n')
            .map((line) => line.replace(/[ \t]+/g, ' ').trim())
            .filter((line) => !/^(?:爱下电子书|请记住本书首发域名|手机版阅读网址|最新章节推荐地址|章节报错)/.test(line));

        return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    }

    function extractHtmlTitle(html) {
        const h1 = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1];
        if (h1) {
            const cleanH1 = decodeHtmlEntities(h1.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
            if (cleanH1) return cleanH1;
        }
        const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '';
        return decodeHtmlEntities(title.replace(/<[^>]+>/g, ''))
            .replace(/\s*[-_|–—]\s*[^-_|\n]{1,40}$/u, '')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function extractTagAttr(attrs, name) {
        const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
        const m = re.exec(attrs);
        return decodeHtmlEntities((m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim());
    }

    function htmlFragmentToArticleParts(fragment, baseUrl) {
        const images = [];
        const seenUrls = new Set();
        const withMarkers = stripBoilerplateTags(fragment).replace(/<img\b([^>]*)>/gi, (_full, attrs) => {
            if (images.length >= 40) return '';
            const rawSrc =
                extractTagAttr(attrs, 'data-original') ||
                extractTagAttr(attrs, 'data-src') ||
                extractTagAttr(attrs, 'src');
            if (!rawSrc || /^data:/i.test(rawSrc) || /(?:1x1|spacer|pixel|favicon|emoji)/i.test(rawSrc)) return '';
            const w = extractTagAttr(attrs, 'width');
            const h = extractTagAttr(attrs, 'height');
            if (w === '1' || h === '1') return '';
            let resolved;
            try {
                resolved = baseUrl ? new URL(rawSrc, baseUrl) : new URL(rawSrc);
                if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return '';
            } catch {
                return '';
            }
            if (seenUrls.has(resolved.href)) return '';
            seenUrls.add(resolved.href);
            const id = `web-img-${images.length + 1}`;
            const alt = extractTagAttr(attrs, 'alt');
            images.push({ id, url: resolved.href, ...(alt ? { alt } : {}), kind: 'web' });
            return `\n\n[[IMG:${id}]]\n\n`;
        });
        return { text: htmlFragmentToText(withMarkers), images };
    }

    function extractChineseWebArticle(html, baseUrl) {
        const title = extractHtmlTitle(html);
        const bodySource = extractBalancedTagInnerHtml(html, /<body\b[^>]*>/i) ?? html;
        const scrubbed = stripBoilerplateTags(bodySource);

        const preferredSelectors = [
            /<article\b[^>]*class\s*=\s*["'][^"']*\bpage-content\b[^"']*["'][^>]*>/i,
            /<article\b[^>]*>/i,
            /<div\b[^>]*(?:id|class)\s*=\s*["'][^"']*\b(?:chaptercontent|read-content|page-content|txtnav|BookText|nr1?|content)\b[^"']*["'][^>]*>/i,
            /<main\b[^>]*>/i
        ];

        for (const selector of preferredSelectors) {
            const fragment = extractBalancedTagInnerHtml(scrubbed, selector);
            if (!fragment) continue;
            const parts = htmlFragmentToArticleParts(fragment, baseUrl);
            if (parts.text.length >= 20 || parts.images.length > 0) {
                return { title, text: parts.text, ...(parts.images.length ? { images: parts.images } : {}) };
            }
        }

        const paragraphs = [...scrubbed.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
            .map((m) => htmlFragmentToText(m[1]))
            .filter((p) => p.length > 0 && (/[\u3400-\u9FBF]/u.test(p) || p.length >= 15));
        if (paragraphs.length >= 2) {
            return { title, text: paragraphs.join('\n\n') };
        }

        const fallback = htmlFragmentToArticleParts(scrubbed, baseUrl);
        return { title, text: fallback.text, ...(fallback.images.length ? { images: fallback.images } : {}) };
    }

    function pickSafePximgUrl(candidates) {
        for (const raw of candidates) {
            if (typeof raw !== 'string') continue;
            const trimmed = raw.trim();
            if (!trimmed) continue;
            try {
                const parsed = new URL(trimmed);
                if (parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === 'i.pximg.net') {
                    return parsed.href;
                }
            } catch {
                // ignore
            }
        }
        return '';
    }

    function collectPixivIllustIds(rawContent = '') {
        const ids = [];
        const seen = new Set();
        for (const match of String(rawContent).matchAll(/\[pixivimage:(\d+)(?:-\d+)?\]/gi)) {
            const id = match[1];
            if (!id || seen.has(id)) continue;
            seen.add(id);
            ids.push(id);
            if (ids.length >= 15) break;
        }
        return ids;
    }

    function extractPixivNovelWithImages(body = {}, illustPagesById = {}) {
        const raw = String(body?.content || '');
        const embeddedMap = body?.textEmbeddedImages && typeof body.textEmbeddedImages === 'object'
            ? body.textEmbeddedImages
            : {};
        const images = [];
        const seenIds = new Set();
        const pushImage = (item) => {
            if (!item?.id || !item?.url || images.length >= 40) return false;
            if (!seenIds.has(item.id)) {
                seenIds.add(item.id);
                images.push(item);
            }
            return true;
        };

        const coverUrl = pickSafePximgUrl([body?.coverUrl]);
        if (coverUrl) {
            pushImage({
                id: 'pixiv-cover',
                url: coverUrl,
                alt: String(body?.title || 'Ảnh bìa Pixiv').trim(),
                kind: 'cover'
            });
        }

        let marked = raw.replace(/\r\n?/g, '\n');
        marked = marked.replace(/\[uploadedimage:([A-Za-z0-9_-]+)\]/gi, (_, uploadId) => {
            const urls = embeddedMap?.[uploadId]?.urls || {};
            const url = pickSafePximgUrl([urls['1200x1200'], urls.medium, urls.original, urls['480mw'], urls.small]);
            if (!url) return '';
            const id = `pixiv-up-${uploadId}`;
            if (!pushImage({ id, url, alt: `Minh họa #${uploadId}`, kind: 'embedded' })) return '';
            return `\n\n[[IMG:${id}]]\n\n`;
        });
        marked = marked.replace(/\[pixivimage:(\d+)(?:-(\d+))?\]/gi, (_, illustId, pageRaw) => {
            const pageNum = Math.max(1, parseInt(pageRaw || '1', 10) || 1);
            const pages = Array.isArray(illustPagesById?.[illustId]) ? illustPagesById[illustId] : [];
            const urls = (pages[pageNum - 1] || pages[0])?.urls || {};
            const url = pickSafePximgUrl([urls.regular, urls.original, urls.small]);
            if (!url) return '';
            const id = `pixiv-il-${illustId}-${pageNum}`;
            if (!pushImage({ id, url, alt: `Pixiv illust ${illustId}`, kind: 'illust' })) return '';
            return `\n\n[[IMG:${id}]]\n\n`;
        });

        return { text: cleanPixivNovelMarkup(marked), images };
    }

    function cleanPixivNovelMarkup(raw = '') {
        let text = String(raw).replace(/\r\n?/g, '\n');
        text = text.replace(/\[chapter:([^\]]*)\]/gi, (_, ch) => {
            const cleanCh = ch.trim();
            return cleanCh ? `\n\n${cleanCh}\n\n` : '\n\n';
        });
        text = text
            .replace(/\[newpage\]/gi, '\n\n')
            .replace(/\[uploadedimage:[^\]]*\]/gi, '')
            .replace(/\[pixivimage:[^\]]*\]/gi, '')
            .replace(/\[jump:[^\]]*\]/gi, '');
        text = text
            .replace(/\[\[rb:([^>\]]+?)\s*>\s*[^\]]*?\]\]/gi, (_, base) => base.trim())
            .replace(/\[rb:([^>\]]+?)\s*>\s*[^\]]*?\]/gi, (_, base) => base.trim());
        text = text.replace(/\[\[emphasismark:([^>\]]+?)\s*>\s*[^\]]*?\]\]/gi, (_, base) => base.trim());
        text = text.replace(/\[\[jumpuri:([^>\]]+?)\s*>\s*([^\]]+?)\]\]/gi, (_, label, url) => {
            const l = label.trim();
            const u = url.trim();
            return u ? `${l} (${u})` : l;
        });
        for (let pass = 0; pass < 3; pass++) {
            const next = text.replace(/\[(?:b|i):([^\[\]]+)\]/gi, '$1');
            if (next === text) break;
            text = next;
        }
        return text
            .replace(/[ \t]+\n/g, '\n')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
    }

    function extractPixivNovelId(urlObj) {
        const host = urlObj.hostname.toLowerCase();
        if (host !== 'www.pixiv.net' && host !== 'pixiv.net') return null;
        if (!/(?:^|\/)novel\/show\.php$/i.test(urlObj.pathname)) return null;
        const id = urlObj.searchParams.get('id');
        return id && /^\d+$/.test(id) ? id : null;
    }

    function extractPixivSeriesId(urlObj) {
        const host = urlObj.hostname.toLowerCase();
        if (host !== 'www.pixiv.net' && host !== 'pixiv.net') return null;
        const match = /\/novel\/series\/(\d+)(?:\/|$)/i.exec(urlObj.pathname);
        return match ? match[1] : null;
    }

    function parseIxdzsBookUrl(urlObj) {
        const host = urlObj.hostname.toLowerCase();
        if (!/(?:^|\.)ixdzs8\.com$/i.test(host)) return null;
        const match = /\/read\/(\d+)(?:\/|$)/i.exec(urlObj.pathname);
        return match ? { host, bid: match[1] } : null;
    }

    function parseIxdzsClistResponse(raw, host, bid) {
        const parsed = JSON.parse(raw);
        const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.data) ? parsed.data : null;
        if (!list) throw new Error('Invalid clist payload');
        const seen = new Set();
        const chapters = [];
        for (const item of list) {
            if (!item || typeof item !== 'object') continue;
            const ctype = item.ctype !== undefined ? String(item.ctype) : '0';
            if (ctype !== '0') continue;
            const ordernum = item.ordernum !== undefined && item.ordernum !== null ? String(item.ordernum).trim() : '';
            const title = typeof item.title === 'string' ? item.title.replace(/\s+/g, ' ').trim() : '';
            if (!ordernum || !/^\d+$/.test(ordernum) || !title) continue;
            const chapterUrl = `https://${host}/read/${bid}/p${ordernum}.html`;
            if (seen.has(chapterUrl)) continue;
            seen.add(chapterUrl);
            chapters.push({ title, url: chapterUrl, order: chapters.length });
            if (chapters.length >= MAX_TOC_CHAPTERS) break;
        }
        return chapters;
    }

    function extractTocAnchorsFromHtml(html, baseUrl, pathPrefix) {
        const scrubbed = stripBoilerplateTags(html);
        const containerSelectors = [
            /<div\b[^>]*(?:id|class)\s*=\s*["'][^"']*\b(?:listmain|chapter-list|chapterlist|zjlist|chapters|list)\b[^"']*["'][^>]*>/i,
            /<ul\b[^>]*class\s*=\s*["'][^"']*\b(?:u-chapter|list-chapter|chapter-list)\b[^"']*["'][^>]*>/i,
            /<dl\b[^>]*>/i
        ];
        let scope = '';
        for (const selector of containerSelectors) {
            const inner = extractBalancedTagInnerHtml(scrubbed, selector);
            if (inner && (inner.match(/<a\b/gi)?.length ?? 0) >= 2) {
                scope = inner;
                break;
            }
        }
        if (!scope) scope = scrubbed;

        const base = new URL(baseUrl);
        const rawLinks = [];
        const linkRe = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
        for (const match of scope.matchAll(linkRe)) {
            const href = match[1].trim();
            if (!href || href.startsWith('#') || /^(?:javascript|mailto):/i.test(href)) continue;
            let resolved;
            try {
                resolved = new URL(href, base);
            } catch {
                continue;
            }
            if (resolved.hostname.toLowerCase() !== base.hostname.toLowerCase()) continue;
            if (pathPrefix && !resolved.pathname.startsWith(pathPrefix)) continue;
            const title = decodeHtmlEntities(match[2].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
            if (!title) continue;
            rawLinks.push({ title, url: resolved.href, order: rawLinks.length });
            if (rawLinks.length >= MAX_TOC_CHAPTERS * 2) break;
        }

        const counts = new Map();
        for (const item of rawLinks) counts.set(item.url, (counts.get(item.url) ?? 0) + 1);
        let skipLeadingDuplicates = true;
        const seen = new Set();
        const deduped = [];
        for (const item of rawLinks) {
            if (skipLeadingDuplicates && (counts.get(item.url) ?? 0) > 1) {
                counts.set(item.url, (counts.get(item.url) ?? 1) - 1);
                continue;
            }
            skipLeadingDuplicates = false;
            if (seen.has(item.url)) continue;
            seen.add(item.url);
            deduped.push({ title: item.title, url: item.url, order: deduped.length });
            if (deduped.length >= MAX_TOC_CHAPTERS) break;
        }
        if (!deduped.length && rawLinks.length) {
            for (const item of rawLinks) {
                if (seen.has(item.url)) continue;
                seen.add(item.url);
                deduped.push({ title: item.title, url: item.url, order: deduped.length });
                if (deduped.length >= MAX_TOC_CHAPTERS) break;
            }
        }
        return deduped;
    }

    async function fetchTextWithBrowserSession(url, options = {}) {
        const fetchFn = getFetch(options.fetchImpl);
        const res = await fetchFn(url, {
            method: options.method || 'GET',
            credentials: 'include',
            redirect: 'follow',
            body: options.body,
            headers: options.headers
        });
        const contentType = res.headers?.get?.('Content-Type') || '';
        const buf = typeof res.arrayBuffer === 'function'
            ? new Uint8Array(await res.arrayBuffer())
            : new TextEncoder().encode(typeof res.text === 'function' ? await res.text() : '');
        const text = decodeResponseBytes(buf, contentType);
        return {
            status: res.status,
            ok: res.ok,
            finalUrl: res.url || url,
            contentType,
            text
        };
    }

    async function handleWebFetch(rawUrl, options = {}) {
        let parsed;
        try {
            parsed = new URL(String(rawUrl || '').trim());
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('protocol');
        } catch {
            return { ok: false, status: 400, error: 'invalid_url', message: 'Địa chỉ URL không hợp lệ.' };
        }

        try {
            const pixivId = extractPixivNovelId(parsed);
            if (pixivId) {
                const res = await fetchTextWithBrowserSession(`https://www.pixiv.net/ajax/novel/${pixivId}?lang=zh`, {
                    ...options,
                    headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' }
                });
                if (res.status === 401 || res.status === 403) {
                    return {
                        ok: false,
                        status: res.status,
                        error: 'upstream_blocked',
                        message: `Pixiv từ chối truy cập (HTTP ${res.status}). Hãy đăng nhập Pixiv trên trình duyệt rồi thử lại.`
                    };
                }
                if (!res.ok) {
                    return { ok: false, status: res.status, error: 'upstream_error', message: `Pixiv API lỗi HTTP ${res.status}.` };
                }
                const json = JSON.parse(res.text);
                if (json.error || !json.body?.content) {
                    return {
                        ok: false,
                        status: 422,
                        error: 'empty_content',
                        message: json.message || 'Không đọc được nội dung novel từ Pixiv.'
                    };
                }
                const title = String(json.body.title || '').trim();
                const authorName = String(json.body.userName || '').trim();
                const seriesTitle = String(json.body.seriesNavData?.title || '').trim();
                if (options.rawChapterBody) {
                    const cleaned = cleanPixivNovelMarkup(json.body.content);
                    return {
                        ok: true,
                        title: title || `Pixiv #${pixivId}`,
                        text: cleaned,
                        finalUrl: parsed.href,
                        site: 'pixiv'
                    };
                }
                const illustIds = collectPixivIllustIds(json.body.content);
                const illustPagesById = {};
                if (illustIds.length > 0) {
                    await Promise.all(illustIds.map(async (illustId) => {
                        try {
                            const illRes = await fetchTextWithBrowserSession(
                                `https://www.pixiv.net/ajax/illust/${illustId}/pages?lang=zh`,
                                {
                                    ...options,
                                    headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' }
                                }
                            );
                            if (!illRes.ok) return;
                            const illJson = JSON.parse(illRes.text);
                            if (!illJson?.error && Array.isArray(illJson?.body)) {
                                illustPagesById[illustId] = illJson.body;
                            }
                        } catch {
                            // Ignore illust resolution failures
                        }
                    }));
                }
                const rich = extractPixivNovelWithImages(json.body, illustPagesById);
                const fullText = title ? `【${title}】\n\n${rich.text}`.trim() : rich.text;
                return {
                    ok: true,
                    title: title || `Pixiv #${pixivId}`,
                    text: fullText,
                    finalUrl: parsed.href,
                    site: 'pixiv',
                    ...(authorName ? { authorName } : {}),
                    ...(seriesTitle ? { seriesTitle } : {}),
                    ...(rich.images.length ? { images: rich.images } : {})
                };
            }

            const res = await fetchTextWithBrowserSession(parsed.href, options);
            if (res.status === 401 || res.status === 403 || res.status === 429) {
                return {
                    ok: false,
                    status: res.status,
                    error: 'upstream_blocked',
                    message: `Trang nguồn (${parsed.hostname}) chặn hoặc yêu cầu xác minh (HTTP ${res.status}). Hãy mở trực tiếp trang trong tab trình duyệt.`
                };
            }
            if (!res.ok) {
                return { ok: false, status: res.status, error: 'upstream_error', message: `Trang nguồn lỗi HTTP ${res.status}.` };
            }
            const finalParsed = new URL(res.finalUrl || parsed.href);
            if (/^text\/plain/i.test(res.contentType)) {
                return {
                    ok: true,
                    title: finalParsed.pathname.split('/').pop() || finalParsed.hostname,
                    text: res.text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim(),
                    finalUrl: finalParsed.href,
                    site: finalParsed.hostname
                };
            }
            const extracted = extractChineseWebArticle(res.text, options.rawChapterBody ? undefined : finalParsed);
            if (!extracted.text && !(extracted.images && extracted.images.length)) {
                return { ok: false, status: 422, error: 'empty_content', message: 'Không trích xuất được văn bản từ trang web này.' };
            }
            return {
                ok: true,
                title: extracted.title || finalParsed.hostname,
                text: extracted.text,
                finalUrl: finalParsed.href,
                site: finalParsed.hostname,
                ...(!options.rawChapterBody && extracted.images?.length ? { images: extracted.images } : {})
            };
        } catch (error) {
            return {
                ok: false,
                status: 502,
                error: 'network_error',
                message: error?.message || 'Không thể tải nội dung từ trang web.'
            };
        }
    }

    async function handleWebSource(action, rawUrl, options = {}) {
        if (action === 'chapter') {
            const fetched = await handleWebFetch(rawUrl, { ...options, rawChapterBody: true });
            return { action: 'chapter', ...fetched };
        }
        if (action !== 'toc') {
            return { ok: false, action: String(action || ''), error: 'invalid_action', message: 'Hành động nguồn không hợp lệ.' };
        }

        let parsed;
        try {
            parsed = new URL(String(rawUrl || '').trim());
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('protocol');
        } catch {
            return { ok: false, action: 'toc', status: 400, error: 'invalid_url', message: 'Địa chỉ URL không hợp lệ.' };
        }

        try {
            const ixdzs = parseIxdzsBookUrl(parsed);
            if (ixdzs) {
                const basePageUrl = `https://${ixdzs.host}/read/${ixdzs.bid}/`;
                const clistRes = await fetchTextWithBrowserSession(`https://${ixdzs.host}/novel/clist/`, {
                    ...options,
                    method: 'POST',
                    body: `bid=${encodeURIComponent(ixdzs.bid)}`,
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                        'X-Requested-With': 'XMLHttpRequest'
                    }
                });
                if (clistRes.status === 401 || clistRes.status === 403 || clistRes.status === 429) {
                    return {
                        ok: false,
                        action: 'toc',
                        status: clistRes.status,
                        error: 'upstream_blocked',
                        message: `ixdzs8.com chặn hoặc yêu cầu xác minh (HTTP ${clistRes.status}). Hãy mở link trong trình duyệt rồi thử lại.`
                    };
                }
                if (clistRes.ok) {
                    try {
                        const chapters = parseIxdzsClistResponse(clistRes.text, ixdzs.host, ixdzs.bid);
                        if (chapters.length > 0) {
                            return { ok: true, action: 'toc', title: `ixdzs8 #${ixdzs.bid}`, finalUrl: basePageUrl, chapters };
                        }
                    } catch {
                        // Fall back to HTML page TOC
                    }
                }
                const htmlRes = await fetchTextWithBrowserSession(basePageUrl, options);
                if (htmlRes.status === 401 || htmlRes.status === 403 || htmlRes.status === 429) {
                    return {
                        ok: false,
                        action: 'toc',
                        status: htmlRes.status,
                        error: 'upstream_blocked',
                        message: `ixdzs8.com chặn hoặc yêu cầu xác minh (HTTP ${htmlRes.status}).`
                    };
                }
                if (!htmlRes.ok) {
                    return { ok: false, action: 'toc', status: htmlRes.status, error: 'upstream_error', message: `ixdzs8.com lỗi HTTP ${htmlRes.status}.` };
                }
                const chapters = extractTocAnchorsFromHtml(htmlRes.text, htmlRes.finalUrl, `/read/${ixdzs.bid}/p`);
                if (!chapters.length) {
                    return { ok: false, action: 'toc', status: 422, error: 'toc_empty', message: 'Không đọc được danh sách chương từ ixdzs8.com.' };
                }
                return {
                    ok: true,
                    action: 'toc',
                    title: extractHtmlTitle(htmlRes.text) || `ixdzs8 #${ixdzs.bid}`,
                    finalUrl: htmlRes.finalUrl,
                    chapters
                };
            }

            const seriesId = extractPixivSeriesId(parsed);
            if (seriesId) {
                const chapters = [];
                let lastOrder = 0;
                let seriesTitle = `Pixiv Series #${seriesId}`;
                for (let page = 0; page < 100; page++) {
                    const res = await fetchTextWithBrowserSession(
                        `https://www.pixiv.net/ajax/novel/series_content/${seriesId}?limit=30&last_order=${lastOrder}&order_by=asc&lang=zh`,
                        {
                            ...options,
                            headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' }
                        }
                    );
                    if (res.status === 401 || res.status === 403) {
                        return {
                            ok: false,
                            action: 'toc',
                            status: res.status,
                            error: 'upstream_blocked',
                            message: `Pixiv yêu cầu đăng nhập (HTTP ${res.status}).`
                        };
                    }
                    if (!res.ok) {
                        return { ok: false, action: 'toc', status: res.status, error: 'upstream_error', message: `Pixiv series API lỗi HTTP ${res.status}.` };
                    }
                    const json = JSON.parse(res.text);
                    if (json.error) {
                        return { ok: false, action: 'toc', status: 502, error: 'upstream_error', message: json.message || 'Pixiv series API báo lỗi.' };
                    }
                    if (json.body?.series?.title) seriesTitle = json.body.series.title;
                    const items = json.body?.page?.seriesContents || [];
                    if (!items.length) break;
                    for (const item of items) {
                        const id = item?.id !== undefined && item?.id !== null ? String(item.id) : '';
                        if (!/^\d+$/.test(id)) continue;
                        chapters.push({
                            title: String(item.title || `Phần ${chapters.length + 1}`).trim(),
                            url: `https://www.pixiv.net/novel/show.php?id=${id}`,
                            order: chapters.length
                        });
                    }
                    if (items.length < 30 || chapters.length >= MAX_TOC_CHAPTERS) break;
                    lastOrder += items.length;
                }
                if (!chapters.length) {
                    return { ok: false, action: 'toc', status: 422, error: 'toc_empty', message: 'Series Pixiv này chưa có chương nào.' };
                }
                return { ok: true, action: 'toc', title: seriesTitle, finalUrl: parsed.href, chapters };
            }

            const res = await fetchTextWithBrowserSession(parsed.href, options);
            if (res.status === 401 || res.status === 403 || res.status === 429) {
                return {
                    ok: false,
                    action: 'toc',
                    status: res.status,
                    error: 'upstream_blocked',
                    message: `Trang nguồn (${parsed.hostname}) chặn hoặc yêu cầu xác minh (HTTP ${res.status}).`
                };
            }
            if (!res.ok) {
                return { ok: false, action: 'toc', status: res.status, error: 'upstream_error', message: `Trang nguồn lỗi HTTP ${res.status}.` };
            }
            const chapters = extractTocAnchorsFromHtml(res.text, res.finalUrl);
            if (!chapters.length) {
                return { ok: false, action: 'toc', status: 422, error: 'toc_empty', message: 'Không tìm thấy danh sách chương trên trang nguồn.' };
            }
            return {
                ok: true,
                action: 'toc',
                title: extractHtmlTitle(res.text) || parsed.hostname,
                finalUrl: res.finalUrl,
                chapters
            };
        } catch (error) {
            return {
                ok: false,
                action: 'toc',
                status: 502,
                error: 'network_error',
                message: error?.message || 'Không đọc được mục lục từ trang nguồn.'
            };
        }
    }

    async function copyViaLocalHelper(filename, content, options = {}) {
        const fetchFn = getFetch(options.fetchImpl);
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const pingTimer = controller ? setTimeout(() => controller.abort(), 350) : null;
        try {
            const ping = await fetchFn(`${LOCAL_HELPER_BASE}/ping`, {
                method: 'GET',
                signal: controller ? controller.signal : undefined
            });
            if (!ping.ok) return { ok: false };
        } catch {
            return { ok: false };
        } finally {
            if (pingTimer) clearTimeout(pingTimer);
        }

        const copyController = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const copyTimer = copyController ? setTimeout(() => copyController.abort(), 5000) : null;
        try {
            const res = await fetchFn(`${LOCAL_HELPER_BASE}/copy-file`, {
                method: 'POST',
                signal: copyController ? copyController.signal : undefined,
                headers: {
                    'Content-Type': 'text/plain; charset=utf-8',
                    'X-Pixiv-Helper': '1',
                    'X-Filename': encodeURIComponent(String(filename || 'novel.txt'))
                },
                body: String(content || '')
            });
            if (!res.ok) return { ok: false };
            const data = await res.json().catch(() => ({}));
            return { ok: Boolean(data.ok) };
        } catch {
            return { ok: false };
        } finally {
            if (copyTimer) clearTimeout(copyTimer);
        }
    }

    async function getSyncStatusSummary(options = {}) {
        const loaded = await readSyncState(options);
        const currentVersion = getCurrentExtensionVersion(options.currentVersion);
        const remote = loaded.state?.remoteRelease || null;
        const hasUpdate = Boolean(remote?.version && compareVersions(remote.version, currentVersion) > 0);
        return {
            ok: true,
            origin: loaded.origin,
            autoSync: loaded.autoSync,
            currentVersion,
            hasUpdate,
            remoteRelease: remote,
            nameRevision: loaded.state?.nameRevision ?? 0,
            excludesRevision: loaded.state?.excludesRevision ?? 0,
            lastSyncedAt: loaded.state?.lastSyncedAt ?? 0,
            lastReleaseCheckAt: loaded.state?.lastReleaseCheckAt ?? 0,
            lastError: loaded.state?.lastError || ''
        };
    }

    const api = {
        DEFAULT_THU_PHONG_ORIGIN,
        STORAGE_KEYS,
        normalizeThuPhongOrigin,
        compareVersions,
        computeTextHash,
        parseNamedataEntries,
        serializeNamedataMap,
        serializeCanonicalNamedata,
        canonicalNamedataHash,
        mergeLocalAndRemoteNamedata,
        applyRemotePackUpdateToLocalText,
        normalizeExcludeDomain,
        parseExcludeDomains,
        formatExcludeDomains,
        canonicalExcludesHash,
        isSuppressedNameChange,
        isSuppressedExcludesChange,
        cleanPixivNovelMarkup,
        extractChineseWebArticle,
        parseIxdzsBookUrl,
        parseIxdzsClistResponse,
        extractTocAnchorsFromHtml,
        pullFromThuPhong,
        pushNamesToThuPhong,
        pushExcludesToThuPhong,
        applyRemotePackUpdate,
        applyRemoteExcludesUpdate,
        checkForExtensionUpdate,
        sendToDichTam,
        takePendingHandoff,
        handleWebFetch,
        handleWebSource,
        copyViaLocalHelper,
        getSyncStatusSummary
    };

    root.STVThuPhongSync = api;
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    }
})(typeof self !== 'undefined' ? self : globalThis);
