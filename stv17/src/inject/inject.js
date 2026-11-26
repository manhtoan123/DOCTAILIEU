// ================================================================
// inject.js – Core translation engine, observer, undo & hotkeys
// Modules loaded prior via manifest.json:
//   nameMatcher.js, overflowFix.js, selectionUi.js, proxyRewrite.js, bilingual.js
// ================================================================

const g = (i) => document.getElementById(i);
const q = (s) => document.querySelectorAll(s);

function runOnMainContext(s) {
    const script = document.createElement('script');
    script.textContent = s;
    (document.head || document.documentElement).appendChild(script);
    script.remove();
}

// ── Module aliases ───────────────────────────────────────────────
const NameMatcher = globalThis.STVNameMatcher;
const OverflowFix = globalThis.STVOverflowFix;
const SelectionUI = globalThis.STVSelectionUI;

// ── Constants ────────────────────────────────────────────────────
const STV_CALC_ATTR   = OverflowFix?.STV_CALC_ATTR || 'data-stv-calculated';
const STV_NODE_ATTR   = 'data-stv-translated-node';
const STV_ATTR_ATTR   = 'data-stv-translated-attr';
const STV_ORIG_PROP   = '__stvOriginalText';
const CHINESE_RE      = NameMatcher?.CHINESE_RE || /[\u3400-\u9FBF]/;
const SEP             = '\uE001|\uE002|\uE001';
const MAX_BATCH_CHARS = 4500;
const MAX_BATCH_ITEMS = 60;
const MAX_CONCURRENT_BATCHES = 4;
const MAX_LIVE_CONCURRENT_BATCHES = 3;
const MAX_CACHE_ENTRIES = 5000;
const LIVE_DEBOUNCE_MS = 20;
const HOTKEY_DEDUP_MS = 280;
const SKIP_TAG_SET = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'TEMPLATE']);
const ATTR_SELECTOR = [
    'input[type="submit"]', 'input[type="button"]', 'textarea', '[placeholder]', '[title]', 'img[alt]',
    '[aria-label]', '[data-original-title]', '[data-tooltip]', '[data-tippy-content]'
].join(',');
const LIVE_OVERLAY_SELECTOR = [
    '.bili-dm', '.b-danmaku', '.bpx-player-dm-wrap', '.bpx-player-row-dm-wrap',
    '.bpx-player-subtitle-wrap', '.bpx-player-subtitle-panel-text', '.bpx-player-subtitle-panel-wrap',
    '.dplayer-danmaku', '.dplayer-danmaku-item',
    '.ytp-caption-segment', '.ytp-caption-window-container',
    '.vjs-text-track-display', '.vjs-text-track-cue',
    '[class*="danmaku"]', '[class*="subtitle"]', '[class*="caption"]'
].join(',');

// ── Tracking state ───────────────────────────────────────────────
const translatedNodes = new Map();
const translatedAttributes = new Map();
const knownShadowRoots = new Set();

function markCalculated(el, value) { return OverflowFix?.markCalculated(el, value); }
function setOverflowStyle(el, values) { return OverflowFix?.setOverflowStyle(el, values); }

function pruneDisconnectedTracking() {
    for (const node of translatedNodes.keys()) {
        if (node !== document.head && !node.isConnected) translatedNodes.delete(node);
    }
    for (const el of translatedAttributes.keys()) {
        if (!el.isConnected) translatedAttributes.delete(el);
    }
    for (const shadow of knownShadowRoots) {
        if (!shadow.host?.isConnected) knownShadowRoots.delete(shadow);
    }
    OverflowFix?.pruneDisconnected();
    bilingual?.prune();
}

function isCurrentTranslation(node) {
    const record = translatedNodes.get(node);
    if (!record) return false;
    const current = node === document.head ? document.title : node.textContent;
    if (current === record.translated) return true;
    translatedNodes.delete(node);
    delete node[STV_ORIG_PROP];
    node.parentElement?.removeAttribute(STV_NODE_ATTR);
    if (node.nodeType === Node.ELEMENT_NODE) {
        node.removeAttribute(STV_NODE_ATTR);
        node.removeAttribute('data-stv-original-text');
    }
    bilingual?.remove?.(node);
    return false;
}

// ── Settings & domain state ──────────────────────────────────────
const setting = {
    enable: false, heightauto: true, widthauto: false, scaleauto: true,
    overflowMode: null,
    enableajax: false, enablescript: true, strictarial: false,
    stvserver: 'sangtacviet.com',
    bilingualMode: 'hover'
};

let namedata = '';
let namedatacache = null;
let translateDelay = 120;
let deferDelay = 250;
let enableRemoveOverflow = true;
let isCurrentlyTranslated = false;
let manualSessionActive = false;
let realtimeTranslateLock = false;
let activeTranslationGeneration = 0;
const translationWaiters = [];
let translationGeneration = 0;
let translationPending = false;
let autoTranslatePaused = false;
const pendingOverflowNodes = new Set();
let overflowRafId = null;
let overflowFollowupTimer = null;

const _lang = (document.documentElement.lang || document.documentElement.getAttribute('xml:lang') || '').toLowerCase();
let isChinesePage = _lang.startsWith('zh') || CHINESE_RE.test(document.title);
const isFilePage = location.protocol === 'file:';
const uiHost = (location.hostname || '').toLowerCase();
const OVERFLOW_OVERRIDE_KEY = 'overflowDomainOverrides';
const EXCLUDES_KEY = 'excludes';
let overflowDomainMode = 'auto';
let excludedDomains = new Set();
let isExcludedDomain = false;

const proxyRewriter = typeof STVProxyRewrite !== 'undefined'
    ? STVProxyRewrite.create(() => setting.stvserver)
    : null;

function getDomainKey() {
    return (uiHost || '').trim().toLowerCase().replace(/^www\./, '');
}

function shouldDisableAggressiveOverflowFix() {
    return OverflowFix ? OverflowFix.shouldDisableAggressiveOverflowFix(overflowDomainMode, uiHost) : false;
}

function isOverflowEnabled() {
    const mode = OverflowFix?.resolveOverflowMode ? OverflowFix.resolveOverflowMode(setting) : 'safe';
    return mode !== 'off' && !shouldDisableAggressiveOverflowFix();
}

function applyOverflowDomainOverride(overrides) {
    const map = overrides && typeof overrides === 'object' ? overrides : {};
    const mode = map[getDomainKey()];
    overflowDomainMode = (mode === 'on' || mode === 'off') ? mode : 'auto';
    enableRemoveOverflow = isOverflowEnabled();
}

function applyExcludes(rawExcludes) {
    excludedDomains = NameMatcher ? NameMatcher.parseExcludeDomains(rawExcludes) : new Set();
    isExcludedDomain = !isFilePage && (NameMatcher ? NameMatcher.isHostExcluded(getDomainKey(), excludedDomains) : false);
    if (isExcludedDomain) pauseAutoTranslation();
}

// ── LRU Translation Cache + In-Flight Deduplication ──────────────
const translationCache = new Map();
const inFlightRequests = new Map();
let cacheRevision = 0;

function clearTranslationCache() {
    cacheRevision++;
    translationCache.clear();
    inFlightRequests.clear();
}

function getCacheKey(text, direction = 'forward') {
    return `${direction}::${text.trim()}`;
}

function getCached(text, direction = 'forward') {
    const key = getCacheKey(text, direction);
    if (!translationCache.has(key)) return null;
    const val = translationCache.get(key);
    translationCache.delete(key);
    translationCache.set(key, val);
    return val;
}

function setCache(orig, trans, direction = 'forward') {
    const key = getCacheKey(orig, direction);
    if (translationCache.has(key)) {
        translationCache.delete(key);
    } else if (translationCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = translationCache.keys().next().value;
        if (oldestKey !== undefined) translationCache.delete(oldestKey);
    }
    translationCache.set(key, trans);
}

// ── Name Data & Bilingual Controller ─────────────────────────────
function getParsedNames() {
    return NameMatcher ? NameMatcher.parseNameList(namedata) : [];
}

function replaceName(text, translatedOnly = false) {
    if (!namedata || !text) return text;
    if (!namedatacache) {
        namedatacache = NameMatcher.compileNamedata(namedata);
    }
    return NameMatcher.replaceWithCompiled(text, namedatacache, translatedOnly);
}

async function getNamedata() {
    return await new Promise((resolve, reject) => {
        chrome.storage.local.get(['namedata'], (result) => {
            if (chrome.runtime.lastError) { reject(new Error(chrome.runtime.lastError.message)); return; }
            if (result?.namedata !== undefined) resolve(result.namedata);
            else chrome.storage.sync.get(['namedata'], legacy => {
                if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
                else resolve(legacy?.namedata || '');
            });
        });
    });
}

async function mutateNamedata(operation) {
    return await new Promise((resolve, reject) => {
        chrome.runtime.sendMessage({ type: 'stvMutateNames', operation }, response => {
            if (chrome.runtime.lastError || !response?.ok) {
                reject(new Error(chrome.runtime.lastError?.message || response?.error || 'Không lưu được danh sách tên.'));
            } else {
                resolve(response.namedata);
            }
        });
    });
}

async function upsertNamedataEntry(source, target, prefix = '$') {
    const sourceText = (source || '').trim();
    const targetText = (target || '').trim();
    if (!sourceText || !targetText || /[\r\n=]/.test(sourceText) || /[\r\n]/.test(targetText)) {
        throw new Error('Tên phải có đủ hai phần trên một dòng.');
    }
    const next = await mutateNamedata({ kind: 'upsert', source: sourceText, target: targetText, prefix });
    namedata = next;
    namedatacache = null;
    clearTranslationCache();
    return true;
}

const bilingual = typeof STVBilingual !== 'undefined'
    ? STVBilingual.create({
        saveName: (source, target, prefix) => upsertNamedataEntry(source, target, prefix),
        getNames: getParsedNames,
        retranslate: () => triggerManualTranslation()
    })
    : null;

// ── UI bridges (exposed on global/window for tests and internal callers) ──
function buildInputSelectionContext(target) { return SelectionUI?.buildInputSelectionContext(target) ?? null; }
function buildDocumentSelectionContext() { return SelectionUI?.buildDocumentSelectionContext() ?? null; }
function getCurrentSelectionContext(target) { return SelectionUI?.getCurrentSelectionContext(target) ?? null; }
function replaceSelectionText(ctx, text) { return SelectionUI?.replaceSelectionText(ctx, text) ?? false; }

function showBtn() {
    SelectionUI?.showBtn(() => {
        if (isCurrentlyTranslated || (realtimeTranslateLock && !autoTranslatePaused)) {
            undoTranslation();
            SelectionUI?.showToast('STV: Đã hoàn tác');
        } else {
            triggerManualTranslation({ showFeedback: true });
        }
    });
}

function hideBtn() { SelectionUI?.hideBtn(); }
function updateBtnLabel() { SelectionUI?.updateBtnLabel(isCurrentlyTranslated); }

// ── Chrome storage bootstrap & live sync ─────────────────────────
function loadSyncSettings() {
    return new Promise((resolve) => {
        chrome.storage.sync.get([
            'enable', 'heightauto', 'widthauto', 'scaleauto', 'overflowMode', 'enableajax',
            'enablescript', 'strictarial', 'delaytrans', 'delaymutation',
            'server', 'showbtn', 'bilingualMode', OVERFLOW_OVERRIDE_KEY, EXCLUDES_KEY
        ], (result = {}) => {
            const bool = (v) => v === true || v === 'true';
            if (result.enable       != null) setting.enable       = bool(result.enable);
            if (result.heightauto   != null) setting.heightauto   = bool(result.heightauto);
            if (result.widthauto    != null) setting.widthauto    = bool(result.widthauto);
            if (result.scaleauto    != null) setting.scaleauto    = bool(result.scaleauto);
            if (typeof result.overflowMode === 'string') setting.overflowMode = result.overflowMode;
            if (result.enableajax   != null) setting.enableajax   = bool(result.enableajax);
            if (result.enablescript != null) setting.enablescript = bool(result.enablescript);
            if (result.strictarial  != null) setting.strictarial  = bool(result.strictarial);
            const pd = parseInt(result.delaytrans, 10);    if (!isNaN(pd)) translateDelay = Math.max(30, pd);
            const pm = parseInt(result.delaymutation, 10); if (!isNaN(pm)) deferDelay     = Math.max(20, pm);
            if (typeof result.server === 'string' && result.server.trim()) setting.stvserver = result.server.trim();
            if (typeof result.bilingualMode === 'string') setting.bilingualMode = result.bilingualMode;
            bilingual?.setMode(setting.bilingualMode);
            applyOverflowDomainOverride(result[OVERFLOW_OVERRIDE_KEY]);
            applyExcludes(result[EXCLUDES_KEY]);

            if (bool(result.showbtn) || isFilePage || isChinesePage) showBtn();

            resolve();

            if (isExcludedDomain) {
                console.info('STV: domain đang nằm trong danh sách ngoại lệ, bỏ qua dịch tự động.');
                return;
            }

            if (setting.enable) {
                startScript();
            } else if (isFilePage && isChinesePage) {
                enableRemoveOverflow = true;
                setTimeout(() => realtimeTranslate(false, true), 600);
            }
        });
    });
}

async function loadNamedata() {
    try {
        namedata = String(await getNamedata());
    } catch {
        namedata = '';
    }
    namedatacache = null;
    clearTranslationCache();
}

const settingsReady = loadNamedata().then(loadSyncSettings).catch(() => {});

chrome.storage.onChanged.addListener((changes, areaName) => {
    const bool = (v) => v === true || v === 'true';

    if (areaName === 'local' && changes.namedata) {
        namedata = typeof changes.namedata.newValue === 'string' ? changes.namedata.newValue : '';
        namedatacache = null;
        clearTranslationCache();
    }

    if (areaName === 'sync') {
        for (const key of ['enable', 'heightauto', 'widthauto', 'scaleauto', 'enableajax', 'enablescript', 'strictarial']) {
            if (changes[key]) setting[key] = bool(changes[key].newValue);
        }
        if (changes.delaytrans) translateDelay = Math.max(30, Number(changes.delaytrans.newValue) || 120);
        if (changes.delaymutation) deferDelay = Math.max(20, Number(changes.delaymutation.newValue) || 250);
        if (changes.server) {
            setting.stvserver = changes.server.newValue || 'sangtacviet.com';
            clearTranslationCache();
        }
        if (changes.overflowMode) {
            setting.overflowMode = changes.overflowMode.newValue || 'safe';
        }
        if (changes.bilingualMode) {
            setting.bilingualMode = changes.bilingualMode.newValue || 'hover';
            bilingual?.setMode(setting.bilingualMode);
        }
        enableRemoveOverflow = isOverflowEnabled();
        if (changes.strictarial) g('stv-global-styles')?.remove();
        if (changes.enable) {
            if (setting.enable && !isExcludedDomain) startScript();
            else pauseAutoTranslation();
        }
        if (changes.enableajax && setting.enableajax) attachAjaxRoot();
        if (changes.enablescript && setting.enablescript && setting.enable) invokeOnChinesePage();
        if (changes.strictarial && isChinesePage) invokeOnChinesePage();
        if (changes.namedata) loadNamedata();
        if (changes[OVERFLOW_OVERRIDE_KEY]) applyOverflowDomainOverride(changes[OVERFLOW_OVERRIDE_KEY].newValue || {});
        if (changes[EXCLUDES_KEY]) {
            applyExcludes(changes[EXCLUDES_KEY].newValue || '');
            if (!isExcludedDomain && setting.enable) triggerManualTranslation();
        }
        if (changes.showbtn) {
            const shouldShow = bool(changes.showbtn.newValue) || isFilePage || isChinesePage;
            if (shouldShow) showBtn();
            else hideBtn();
        }
    }
});

// ── Selection translation ────────────────────────────────────────
async function translateSelectedText(selectionContext) {
    const context = typeof selectionContext === 'string'
        ? { text: selectionContext, x: window.innerWidth / 2, y: window.innerHeight / 2, replaceable: false }
        : selectionContext;
    const text = context?.text?.trim();
    if (!text || !CHINESE_RE.test(text)) return;
    SelectionUI?.showTooltip('⏳ Đang dịch...', context.x, context.y, 'STV Dịch:');
    SelectionUI?.updateTooltipActions('', null);
    const result = await translateBatch([text], setting.stvserver, 'forward');
    const translated = result?.[0] || '❌ Không thể dịch đoạn này.';
    SelectionUI?.showTooltip(translated, context.x, context.y, 'STV Dịch:');
    SelectionUI?.updateTooltipActions(result?.[0] || '', result?.[0] ? context : null);
}

// ── Node filtering helpers (O(1) self checks for hot loops) ──────
function isSelfIgnored(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (SKIP_TAG_SET.has(el.tagName)) return true;
    const id = el.id;
    if (id && (id.startsWith('stv-') || id === 'surf-menubar' || id === 'mainbar')) return true;
    if (el.classList?.contains('ignore-translation')) return true;
    if (el.getAttribute?.('data-stv-ui') === 'true' || el.getAttribute?.('data-stv-ignore') === 'true') return true;
    return false;
}

function isSelfEditable(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    const tag = el.tagName;
    if (tag === 'TEXTAREA' || tag === 'INPUT') return true;
    if (el.isContentEditable) return true;
    const ce = el.getAttribute?.('contenteditable');
    return ce === '' || ce === 'true' || ce === 'plaintext-only';
}

function isIgnore(el) {
    if (!el) return false;
    if (isSelfIgnored(el)) return true;
    if (el.closest?.('[data-stv-ui="true"], [id^="stv-"], [data-stv-ignore="true"], .ignore-translation, script, style, noscript, template')) return true;
    return false;
}

function isEditableNode(node) {
    if (!node) return false;
    const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (!el) return false;
    if (isSelfEditable(el)) return true;
    if (el.closest?.('textarea, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]')) return true;
    return false;
}

function isLiveOverlayNode(node) {
    if (!node) return false;
    const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    return !!(el && el.closest?.(LIVE_OVERLAY_SELECTOR));
}

function shouldSkipObservedNode(node) {
    if (!node) return true;
    const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    return !!(el && (isIgnore(el) || isEditableNode(el)));
}

function clearTranslationMarkers() {
    q(`[${STV_NODE_ATTR}],[${STV_ATTR_ATTR}]`).forEach(el => {
        el.removeAttribute(STV_NODE_ATTR);
        el.removeAttribute(STV_ATTR_ATTR);
    });
}

function removeOverflow(specificNodes = null) {
    OverflowFix?.removeOverflow({
        setting,
        overflowDomainMode,
        uiHost,
        isIgnore,
        specificNodes
    });
}

function cancelScheduledOverflowFix() {
    pendingOverflowNodes.clear();
    if (overflowRafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(overflowRafId);
    }
    overflowRafId = null;
    if (overflowFollowupTimer !== null) {
        clearTimeout(overflowFollowupTimer);
        overflowFollowupTimer = null;
    }
}

function scheduleOverflowFix(nodes) {
    if (!enableRemoveOverflow || !OverflowFix) return;
    if (nodes && nodes.length) {
        for (let i = 0; i < nodes.length; i++) {
            const n = nodes[i];
            if (!n || n === document.head || !n.isConnected) continue;
            pendingOverflowNodes.add(n.nodeType === Node.ELEMENT_NODE ? n : (n.parentElement || n));
        }
    }
    if (overflowRafId !== null) return;
    const run = () => {
        overflowRafId = null;
        if (!enableRemoveOverflow || !isCurrentlyTranslated) {
            pendingOverflowNodes.clear();
            return;
        }
        const batch = Array.from(pendingOverflowNodes);
        pendingOverflowNodes.clear();
        if (batch.length) {
            removeOverflow(batch);
            // Follow-up check after late fonts/layout settle if page still overflows horizontally
            const docEl = document.documentElement;
            const vw = docEl?.clientWidth || window.innerWidth || 0;
            if (docEl && vw && docEl.scrollWidth > vw + 1) {
                clearTimeout(overflowFollowupTimer);
                overflowFollowupTimer = setTimeout(() => {
                    overflowFollowupTimer = null;
                    if (enableRemoveOverflow && isCurrentlyTranslated) removeOverflow(batch);
                }, 120);
            }
        }
    };
    if (typeof requestAnimationFrame === 'function') {
        overflowRafId = requestAnimationFrame(run);
    } else {
        overflowRafId = setTimeout(run, 16);
    }
}

// ── Fast single-pass DOM traversal (no redundant closest() walks) ─
function recurTraverVerified(node, nodes, texts) {
    if (node.shadowRoot) {
        knownShadowRoots.add(node.shadowRoot);
        observeTranslationRoot(node.shadowRoot);
        recurTraverVerified(node.shadowRoot, nodes, texts);
    }
    const children = node.childNodes;
    if (!children || !children.length) return;

    for (let i = 0; i < children.length; i++) {
        const child = children[i];
        const nt = child.nodeType;
        if (nt === Node.TEXT_NODE) {
            const t = child.textContent;
            if (t && CHINESE_RE.test(t) && t.trim() && !isCurrentTranslation(child)) {
                nodes.push(child);
                texts.push(t);
            }
        } else if (nt === Node.ELEMENT_NODE) {
            if (isSelfIgnored(child) || isSelfEditable(child)) continue;
            const tag = child.tagName;
            if ((tag === 'text' || tag === 'tspan') && !child.hasAttribute(STV_NODE_ATTR)) {
                const t = child.textContent;
                if (t && CHINESE_RE.test(t) && t.trim()) {
                    nodes.push(child);
                    texts.push(t);
                }
            } else {
                recurTraverVerified(child, nodes, texts);
            }
        }
    }
}

function recurTraver(node, nodes, texts) {
    if (!node) return;
    if (node.nodeType === Node.ELEMENT_NODE && (isIgnore(node) || isEditableNode(node))) return;
    recurTraverVerified(node, nodes, texts);
}

// ── Attribute collection (uses discovered ShadowRoots, zero querySelectorAll('*')) ─
function getAttrByType(el, type) {
    if (!el) return '';
    if (type === 'value') return el.value || '';
    return el.getAttribute(type) || '';
}

function setAttrByType(el, type, value) {
    if (!el) return;
    if (type === 'value') { el.value = value; return; }
    el.setAttribute(type, value);
}

function collectAttributeTexts(targets, texts, roots = null) {
    const elements = new Set();
    const visitedRoots = new Set();

    function collectRoot(root) {
        if (!root || visitedRoots.has(root)) return;
        visitedRoots.add(root);
        if (root.nodeType === Node.ELEMENT_NODE && root.matches?.(ATTR_SELECTOR)) {
            elements.add(root);
        }
        const matched = root.querySelectorAll?.(ATTR_SELECTOR);
        if (matched) {
            for (let i = 0; i < matched.length; i++) elements.add(matched[i]);
        }
        if (root.shadowRoot && !isIgnore(root)) {
            knownShadowRoots.add(root.shadowRoot);
            observeTranslationRoot(root.shadowRoot);
            collectRoot(root.shadowRoot);
        }
    }

    if (Array.isArray(roots) && roots.length) {
        for (let i = 0; i < roots.length; i++) {
            const root = roots[i];
            if (!root) continue;
            if (root.nodeType === Node.ELEMENT_NODE) {
                collectRoot(root);
            } else if (root.nodeType === Node.TEXT_NODE) {
                const p = root.parentElement;
                if (p?.matches?.(ATTR_SELECTOR)) elements.add(p);
            }
        }
        for (const shadow of knownShadowRoots) {
            if (shadow.host?.isConnected) collectRoot(shadow);
        }
    } else {
        collectRoot(document);
        for (const shadow of knownShadowRoots) {
            if (shadow.host?.isConnected) collectRoot(shadow);
        }
    }

    for (const el of elements) {
        if (isIgnore(el)) continue;
        const add = (type, val) => {
            if (!val) return;
            const records = translatedAttributes.get(el);
            const record = records?.get(type);
            if (record && val === record.translated) return;
            if (record) {
                records.delete(type);
                el.removeAttribute(`data-stv-original-${type}`);
            }
            if (CHINESE_RE.test(val)) {
                targets.push({ element: el, type, original: val });
                texts.push(val);
            }
        };
        if (el.tagName === 'INPUT' && (el.type === 'submit' || el.type === 'button')) add('value', getAttrByType(el, 'value'));
        add('placeholder', getAttrByType(el, 'placeholder'));
        add('title', getAttrByType(el, 'title'));
        if (el.tagName === 'IMG') add('alt', getAttrByType(el, 'alt'));
        add('aria-label', getAttrByType(el, 'aria-label'));
        add('data-original-title', getAttrByType(el, 'data-original-title'));
        add('data-tooltip', getAttrByType(el, 'data-tooltip'));
        add('data-tippy-content', getAttrByType(el, 'data-tippy-content'));
    }
}

// ── Network relay & batching ─────────────────────────────────────
function stvFetch(body, server) {
    return new Promise(resolve => {
        chrome.runtime.sendMessage({ type: 'stvTranslate', server, body }, res => {
            if (chrome.runtime.lastError) { resolve(null); return; }
            resolve(res?.text || null);
        });
    });
}

async function withRetry(fn, retries = 3, baseDelay = 400) {
    for (let i = 0; i < retries; i++) {
        try { const r = await fn(); if (r) return r; } catch {}
        if (i < retries - 1) await new Promise(r => setTimeout(r, baseDelay * Math.pow(2, i)));
    }
    return null;
}

function splitIntoBatches(texts) {
    const batches = [];
    let current = [];
    let currentLen = 0;
    for (let i = 0; i < texts.length; i++) {
        const t = texts[i];
        const len = t.length;
        if (current.length > 0 && (currentLen + len > MAX_BATCH_CHARS || current.length >= MAX_BATCH_ITEMS)) {
            batches.push(current);
            current = [];
            currentLen = 0;
        }
        current.push(t);
        currentLen += len + SEP.length;
    }
    if (current.length) batches.push(current);
    return batches;
}

function splitOversizedText(text, maxChars) {
    if (text.length <= maxChars) return [text];
    const chunks = [];
    let start = 0;
    while (start < text.length) {
        if (text.length - start <= maxChars) {
            chunks.push(text.slice(start));
            break;
        }
        const windowStr = text.slice(start, start + maxChars);
        let cut = Math.max(
            windowStr.lastIndexOf('\n'),
            windowStr.lastIndexOf('。'),
            windowStr.lastIndexOf('！'),
            windowStr.lastIndexOf('？'),
            windowStr.lastIndexOf('. '),
            windowStr.lastIndexOf(' ')
        );
        if (cut < Math.floor(maxChars * 0.4)) cut = maxChars;
        else cut += 1;
        chunks.push(text.slice(start, start + cut));
        start += cut;
    }
    return chunks;
}

async function translateBatch(texts, server, direction = 'forward', options = {}) {
    const revision = cacheRevision;
    const maxChars = typeof MAX_BATCH_CHARS === 'number' ? MAX_BATCH_CHARS : 4500;
    const retries = Number.isInteger(options.retries) && options.retries >= 1 ? options.retries : 3;
    const results = new Array(texts.length).fill(null);
    const uniquePositions = new Map();
    const pendingInFlight = [];
    const normalTexts = [];
    const oversizedTexts = [];

    for (let i = 0; i < texts.length; i++) {
        const text = texts[i];
        const cached = getCached(text, direction);
        if (cached !== null) {
            results[i] = cached;
            continue;
        }
        let positions = uniquePositions.get(text);
        if (!positions) {
            positions = [];
            uniquePositions.set(text, positions);
            const flightKey = `${revision}::${server}::${direction}::${text}`;
            const existingFlight = inFlightRequests.get(flightKey);
            if (existingFlight) {
                pendingInFlight.push({ text, promise: existingFlight });
            } else if (text.length > maxChars) {
                oversizedTexts.push(text);
            } else {
                normalTexts.push(text);
            }
        }
        positions.push(i);
    }

    if (!normalTexts.length && !oversizedTexts.length && !pendingInFlight.length) {
        return results;
    }

    async function requestGroup(groupTexts) {
        const preparedTexts = groupTexts.map(t => replaceName(t));
        const joined = preparedTexts.join(SEP);
        const body = 'sajax=trans&content=' + encodeURIComponent(joined);
        const responseText = retries <= 1
            ? await stvFetch(body, server)
            : await withRetry(() => stvFetch(body, server), retries);

        if (!responseText || revision !== cacheRevision) return null;
        const translated = responseText.split(SEP).map(t => replaceName(t, true));
        if (translated.length !== groupTexts.length) {
            console.warn(`STV: mismatch gửi ${groupTexts.length} nhận ${translated.length}`);
            return null;
        }
        return translated;
    }

    let failed = false;

    // 1. Register in-flight promises for new normal texts & execute in one batch
    const tasks = [];
    if (normalTexts.length) {
        const resolvers = new Map();
        for (const text of normalTexts) {
            const flightKey = `${revision}::${server}::${direction}::${text}`;
            let resolveFn;
            const promise = new Promise(res => { resolveFn = res; });
            inFlightRequests.set(flightKey, promise);
            resolvers.set(text, { flightKey, resolveFn });
        }
        tasks.push((async () => {
            try {
                const translated = await requestGroup(normalTexts);
                if (!translated) {
                    failed = true;
                    for (const { flightKey, resolveFn } of resolvers.values()) {
                        inFlightRequests.delete(flightKey);
                        resolveFn(null);
                    }
                    return;
                }
                for (let j = 0; j < normalTexts.length; j++) {
                    const orig = normalTexts[j];
                    const trans = translated[j];
                    setCache(orig, trans, direction);
                    for (const pos of uniquePositions.get(orig)) results[pos] = trans;
                    const entry = resolvers.get(orig);
                    if (entry) {
                        inFlightRequests.delete(entry.flightKey);
                        entry.resolveFn(trans);
                    }
                }
            } catch {
                failed = true;
                for (const { flightKey, resolveFn } of resolvers.values()) {
                    inFlightRequests.delete(flightKey);
                    resolveFn(null);
                }
            }
        })());
    }

    // 2. Translate oversized texts independently without breaking normal batching
    for (const orig of oversizedTexts) {
        const flightKey = `${revision}::${server}::${direction}::${orig}`;
        const promise = (async () => {
            const chunks = splitOversizedText(orig, maxChars);
            const translatedChunks = new Array(chunks.length);
            let nextIdx = 0;
            let chunkFailed = false;
            const workers = Math.min(MAX_CONCURRENT_BATCHES, chunks.length);
            await Promise.all(Array.from({ length: workers }, async () => {
                while (!chunkFailed && nextIdx < chunks.length) {
                    const idx = nextIdx++;
                    const part = await requestGroup([chunks[idx]]);
                    if (!part) { chunkFailed = true; return; }
                    translatedChunks[idx] = part[0];
                }
            }));
            if (chunkFailed || revision !== cacheRevision) return null;
            const joinedTranslation = translatedChunks.join('');
            setCache(orig, joinedTranslation, direction);
            return joinedTranslation;
        })();
        inFlightRequests.set(flightKey, promise);
        tasks.push(promise.then(trans => {
            inFlightRequests.delete(flightKey);
            if (!trans) { failed = true; return; }
            for (const pos of uniquePositions.get(orig)) results[pos] = trans;
        }));
    }

    // 3. Await any shared in-flight requests from concurrent callers
    for (const item of pendingInFlight) {
        tasks.push(item.promise.then(trans => {
            if (!trans) { failed = true; return; }
            for (const pos of uniquePositions.get(item.text)) results[pos] = trans;
        }));
    }

    await Promise.all(tasks);
    if (failed && results.every(r => r === null)) return null;
    return results;
}

// ── Apply translations & viewport-first ordering ─────────────────
function applyTranslation(nodes, texts, translated) {
    let changed = false;
    const changedTargets = [];
    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const orig = texts[i];
        const trans = translated[i];
        if (!trans || !node.isConnected) continue;
        if ((node === document.head ? document.title : node.textContent) !== orig) continue;
        translatedNodes.set(node, { original: orig, translated: trans });
        changed = true;
        if (node === document.head) {
            if (!document.head.getAttribute('data-stv-original-title')) {
                document.head.setAttribute('data-stv-original-title', orig);
            }
            document.title = trans;
            document.head.setAttribute(`${STV_NODE_ATTR}-title`, 'true');
        } else if (node.nodeType === Node.TEXT_NODE) {
            node.textContent = trans;
            node[STV_ORIG_PROP] = orig;
            node.parentElement?.setAttribute(STV_NODE_ATTR, 'true');
            if (node.parentElement) changedTargets.push(node.parentElement);
            bilingual?.record(node, orig, trans);
        } else if (node.nodeType === Node.ELEMENT_NODE) {
            if (!node.getAttribute('data-stv-original-text')) {
                node.setAttribute('data-stv-original-text', orig);
            }
            node.textContent = trans;
            node.setAttribute(STV_NODE_ATTR, 'true');
            changedTargets.push(node);
            bilingual?.record(node, orig, trans);
        }
    }
    if (changed) {
        isCurrentlyTranslated = true;
        updateBtnLabel();
        if (changedTargets.length) scheduleOverflowFix(changedTargets);
    }
    return changed;
}

function prioritizeViewportNodes(nodes, texts) {
    if (nodes.length <= MAX_BATCH_ITEMS) return { nodes, texts };
    const vh = typeof window !== 'undefined' ? window.innerHeight : 0;
    if (!vh || typeof Element === 'undefined') return { nodes, texts };

    const marginTop = -200;
    const marginBottom = vh + 400;
    const visCache = new Map();
    const visNodes = [], visTexts = [];
    const offNodes = [], offTexts = [];

    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        if (node === document.head) {
            visNodes.push(node);
            visTexts.push(texts[i]);
            continue;
        }
        const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
        let isVis = false;
        if (el && typeof el.getBoundingClientRect === 'function') {
            if (visCache.has(el)) {
                isVis = visCache.get(el);
            } else {
                const rect = el.getBoundingClientRect();
                isVis = rect.bottom >= marginTop && rect.top <= marginBottom && (rect.width > 0 || rect.height > 0);
                visCache.set(el, isVis);
            }
        }
        if (isVis) {
            visNodes.push(node);
            visTexts.push(texts[i]);
        } else {
            offNodes.push(node);
            offTexts.push(texts[i]);
        }
    }

    if (!visNodes.length || !offNodes.length) return { nodes, texts };
    return {
        nodes: visNodes.concat(offNodes),
        texts: visTexts.concat(offTexts)
    };
}

async function runConcurrentPool(items, concurrency, fn) {
    let next = 0;
    const workerCount = Math.min(concurrency, items.length);
    await Promise.all(Array.from({ length: workerCount }, async () => {
        while (next < items.length) {
            const idx = next++;
            const shouldStop = await fn(items[idx], idx);
            if (shouldStop === true) return;
        }
    }));
}

function resumeAutoTranslation() { autoTranslatePaused = false; }

function pauseAutoTranslation() {
    translationGeneration++;
    translationPending = false;
    autoTranslatePaused = true;
    inFlightRequests.clear();
}

async function triggerManualTranslation(options = {}) {
    await Promise.race([settingsReady, new Promise(r => setTimeout(r, 300))]);
    undoTranslation();
    if (!isExcludedDomain) {
        manualSessionActive = true;
        resumeAutoTranslation();
    }
    clearTranslationMarkers();
    if (options.showFeedback) SelectionUI?.showToast('STV: Đang dịch...', 4000);
    const result = await realtimeTranslate(true, true);
    if (options.showFeedback && result && !result.aborted) {
        if (result.failedBatches > 0 && result.translatedCount === 0) {
            SelectionUI?.showToast('STV: Lỗi kết nối máy chủ dịch', 2200);
        } else if (result.translatedCount === 0) {
            SelectionUI?.showToast('STV: Không có chữ Trung để dịch', 1600);
        } else if (result.failedBatches > 0) {
            SelectionUI?.showToast(`STV: Đã dịch một phần (${result.failedBatches} gói lỗi)`, 2200);
        } else {
            SelectionUI?.showToast('STV: Đã dịch xong', 1300);
        }
    }
    return result;
}

async function realtimeTranslate(defered, fromButton = false, specificNodes = null) {
    const autoAllowed = setting.enable || (typeof manualSessionActive !== 'undefined' && manualSessionActive);
    if (!fromButton && (isExcludedDomain || !autoAllowed || autoTranslatePaused)) {
        return { ok: true, translatedCount: 0, failedBatches: 0, aborted: false };
    }
    if (realtimeTranslateLock) {
        // If current lock belongs to an obsolete generation, allow manual triggers to supersede immediately!
        if (fromButton && activeTranslationGeneration === translationGeneration) {
            const queuedGeneration = translationGeneration;
            await new Promise(resolve => translationWaiters.push(resolve));
            if (queuedGeneration !== translationGeneration) {
                return { ok: false, translatedCount: 0, failedBatches: 0, aborted: true };
            }
            return realtimeTranslate(defered, fromButton, specificNodes);
        } else if (!fromButton) {
            translationPending = true;
            return { ok: true, translatedCount: 0, failedBatches: 0, aborted: false };
        }
    }

    const generation = translationGeneration;
    realtimeTranslateLock = true;
    activeTranslationGeneration = generation;

    let translatedCount = 0;
    let failedBatches = 0;
    let aborted = false;

    try {
        if (translatedNodes.size > 500) pruneDisconnectedTracking();
        if (isChinesePage) attachAjaxRoot();

        let nodes = [];
        let texts = [];
        if (specificNodes?.length) {
            for (let i = 0; i < specificNodes.length; i++) {
                const node = specificNodes[i];
                if (!node || !node.isConnected) continue;
                if (node.nodeType === Node.TEXT_NODE) {
                    const t = node.textContent;
                    if (t && CHINESE_RE.test(t) && t.trim() && !isCurrentTranslation(node)) {
                        const par = node.parentElement;
                        if (par && !isIgnore(par) && !isEditableNode(par) && !SKIP_TAG_SET.has(par.tagName)) {
                            nodes.push(node);
                            texts.push(t);
                        }
                    }
                } else {
                    recurTraver(node, nodes, texts);
                }
            }
        } else {
            if (document.body) recurTraver(document.body, nodes, texts);
            if (document.title && CHINESE_RE.test(document.title) && !isCurrentTranslation(document.head)) {
                nodes.push(document.head);
                texts.push(document.title);
            }
        }

        const attrTargets = [];
        const attrTexts = [];
        collectAttributeTexts(attrTargets, attrTexts, specificNodes);

        if (texts.length > 0 && !isChinesePage) {
            let chineseCharCount = 0;
            for (let i = 0; i < texts.length && chineseCharCount < 10; i++) {
                const matches = texts[i].match(/[\u3400-\u9FBF]/g);
                if (matches) chineseCharCount += matches.length;
            }
            if (chineseCharCount >= 10) isChinesePage = true;
        }

        if (texts.length > 0 && !specificNodes) {
            const ordered = prioritizeViewportNodes(nodes, texts);
            nodes = ordered.nodes;
            texts = ordered.texts;
        }

        // Build unified job list: text batches first (viewport-prioritized), then attribute batches
        const jobs = [];
        if (texts.length > 0) {
            const batches = splitIntoBatches(texts);
            let offset = 0;
            for (const batch of batches) {
                jobs.push({
                    kind: 'text',
                    batch,
                    targets: nodes.slice(offset, offset + batch.length),
                    offset
                });
                offset += batch.length;
            }
        }
        if (attrTexts.length > 0) {
            const attrBatches = splitIntoBatches(attrTexts);
            let attrOffset = 0;
            for (const batch of attrBatches) {
                jobs.push({
                    kind: 'attr',
                    batch,
                    targets: attrTargets.slice(attrOffset, attrOffset + batch.length),
                    offset: attrOffset
                });
                attrOffset += batch.length;
            }
        }

        if (jobs.length > 0) {
            await runConcurrentPool(jobs, MAX_CONCURRENT_BATCHES, async (job) => {
                if (aborted || generation !== translationGeneration || (!fromButton && isExcludedDomain)) {
                    aborted = true;
                    return true;
                }
                const translated = await translateBatch(job.batch, setting.stvserver);
                if (generation !== translationGeneration || (!fromButton && isExcludedDomain)) {
                    aborted = true;
                    return true;
                }
                if (!translated) {
                    failedBatches++;
                    console.error('STV: Batch lỗi offset:', job.offset);
                    return false;
                }
                if (job.kind === 'text') {
                    applyTranslation(job.targets, job.batch, translated);
                    for (let i = 0; i < translated.length; i++) {
                        if (translated[i]) translatedCount++;
                    }
                } else if (translated.length === job.targets.length) {
                    let attrChanged = false;
                    for (let i = 0; i < job.targets.length; i++) {
                        const { element: el, type, original } = job.targets[i];
                        const trans = translated[i];
                        if (!trans || !el.isConnected || getAttrByType(el, type) !== original) continue;
                        const done = new Set((el.getAttribute(STV_ATTR_ATTR) || '').split(',').filter(Boolean));
                        done.add(type);
                        el.setAttribute(STV_ATTR_ATTR, [...done].join(','));
                        if (el.getAttribute(`data-stv-original-${type}`) === null) {
                            el.setAttribute(`data-stv-original-${type}`, original);
                        }
                        let records = translatedAttributes.get(el);
                        if (!records) translatedAttributes.set(el, records = new Map());
                        records.set(type, { original, translated: trans });
                        setAttrByType(el, type, trans);
                        translatedCount++;
                        attrChanged = true;
                    }
                    if (attrChanged) {
                        isCurrentlyTranslated = true;
                        updateBtnLabel();
                    }
                }
                return false;
            });

            if (aborted) return { ok: false, translatedCount, failedBatches, aborted: true };
            if (translatedCount > 0 || isChinesePage) {
                if (typeof enableRemoveOverflow !== 'undefined' && enableRemoveOverflow && typeof removeOverflow === 'function') {
                    removeOverflow(specificNodes);
                }
                if (!specificNodes && typeof invokeOnChinesePage === 'function') invokeOnChinesePage();
            }
        } else if (!specificNodes && (isChinesePage || (typeof manualSessionActive !== 'undefined' && manualSessionActive))) {
            if (typeof enableRemoveOverflow !== 'undefined' && enableRemoveOverflow && typeof removeOverflow === 'function') {
                removeOverflow();
            }
            if (typeof invokeOnChinesePage === 'function') invokeOnChinesePage();
        }

        return { ok: failedBatches === 0, translatedCount, failedBatches, aborted: false };
    } finally {
        if (activeTranslationGeneration === generation) {
            realtimeTranslateLock = false;
            translationWaiters.splice(0).forEach(resolve => resolve());
            if (translationPending && !autoTranslatePaused && !isExcludedDomain) {
                translationPending = false;
                setTimeout(() => realtimeTranslate(true, false), translateDelay);
            }
        }
    }
}

// ── AJAX hook ────────────────────────────────────────────────────
function _attachAjaxInPage() {
    const orig = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function () {
        this.addEventListener('loadend', function () {
            if (this.responseText?.length > 10) {
                document.dispatchEvent(new CustomEvent('CallTranslator'));
            }
        });
        orig.apply(this, arguments);
    };
}

let ajaxRootAttached = false;
function attachAjaxRoot() {
    if (!setting.enableajax || ajaxRootAttached) return;
    runOnMainContext(`(${_attachAjaxInPage.toString()})()`);
    document.addEventListener('CallTranslator', () => {
        if (!setting.enableajax || autoTranslatePaused) return;
        setTimeout(() => realtimeTranslate(false), 0);
    });
    ajaxRootAttached = true;
}

// ── Dynamic MutationObserver, Live Overlays & Video Cues ─────────
let observerAttached = false;
let translationObserver;
const observedTranslationRoots = new WeakSet();
const observedVideoTracks = new WeakSet();
const translatedCues = new Map();

function applyCachedLiveNode(node) {
    if (!node || !node.isConnected) return false;
    if (node.nodeType === Node.TEXT_NODE) {
        const t = node.textContent;
        if (!t?.trim() || !CHINESE_RE.test(t) || isCurrentTranslation(node)) return true;
        const cached = getCached(t, 'forward');
        if (cached !== null) {
            applyTranslation([node], [t], [cached]);
            return true;
        }
        return false;
    }
    return false;
}

async function translateLiveNodes(targetNodes) {
    const autoAllowed = setting.enable || manualSessionActive;
    if (isExcludedDomain || !autoAllowed || autoTranslatePaused) return;
    const generation = translationGeneration;
    const nodes = [];
    const texts = [];
    for (let i = 0; i < targetNodes.length; i++) {
        const node = targetNodes[i];
        if (!node || !node.isConnected || shouldSkipObservedNode(node)) continue;
        if (node.nodeType === Node.TEXT_NODE) {
            const t = node.textContent;
            if (t && CHINESE_RE.test(t) && t.trim() && !isCurrentTranslation(node)) {
                nodes.push(node);
                texts.push(t);
            }
        } else {
            recurTraver(node, nodes, texts);
        }
    }
    if (!texts.length) return;
    const batches = splitIntoBatches(texts);
    let offset = 0;
    const jobs = batches.map(batch => {
        const batchNodes = nodes.slice(offset, offset + batch.length);
        offset += batch.length;
        return { batch, batchNodes };
    });
    await runConcurrentPool(jobs, MAX_LIVE_CONCURRENT_BATCHES, async ({ batch, batchNodes }) => {
        if (generation !== translationGeneration || isExcludedDomain || autoTranslatePaused) return true;
        const translated = await translateBatch(batch, setting.stvserver, 'forward', { retries: 1 });
        if (generation !== translationGeneration || isExcludedDomain || autoTranslatePaused) return true;
        if (translated) applyTranslation(batchNodes, batch, translated);
        return false;
    });
}

async function translateActiveCues(track) {
    if (!track?.activeCues?.length || isExcludedDomain || !setting.enable || autoTranslatePaused) return;
    const generation = translationGeneration;
    const cues = [];
    const texts = [];
    for (let i = 0; i < track.activeCues.length; i++) {
        const cue = track.activeCues[i];
        const text = cue?.text;
        if (!text || !CHINESE_RE.test(text)) continue;
        const record = translatedCues.get(cue);
        if (record && record.translated === text) continue;
        const cached = getCached(text, 'forward');
        if (cached !== null) {
            translatedCues.set(cue, { original: text, translated: cached });
            cue.text = cached;
            continue;
        }
        cues.push(cue);
        texts.push(text);
    }
    if (!texts.length) return;
    const translated = await translateBatch(texts, setting.stvserver, 'forward', { retries: 1 });
    if (!translated || generation !== translationGeneration || isExcludedDomain || autoTranslatePaused) return;
    for (let i = 0; i < cues.length; i++) {
        if (!translated[i] || cues[i].text !== texts[i]) continue;
        translatedCues.set(cues[i], { original: texts[i], translated: translated[i] });
        cues[i].text = translated[i];
    }
}

function attachVideoTextTracks(root) {
    if (!root) return;
    let videos;
    if (root.tagName === 'VIDEO') {
        videos = [root];
    } else if (typeof root.getElementsByTagName === 'function') {
        videos = root.getElementsByTagName('video');
    } else if (typeof root.querySelectorAll === 'function') {
        videos = root.querySelectorAll('video');
    } else {
        return;
    }
    for (let v = 0; v < videos.length; v++) {
        const tracks = videos[v].textTracks;
        if (!tracks) continue;
        const bindTrack = (track) => {
            if (!track || observedVideoTracks.has(track)) return;
            observedVideoTracks.add(track);
            track.addEventListener('cuechange', () => { translateActiveCues(track); });
            if (track.activeCues?.length) translateActiveCues(track);
        };
        for (let i = 0; i < tracks.length; i++) bindTrack(tracks[i]);
        if (!observedVideoTracks.has(tracks) && typeof tracks.addEventListener === 'function') {
            observedVideoTracks.add(tracks);
            tracks.addEventListener('addtrack', (ev) => bindTrack(ev.track));
        }
    }
}

function observeTranslationRoot(root) {
    if (!translationObserver || !root || observedTranslationRoots.has(root)) return;
    observedTranslationRoots.add(root);
    translationObserver.observe(root, {
        childList: true, subtree: true, characterData: true, attributes: true,
        attributeFilter: ['title', 'placeholder', 'alt', 'aria-label', 'data-original-title', 'data-tooltip', 'data-tippy-content', 'value']
    });
    attachVideoTextTracks(root);
}

function dedupePendingNodes(nodeSet) {
    const result = [];
    for (const node of nodeSet) {
        if (!node || !node.isConnected) continue;
        let ancestorQueued = false;
        let p = node.parentElement;
        while (p) {
            if (nodeSet.has(p)) { ancestorQueued = true; break; }
            p = p.parentElement;
        }
        if (!ancestorQueued) result.push(node);
    }
    return result;
}

function invokeOnChinesePage() {
    if (setting.enablescript && !observerAttached) {
        const pending = new Set();
        const livePending = new Set();
        let timer = null;
        let liveTimer = null;

        const flushLive = () => {
            liveTimer = null;
            if (!setting.enablescript || autoTranslatePaused || isExcludedDomain) {
                livePending.clear();
                return;
            }
            const arr = dedupePendingNodes(livePending);
            livePending.clear();
            if (arr.length) translateLiveNodes(arr);
        };

        const flush = () => {
            timer = null;
            if (!setting.enablescript || autoTranslatePaused) {
                pending.clear();
                return;
            }
            const deduped = dedupePendingNodes(pending);
            pending.clear();
            const fresh = deduped.filter(n => {
                if (shouldSkipObservedNode(n)) return false;
                if (n.nodeType === Node.TEXT_NODE) return !isCurrentTranslation(n);
                return true;
            });
            if (fresh.length) realtimeTranslate(false, false, fresh);
        };

        const queueNode = (n) => {
            if (!n) return 0;
            // Fast path for text nodes: skip non-Chinese & already-translated text in O(1)
            if (n.nodeType === Node.TEXT_NODE) {
                const t = n.textContent;
                if (!t || !CHINESE_RE.test(t) || isCurrentTranslation(n)) return 0;
            }
            if (shouldSkipObservedNode(n)) return 0;
            if (n.nodeType === Node.ELEMENT_NODE) {
                if (n.tagName === 'VIDEO' || n.getElementsByTagName?.('video')?.length > 0) {
                    attachVideoTextTracks(n);
                }
            }
            if (isLiveOverlayNode(n)) {
                if (applyCachedLiveNode(n)) return 0;
                livePending.add(n);
                return 2;
            }
            pending.add(n);
            return 1;
        };

        const observer = new MutationObserver(list => {
            if (autoTranslatePaused || isExcludedDomain || !setting.enablescript) return;
            let changed = false;
            let liveChanged = false;
            for (let i = 0; i < list.length; i++) {
                const m = list[i];
                if (m.type === 'childList') {
                    const added = m.addedNodes;
                    for (let j = 0; j < added.length; j++) {
                        const kind = queueNode(added[j]);
                        if (kind === 1) changed = true;
                        else if (kind === 2) liveChanged = true;
                    }
                } else if (m.type === 'characterData') {
                    const kind = queueNode(m.target);
                    if (kind === 1) changed = true;
                    else if (kind === 2) liveChanged = true;
                } else if (m.type === 'attributes') {
                    const target = m.target;
                    if (target && !shouldSkipObservedNode(target)) {
                        const attrVal = getAttrByType(target, m.attributeName);
                        if (attrVal && CHINESE_RE.test(attrVal)) {
                            pending.add(target);
                            changed = true;
                        }
                    }
                }
            }
            if (liveChanged && !liveTimer) {
                liveTimer = setTimeout(flushLive, LIVE_DEBOUNCE_MS);
            }
            if (changed) {
                clearTimeout(timer);
                timer = setTimeout(() =>
                    'requestIdleCallback' in window
                        ? requestIdleCallback(flush, { timeout: 150 })
                        : flush()
                , deferDelay);
            }
        });
        translationObserver = observer;
        observeTranslationRoot(document.body || document.documentElement);
        observerAttached = true;
    }

    if (isChinesePage && !g('stv-global-styles')) {
        const css = document.createElement('style');
        css.id = 'stv-global-styles';
        const ff = setting.strictarial ? 'Arial, sans-serif !important' : 'Arial, sans-serif';
        css.textContent = `[${STV_NODE_ATTR}]:not(i):not(svg):not(svg *){font-family:${ff};}`;
        document.head.appendChild(css);
    }
}

// ── Undo Engine ──────────────────────────────────────────────────
function undoTranslation() {
    manualSessionActive = false;
    pauseAutoTranslation();
    cancelScheduledOverflowFix();
    bilingual?.clear();
    g('stv-global-styles')?.remove();
    for (const [node, record] of translatedNodes) {
        const current = node === document.head ? document.title : node.textContent;
        if (current === record.translated) {
            if (node === document.head) document.title = record.original;
            else node.textContent = record.original;
        }
        delete node[STV_ORIG_PROP];
        if (node.nodeType === Node.ELEMENT_NODE) {
            node.removeAttribute(STV_NODE_ATTR);
            node.removeAttribute('data-stv-original-text');
        }
        node.parentElement?.removeAttribute(STV_NODE_ATTR);
    }
    translatedNodes.clear();
    for (const [el, records] of translatedAttributes) {
        for (const [type, record] of records) {
            if (getAttrByType(el, type) === record.translated) setAttrByType(el, type, record.original);
            el.removeAttribute(`data-stv-original-${type}`);
        }
        el.removeAttribute(STV_ATTR_ATTR);
    }
    translatedAttributes.clear();
    document.head.removeAttribute('data-stv-original-title');
    document.head.removeAttribute(`${STV_NODE_ATTR}-title`);
    OverflowFix?.restoreOverflowStyles();
    for (const [cue, record] of translatedCues) {
        if (cue.text === record.translated) cue.text = record.original;
    }
    translatedCues.clear();
    isCurrentlyTranslated = false;
    updateBtnLabel();
}

// ── Reliable Hotkeys (Window Capture + IME/Layout Safe + Dedup + Multi-frame Sync) ─
let lastHotkeyAt = 0;
let lastHotkeyAction = '';
let lastHotkeySource = '';

function shouldAcceptHotkey(action, source = 'keydown') {
    const now = Date.now();
    const elapsed = now - lastHotkeyAt;
    if (action === lastHotkeyAction) {
        if (source !== lastHotkeySource && elapsed < HOTKEY_DEDUP_MS) return false;
        if (source === lastHotkeySource && elapsed < 120) return false;
    }
    lastHotkeyAt = now;
    lastHotkeyAction = action;
    lastHotkeySource = source;
    return true;
}

function getHotkeyActionFromEvent(e) {
    if (!e || e.repeat) return null;
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null;
    const code = e.code || '';
    const key = typeof e.key === 'string' ? e.key.toLowerCase() : '';
    if (code === 'KeyZ' || key === 'z') return 'toggle-translate';
    if (code === 'KeyA' || key === 'a') return 'force-translate';
    return null;
}

function executeHotkeyAction(action, { syncOtherFrames = false, showFeedback = true, source = 'keydown' } = {}) {
    if (!shouldAcceptHotkey(action, source)) return false;

    const isActive = isCurrentlyTranslated || (realtimeTranslateLock && !autoTranslatePaused);
    let resolvedAction;

    if (action === 'toggle-translate') {
        resolvedAction = isActive ? 'undoTranslation' : 'translatePage';
    } else if (action === 'force-translate') {
        resolvedAction = 'translatePage';
    } else {
        return false;
    }

    if (resolvedAction === 'undoTranslation') {
        undoTranslation();
        if (showFeedback) SelectionUI?.showToast('STV: Đã hoàn tác', 1300);
    } else {
        triggerManualTranslation({ showFeedback });
    }

    if (syncOtherFrames && chrome?.runtime?.sendMessage) {
        try {
            chrome.runtime.sendMessage({
                type: 'stvHotkeySync',
                resolvedAction,
                commandName: action
            }, () => { void chrome.runtime?.lastError; });
        } catch {}
    }
    return true;
}

window.addEventListener('keydown', (e) => {
    const action = getHotkeyActionFromEvent(e);
    if (!action) return;
    const target = e.target;
    if (target && typeof target.closest === 'function' && target.closest('[data-stv-ui]')) return;

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    executeHotkeyAction(action, { syncOtherFrames: true, showFeedback: window === window.top, source: 'keydown' });
}, true);

// ── Background message router (context menu, commands, popup) ────
let clickedEl = null;
document.addEventListener('contextmenu', e => {
    clickedEl = e.target;
    SelectionUI?.setLastSelectionContext(getCurrentSelectionContext(e.target));
}, true);

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request?.action === 'getTranslationState') {
        const isActive = isCurrentlyTranslated || (realtimeTranslateLock && !autoTranslatePaused);
        sendResponse({ ok: true, isActive, isCurrentlyTranslated });
        return true;
    }
    if (request?.action === 'applyNamedataAndTranslate') {
        if (typeof request.namedata === 'string') {
            namedata = request.namedata;
            namedatacache = null;
            clearTranslationCache();
        }
        Promise.resolve(triggerManualTranslation()).then(
            (res) => sendResponse({ ok: res?.ok !== false, failedBatches: res?.failedBatches || 0 }),
            () => sendResponse({ ok: false })
        );
        return true;
    }
    if (request?.action === 'translatePage') {
        const cmd = request.commandName || 'force-translate';
        const accepted = request.fromCommand ? shouldAcceptHotkey(cmd, 'command') : true;
        if (accepted) {
            triggerManualTranslation({ showFeedback: !!request.showFeedback && window === window.top });
        }
        sendResponse({ ok: true });
        return true;
    }
    if (request?.action === 'undoTranslation') {
        const cmd = request.commandName || 'toggle-translate';
        const accepted = request.fromCommand ? shouldAcceptHotkey(cmd, 'command') : true;
        if (accepted) {
            undoTranslation();
            if (request.showFeedback && window === window.top) SelectionUI?.showToast('STV: Đã hoàn tác', 1300);
        }
        sendResponse({ ok: true });
        return true;
    }
    if (request?.action === 'toggleTranslate') {
        executeHotkeyAction('toggle-translate', {
            syncOtherFrames: false,
            showFeedback: !!request.showFeedback && window === window.top,
            source: request.fromCommand ? 'command' : 'message'
        });
        sendResponse({ ok: true });
        return true;
    }
    if (request?.action === 'translateSelection') {
        const selectionContext = SelectionUI?.getLastSelectionContext() || getCurrentSelectionContext(clickedEl);
        const fallbackText = request.selectionText || window.getSelection()?.toString().trim() || '';
        const targetContext = selectionContext?.text
            ? selectionContext
            : (fallbackText ? {
                kind: 'document', text: fallbackText, replaceable: false,
                x: window.innerWidth / 2 - 210, y: window.innerHeight / 2
            } : null);
        if (targetContext?.text && CHINESE_RE.test(targetContext.text)) {
            translateSelectedText(targetContext);
        }
        sendResponse({ ok: true });
        return true;
    }
    if (request?.action === 'copyToClipboard') {
        navigator.clipboard?.writeText(request.text || '').catch(() => {});
        sendResponse({ ok: true });
        return true;
    }
    if (request === 'copySelected') {
        if (!clickedEl) { sendResponse({ value: '' }); return true; }
        function findOrig(el) {
            let t = '';
            for (const c of el.childNodes ?? []) {
                if (c.nodeType === Node.TEXT_NODE) t += c[STV_ORIG_PROP] || c.textContent;
                else if (c.nodeType === Node.ELEMENT_NODE) t += findOrig(c);
            }
            return t;
        }
        sendResponse({ value: (findOrig(clickedEl) || clickedEl.textContent || '').trim() });
        return true;
    }
    if (request === 'copyName') {
        if (!clickedEl) { sendResponse({ chi: '', vi: '' }); return true; }
        function findChiVi(el, chi, vi) {
            for (const c of el.childNodes ?? []) {
                if (c.nodeType === Node.TEXT_NODE) {
                    chi.t += c[STV_ORIG_PROP] || c.textContent;
                    vi.t += c.textContent;
                } else if (c.nodeType === Node.ELEMENT_NODE) {
                    findChiVi(c, chi, vi);
                }
            }
        }
        const chi = { t: '' };
        const vi = { t: '' };
        findChiVi(clickedEl, chi, vi);
        sendResponse({ chi: chi.t.trim(), vi: vi.t.trim() });
        return true;
    }
    return false;
});

function startScript() {
    if (!setting.enable) return;
    enableRemoveOverflow = isOverflowEnabled();
    resumeAutoTranslation();
    invokeOnChinesePage();
    setTimeout(() => realtimeTranslate(false), 150);
    if (proxyRewriter && (location.search.includes('stv_url=') || location.search.includes('url='))) {
        proxyRewriter.attachAll();
    }
}
