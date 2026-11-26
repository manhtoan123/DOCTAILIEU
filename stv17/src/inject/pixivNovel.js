(function (root) {
    'use strict';

    const CONFIG = {
        INCLUDE_TITLE_IN_INPUT: true,
        FETCH_TIMEOUT_MS: 15000,
        FETCH_MAX_RETRIES: 2,
        CACHE_TTL_MS: 10 * 60 * 1000,
        CACHE_MAX_ITEMS: 20,
        MAX_FILENAME_TITLE_LEN: 60,
        MAX_IMAGES: 40,
        MAX_ILLUST_LOOKUPS: 15
    };

    const WIDGET_ID = 'stv-pixiv-widget';
    const TOGGLE_BTN_ID = 'stv-pixiv-toggle-btn';
    const MENU_ID = 'stv-pixiv-menu';
    const COPY_BTN_ID = 'stv-pixiv-copy-file-btn';
    const DICH_BTN_ID = 'stv-pixiv-dich-tam-btn';
    const DL_BTN_ID = 'stv-pixiv-dl-file-btn';
    const TOAST_BOX_ID = 'stv-pixiv-toast-box';
    const CLIP_META_KEY = 'stvPixivClipMeta';
    const USE_HELPER_KEY = 'stvPixivUseLocalHelper';

    let cachedClipMeta = null;
    let useLocalHelper = true;
    let bypassFilePasteUntil = 0;

    function getChrome() {
        return typeof root.chrome !== 'undefined' ? root.chrome : (typeof chrome !== 'undefined' ? chrome : null);
    }

    function computeFingerprint(str) {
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
                // Ignore invalid URL
            }
        }
        return '';
    }

    function collectPixivIllustIds(rawContent = '') {
        const ids = [];
        const seen = new Set();
        const re = /\[pixivimage:(\d+)(?:-\d+)?\]/gi;
        for (const match of String(rawContent).matchAll(re)) {
            const id = match[1];
            if (!id || seen.has(id)) continue;
            seen.add(id);
            ids.push(id);
            if (ids.length >= CONFIG.MAX_ILLUST_LOOKUPS) break;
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
            if (!item || !item.id || !item.url || images.length >= CONFIG.MAX_IMAGES) return false;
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
            const pageEntry = pages[pageNum - 1] || pages[0];
            const urls = pageEntry?.urls || {};
            const url = pickSafePximgUrl([urls.regular, urls.original, urls.small]);
            if (!url) return '';
            const id = `pixiv-il-${illustId}-${pageNum}`;
            if (!pushImage({ id, url, alt: `Pixiv illust ${illustId}`, kind: 'illust' })) return '';
            return `\n\n[[IMG:${id}]]\n\n`;
        });

        const text = cleanPixivNovelMarkup(marked);
        return { text, images };
    }

    function isCompactViewport() {
        if (typeof window === 'undefined') return false;
        const w = Number(window.innerWidth) || Number(document?.documentElement?.clientWidth) || 0;
        if (w > 0 && w <= 768) return true;
        try {
            if (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) {
                return true;
            }
        } catch {
            // Ignore
        }
        return false;
    }

    function buildSafeFilename(payload) {
        const id = payload?.novelId || 'novel';
        const rawTitle = String(payload?.title || '')
            .replace(/[\u0000-\u001f\u007f]/g, '')
            .replace(/[\\/:*?"<>|]/g, '_')
            .replace(/\s+/g, ' ')
            .trim()
            .replace(/[. ]+$/g, '');

        const clipped = rawTitle
            .slice(0, CONFIG.MAX_FILENAME_TITLE_LEN)
            .trim()
            .replace(/[. ]+$/g, '');

        let base = clipped ? `${clipped}_${id}` : `pixiv_novel_${id}`;
        if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(base)) {
            base = `novel_${base}`;
        }
        return `${base}.txt`;
    }

    function buildCopyText(payload) {
        if (!payload) return '';
        const bodyText = String(payload.text || '').replace(/\r\n?/g, '\n').trim();
        if (!CONFIG.INCLUDE_TITLE_IN_INPUT) return bodyText;
        const title = String(payload.title || '').trim();
        if (!title) return bodyText;
        return `【${title}】\n\n${bodyText}`.trim();
    }

    function loadClipMetaFromStorage() {
        const c = getChrome();
        if (!c?.storage?.local?.get) return;
        c.storage.local.get([CLIP_META_KEY, USE_HELPER_KEY], (items) => {
            if (!items) return;
            cachedClipMeta = items[CLIP_META_KEY] || null;
            if (typeof items[USE_HELPER_KEY] === 'boolean') {
                useLocalHelper = items[USE_HELPER_KEY];
            }
        });
    }

    function saveClipMeta(meta) {
        cachedClipMeta = meta || null;
        const c = getChrome();
        if (!c?.storage?.local) return;
        if (meta) {
            c.storage.local.set({ [CLIP_META_KEY]: meta });
        } else if (typeof c.storage.local.remove === 'function') {
            c.storage.local.remove([CLIP_META_KEY]);
        } else {
            c.storage.local.set({ [CLIP_META_KEY]: null });
        }
    }

    function sendRuntimeMessage(message) {
        return new Promise((resolve) => {
            const c = getChrome();
            if (!c?.runtime?.sendMessage) {
                resolve({ ok: false, error: 'runtime_unavailable' });
                return;
            }
            c.runtime.sendMessage(message, (resp) => {
                if (c.runtime?.lastError) {
                    resolve({ ok: false, error: c.runtime.lastError.message });
                    return;
                }
                resolve(resp || { ok: false });
            });
        });
    }

    function showToast(message, type = 'info', duration = 3000) {
        if (typeof document === 'undefined') return;
        const mount = document.body || document.documentElement;
        if (!mount) return;

        let box = document.getElementById(TOAST_BOX_ID);
        if (!box) {
            box = document.createElement('div');
            box.id = TOAST_BOX_ID;
            box.setAttribute('data-stv-ui', 'true');
            box.style.cssText = [
                'position:fixed',
                'right:16px',
                'bottom:16px',
                'z-index:2147483647',
                'display:flex',
                'flex-direction:column',
                'align-items:flex-end',
                'gap:8px',
                'pointer-events:none',
                'box-sizing:border-box',
                'margin:0',
                'padding:0'
            ].join(';');
            mount.appendChild(box);
        }

        const item = document.createElement('div');
        item.setAttribute('data-stv-ui', 'true');
        const bg = type === 'error' ? '#ef4444' : type === 'success' ? '#10b981' : '#3b82f6';
        item.textContent = message;
        item.style.cssText = [
            'max-width:min(440px,90vw)',
            'background:' + bg,
            'color:#fff',
            'padding:10px 14px',
            'border-radius:10px',
            'font:600 13px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
            'box-shadow:0 10px 24px rgba(0,0,0,.25)',
            'pointer-events:auto',
            'box-sizing:border-box',
            'margin:0',
            'text-align:left',
            'letter-spacing:normal',
            'word-break:break-word',
            'opacity:1',
            'transition:opacity .2s ease'
        ].join(';');

        box.appendChild(item);
        setTimeout(() => {
            item.style.opacity = '0';
            setTimeout(() => {
                item.remove();
                if (box.childElementCount === 0) box.remove();
            }, 220);
        }, duration);
    }

    function createFilePasteEvent(file) {
        const dt = new DataTransfer();
        dt.items.add(file);
        const evt = new ClipboardEvent('paste', {
            bubbles: true,
            cancelable: true,
            composed: true,
            clipboardData: dt
        });
        if (!evt.clipboardData || evt.clipboardData.files.length === 0) {
            try {
                evt.clipboardData?.items?.add(file);
            } catch {
                try {
                    Object.defineProperty(evt, 'clipboardData', { value: dt, configurable: true });
                } catch {
                    // ignore
                }
            }
        }
        return evt;
    }

    function registerBrowserFilePasteInterceptor() {
        if (typeof window === 'undefined') return;
        loadClipMetaFromStorage();
        const c = getChrome();
        if (c?.storage?.onChanged?.addListener) {
            c.storage.onChanged.addListener((changes, areaName) => {
                if (areaName && areaName !== 'local') return;
                if (changes[CLIP_META_KEY]) cachedClipMeta = changes[CLIP_META_KEY].newValue || null;
                if (changes[USE_HELPER_KEY] && typeof changes[USE_HELPER_KEY].newValue === 'boolean') {
                    useLocalHelper = changes[USE_HELPER_KEY].newValue;
                }
            });
        }

        window.addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && (e.code === 'KeyV' || e.key.toLowerCase() === 'v')) {
                bypassFilePasteUntil = Date.now() + 800;
            }
        }, true);

        window.addEventListener('paste', (e) => {
            if (!e.isTrusted || Date.now() < bypassFilePasteUntil) return;
            const cd = e.clipboardData;
            if (!cd) return;
            if (cd.files && cd.files.length > 0) return;
            const meta = cachedClipMeta;
            if (!meta || !meta.filename || !meta.fingerprint || !meta.length) return;
            const rawText = cd.getData('text/plain');
            if (!rawText) return;
            const normalized = rawText.replace(/\r\n?/g, '\n');
            if (normalized.length !== meta.length) return;
            if (computeFingerprint(normalized) !== meta.fingerprint) return;

            e.preventDefault();
            e.stopImmediatePropagation();

            const file = new File([normalized], meta.filename, {
                type: 'text/plain',
                lastModified: meta.copiedAt || Date.now()
            });

            const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
            const target = (path[0] instanceof EventTarget ? path[0] : null)
                || (e.target instanceof EventTarget ? e.target : null)
                || document.activeElement
                || document.body;

            if (target instanceof HTMLInputElement && target.type === 'file') {
                const dt = new DataTransfer();
                dt.items.add(file);
                target.files = dt.files;
                target.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
                target.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
                showToast(`Đã chèn file: ${meta.filename}`, 'success');
                return;
            }

            if (target) {
                target.dispatchEvent(createFilePasteEvent(file));
                showToast(`Đã dán file: ${meta.filename} (Ctrl+Shift+V để dán chữ)`, 'info', 2600);
            }
        }, true);
    }

    function getNovelIdFromUrl(urlObj) {
        const loc = urlObj || (typeof location !== 'undefined' ? location : null);
        if (!loc || loc.hostname !== 'www.pixiv.net') return null;
        if (!/(?:^|\/)novel\/show\.php$/i.test(loc.pathname)) return null;
        const id = new URLSearchParams(loc.search).get('id');
        return id && /^\d+$/.test(id) ? id : null;
    }

    function createPixivPageController() {
        const novelCache = new Map();
        const inFlightRequests = new Map();
        let isBusy = false;
        let activeCopySeq = 0;
        let btnResetTimer = null;
        let lastNovelId = null;

        function getCachedNovel(novelId) {
            const entry = novelCache.get(novelId);
            if (!entry) return null;
            if (Date.now() > entry.expiresAt) {
                novelCache.delete(novelId);
                return null;
            }
            return entry.data;
        }

        function setCachedNovel(novelId, data) {
            if (novelCache.size >= CONFIG.CACHE_MAX_ITEMS) {
                const oldestKey = novelCache.keys().next().value;
                if (oldestKey) novelCache.delete(oldestKey);
            }
            novelCache.set(novelId, { data, expiresAt: Date.now() + CONFIG.CACHE_TTL_MS });
        }

        async function fetchJsonWithTimeout(url, timeoutMs) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), timeoutMs);
            try {
                return await fetch(url, {
                    method: 'GET',
                    credentials: 'include',
                    signal: controller.signal,
                    headers: {
                        Accept: 'application/json',
                        'X-Requested-With': 'XMLHttpRequest'
                    }
                });
            } finally {
                clearTimeout(timer);
            }
        }

        async function fetchPixivNovelPayload(novelId) {
            const cached = getCachedNovel(novelId);
            if (cached) return cached;
            if (inFlightRequests.has(novelId)) return inFlightRequests.get(novelId);

            const promise = (async () => {
                const apiUrl = `https://www.pixiv.net/ajax/novel/${novelId}?lang=zh`;
                let lastError = null;
                for (let attempt = 0; attempt <= CONFIG.FETCH_MAX_RETRIES; attempt++) {
                    try {
                        const response = await fetchJsonWithTimeout(apiUrl, CONFIG.FETCH_TIMEOUT_MS);
                        if (!response.ok) {
                            const status = response.status;
                            const retryable = status === 429 || status >= 500;
                            const msg = status === 401 || status === 403
                                ? 'Không có quyền xem novel này (cần đăng nhập Pixiv hoặc bật R-18).'
                                : status === 404
                                    ? 'Novel không tồn tại hoặc đã bị xóa.'
                                    : status === 429
                                        ? 'Pixiv đang giới hạn tốc độ (429), vui lòng thử lại sau.'
                                        : `Pixiv API lỗi HTTP ${status}.`;
                            const err = new Error(msg);
                            err.retryable = retryable;
                            throw err;
                        }
                        const json = await response.json();
                        if (json.error || !json.body) {
                            const err = new Error(json.message || 'Pixiv API không trả dữ liệu novel hợp lệ.');
                            err.retryable = false;
                            throw err;
                        }
                        const body = json.body;
                        const rawContent = String(body.content || '');
                        const illustIds = collectPixivIllustIds(rawContent);
                        const illustPagesById = {};
                        if (illustIds.length > 0) {
                            await Promise.all(illustIds.map(async (illustId) => {
                                try {
                                    const illRes = await fetchJsonWithTimeout(
                                        `https://www.pixiv.net/ajax/illust/${illustId}/pages?lang=zh`,
                                        CONFIG.FETCH_TIMEOUT_MS
                                    );
                                    if (!illRes.ok) return;
                                    const illJson = await illRes.json();
                                    if (!illJson?.error && Array.isArray(illJson?.body)) {
                                        illustPagesById[illustId] = illJson.body;
                                    }
                                } catch {
                                    // Best-effort illust resolution; preserve text & other images
                                }
                            }));
                        }
                        const content = cleanPixivNovelMarkup(rawContent);
                        const rich = extractPixivNovelWithImages(body, illustPagesById);
                        if (!content && rich.images.length === 0) {
                            const err = new Error('Novel rỗng hoặc không có quyền xem nội dung.');
                            err.retryable = false;
                            throw err;
                        }
                        const payload = {
                            novelId,
                            title: body.title || '',
                            authorName: body.userName || '',
                            seriesTitle: body.seriesNavData?.title || '',
                            text: content,
                            textWithImages: rich.text,
                            images: rich.images
                        };
                        setCachedNovel(novelId, payload);
                        return payload;
                    } catch (err) {
                        const isAbort = err?.name === 'AbortError';
                        const normalizedErr = isAbort
                            ? Object.assign(new Error('Kết nối Pixiv API quá thời gian chờ.'), { retryable: true })
                            : err;
                        lastError = normalizedErr;
                        const shouldRetry = attempt < CONFIG.FETCH_MAX_RETRIES
                            && (normalizedErr.retryable === undefined || normalizedErr.retryable === true);
                        if (!shouldRetry) throw normalizedErr;
                        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
                    }
                }
                throw lastError || new Error('Không thể tải novel từ Pixiv API.');
            })();

            inFlightRequests.set(novelId, promise);
            try {
                return await promise;
            } finally {
                inFlightRequests.delete(novelId);
            }
        }

        async function writeTextToSystemClipboard(text) {
            if (navigator.clipboard?.writeText && document.hasFocus()) {
                try {
                    await navigator.clipboard.writeText(text);
                    return;
                } catch {
                    // fallback below
                }
            }
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', '');
            ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;pointer-events:none;';
            document.body.appendChild(ta);
            ta.focus();
            ta.select();
            const ok = document.execCommand('copy');
            ta.remove();
            if (!ok) throw new Error('Không thể ghi dữ liệu vào clipboard.');
        }

        async function tryCopyViaLocalHelper(filename, content) {
            if (!useLocalHelper) return false;
            const res = await sendRuntimeMessage({
                action: 'stvPixivCopyLocalHelper',
                filename,
                content
            });
            return Boolean(res?.ok);
        }

        let lastCompactMode = isCompactViewport();
        let widgetCollapsed = lastCompactMode;
        let activeTempButtonId = null;
        let docListenersBound = false;

        function getActionDefaultLabel(btnId, compact = isCompactViewport()) {
            if (btnId === COPY_BTN_ID) return compact ? 'Sao chép file' : 'Sao chép file [Ctrl+G]';
            if (btnId === DICH_BTN_ID) return compact ? 'Dịch tạm' : 'Dịch tạm [Ctrl+Shift+D]';
            if (btnId === DL_BTN_ID) return compact ? 'Tải file .txt' : '⬇';
            return '';
        }

        function setButtonTempState(btn, text, btnIdOrLabel, resetDelayMs = 1500) {
            if (!btn) return;
            const targetId = btn.id || btnIdOrLabel;
            if (btnResetTimer) {
                clearTimeout(btnResetTimer);
                btnResetTimer = null;
            }
            activeTempButtonId = targetId;
            btn.textContent = text;
            if (resetDelayMs > 0) {
                btnResetTimer = setTimeout(() => {
                    btnResetTimer = null;
                    activeTempButtonId = null;
                    btn.textContent = getActionDefaultLabel(btn.id, isCompactViewport()) || btnIdOrLabel;
                }, resetDelayMs);
            } else if (btn.textContent === getActionDefaultLabel(btn.id, isCompactViewport())) {
                activeTempButtonId = null;
            }
        }

        function setWidgetDisabled(disabled) {
            for (const id of [COPY_BTN_ID, DICH_BTN_ID, DL_BTN_ID]) {
                const btn = document.getElementById(id);
                if (btn) btn.disabled = disabled;
            }
            const widget = document.getElementById(WIDGET_ID);
            if (widget) widget.style.opacity = disabled ? '0.8' : '1';
        }

        function applyPixivWidgetLayout() {
            const widget = document.getElementById(WIDGET_ID);
            if (!widget) return;
            const menu = document.getElementById(MENU_ID);
            const toggleBtn = document.getElementById(TOGGLE_BTN_ID);
            const copyBtn = document.getElementById(COPY_BTN_ID);
            const dichBtn = document.getElementById(DICH_BTN_ID);
            const dlBtn = document.getElementById(DL_BTN_ID);
            const compact = isCompactViewport();
            if (compact !== lastCompactMode) {
                lastCompactMode = compact;
                widgetCollapsed = compact;
            }

            widget.dataset.compact = compact ? 'true' : 'false';
            widget.dataset.collapsed = widgetCollapsed ? 'true' : 'false';

            if (compact) {
                widget.style.cssText = [
                    'position:fixed',
                    'right:10px',
                    'bottom:calc(20px + env(safe-area-inset-bottom, 0px))',
                    'z-index:2147483646',
                    'display:inline-flex',
                    'flex-direction:column',
                    'align-items:flex-end',
                    'gap:8px',
                    'transition:opacity .15s ease'
                ].join(';');
                if (menu) {
                    menu.style.cssText = [
                        widgetCollapsed ? 'display:none' : 'display:flex',
                        'flex-direction:column',
                        'align-items:stretch',
                        'gap:6px',
                        'min-width:154px',
                        'max-width:min(210px, calc(100vw - 24px))',
                        'padding:6px',
                        'border-radius:14px',
                        'background:rgba(15,23,42,.92)',
                        'backdrop-filter:blur(8px)',
                        'box-shadow:0 10px 26px rgba(0,0,0,.35)',
                        'border:1px solid rgba(255,255,255,.16)'
                    ].join(';');
                    for (const sep of menu.querySelectorAll('[data-stv-divider="true"]')) {
                        sep.style.display = 'none';
                    }
                }
                if (dichBtn) {
                    dichBtn.style.cssText = [
                        'order:1',
                        'border:none',
                        'border-radius:10px',
                        'background:#0096fa',
                        'color:#fff',
                        'padding:10px 12px',
                        'min-height:48px',
                        'font:600 13px/1.2 system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
                        'cursor:pointer',
                        'text-align:center',
                        'white-space:nowrap'
                    ].join(';');
                }
                if (copyBtn) {
                    copyBtn.style.cssText = [
                        'order:2',
                        'border:none',
                        'border-radius:10px',
                        'background:rgba(255,255,255,.1)',
                        'color:#fff',
                        'padding:9px 12px',
                        'min-height:48px',
                        'font:600 13px/1.2 system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
                        'cursor:pointer',
                        'text-align:center',
                        'white-space:nowrap'
                    ].join(';');
                }
                if (dlBtn) {
                    dlBtn.style.cssText = [
                        'order:3',
                        'border:none',
                        'border-radius:10px',
                        'background:rgba(255,255,255,.1)',
                        'color:#fff',
                        'padding:9px 12px',
                        'min-height:48px',
                        'font:600 13px/1.2 system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
                        'cursor:pointer',
                        'text-align:center',
                        'white-space:nowrap'
                    ].join(';');
                }
                if (toggleBtn) {
                    toggleBtn.textContent = widgetCollapsed ? 'STV' : '×';
                    toggleBtn.setAttribute('aria-expanded', widgetCollapsed ? 'false' : 'true');
                    toggleBtn.setAttribute('aria-label', widgetCollapsed ? 'Mở công cụ Pixiv STV17' : 'Thu gọn công cụ Pixiv STV17');
                    toggleBtn.title = widgetCollapsed ? 'Mở công cụ Pixiv STV17' : 'Thu gọn';
                    toggleBtn.style.cssText = [
                        'width:48px',
                        'height:48px',
                        'border:1px solid rgba(255,255,255,.28)',
                        'border-radius:999px',
                        widgetCollapsed ? 'background:rgba(0,150,250,.85)' : 'background:rgba(15,23,42,.92)',
                        'color:#fff',
                        widgetCollapsed ? 'font:700 11px/1 system-ui,-apple-system,Segoe UI,Roboto,sans-serif' : 'font:700 18px/1 system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
                        'cursor:pointer',
                        'display:inline-flex',
                        'align-items:center',
                        'justify-content:center',
                        'box-shadow:0 4px 12px rgba(0,0,0,.24)',
                        'padding:0'
                    ].join(';');
                }
            } else {
                widget.style.cssText = [
                    'position:fixed',
                    'right:16px',
                    'bottom:28px',
                    'z-index:2147483646',
                    'display:inline-flex',
                    'align-items:center',
                    'border-radius:999px',
                    'overflow:hidden',
                    'background:#0096fa',
                    'box-shadow:0 6px 16px rgba(0,150,250,.32)',
                    'transition:opacity .15s ease'
                ].join(';');
                if (menu) {
                    menu.style.cssText = widgetCollapsed
                        ? 'display:none'
                        : 'display:inline-flex;align-items:center;';
                    for (const sep of menu.querySelectorAll('[data-stv-divider="true"]')) {
                        sep.style.display = 'block';
                    }
                }
                if (copyBtn) {
                    copyBtn.style.cssText = [
                        'order:0',
                        'border:none',
                        'background:transparent',
                        'color:#fff',
                        'padding:10px 12px 10px 15px',
                        'font:600 13px/1.2 system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
                        'cursor:pointer',
                        'white-space:nowrap'
                    ].join(';');
                }
                if (dichBtn) {
                    dichBtn.style.cssText = [
                        'order:0',
                        'border:none',
                        'background:rgba(15,23,42,.18)',
                        'color:#fff',
                        'padding:10px 12px',
                        'font:600 13px/1.2 system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
                        'cursor:pointer',
                        'white-space:nowrap'
                    ].join(';');
                }
                if (dlBtn) {
                    dlBtn.style.cssText = [
                        'order:0',
                        'border:none',
                        'background:transparent',
                        'color:#fff',
                        'padding:10px 11px',
                        'font:700 13px/1.2 system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
                        'cursor:pointer'
                    ].join(';');
                }
                if (toggleBtn) {
                    toggleBtn.textContent = widgetCollapsed ? 'STV' : '×';
                    toggleBtn.setAttribute('aria-expanded', widgetCollapsed ? 'false' : 'true');
                    toggleBtn.setAttribute('aria-label', widgetCollapsed ? 'Mở công cụ Pixiv STV17' : 'Thu gọn công cụ Pixiv STV17');
                    toggleBtn.title = widgetCollapsed ? 'Mở công cụ Pixiv STV17' : 'Thu gọn';
                    toggleBtn.style.cssText = [
                        'border:none',
                        'border-left:' + (widgetCollapsed ? 'none' : '1px solid rgba(255,255,255,.35)'),
                        'background:rgba(15,23,42,.2)',
                        'color:#fff',
                        widgetCollapsed ? 'padding:10px 12px' : 'padding:10px 11px',
                        widgetCollapsed ? 'font:700 12px/1.2 system-ui,-apple-system,Segoe UI,Roboto,sans-serif' : 'font:700 15px/1 system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
                        'cursor:pointer'
                    ].join(';');
                }
            }

            if (copyBtn && activeTempButtonId !== COPY_BTN_ID) {
                copyBtn.textContent = getActionDefaultLabel(COPY_BTN_ID, compact);
            }
            if (dichBtn && activeTempButtonId !== DICH_BTN_ID) {
                dichBtn.textContent = getActionDefaultLabel(DICH_BTN_ID, compact);
            }
            if (dlBtn && activeTempButtonId !== DL_BTN_ID) {
                dlBtn.textContent = getActionDefaultLabel(DL_BTN_ID, compact);
            }
        }

        function setPixivWidgetCollapsed(next) {
            widgetCollapsed = Boolean(next);
            applyPixivWidgetLayout();
        }

        async function triggerCopyAsFile() {
            const novelId = getNovelIdFromUrl();
            if (!novelId) {
                showToast('Không tìm thấy ID novel hợp lệ trên URL.', 'error');
                return;
            }
            if (isBusy) return;

            const copyBtn = document.getElementById(COPY_BTN_ID);
            const mySeq = ++activeCopySeq;
            isBusy = true;
            if (isCompactViewport()) setPixivWidgetCollapsed(true);
            setWidgetDisabled(true);
            setButtonTempState(copyBtn, 'Đang tải...', COPY_BTN_ID, 0);

            try {
                const payload = await fetchPixivNovelPayload(novelId);
                if (mySeq !== activeCopySeq || getNovelIdFromUrl() !== novelId) return;

                const copyText = buildCopyText(payload);
                const filename = buildSafeFilename(payload);

                const copiedByOsHelper = await tryCopyViaLocalHelper(filename, copyText);
                if (copiedByOsHelper) {
                    saveClipMeta(null);
                    showToast(`Đã sao chép file (Hệ thống): ${filename}`, 'success');
                    setButtonTempState(copyBtn, 'Đã chép file!', COPY_BTN_ID, 1600);
                    return;
                }

                await writeTextToSystemClipboard(copyText);
                saveClipMeta({
                    filename,
                    length: copyText.length,
                    fingerprint: computeFingerprint(copyText),
                    copiedAt: Date.now()
                });
                showToast(`Đã sao chép file (Trình duyệt): ${filename}`, 'success');
                setButtonTempState(copyBtn, 'Đã chép file!', COPY_BTN_ID, 1600);
            } catch (error) {
                showToast(error?.message || 'Lỗi khi lấy novel từ Pixiv API.', 'error');
                setButtonTempState(copyBtn, 'Thất bại', COPY_BTN_ID, 1400);
            } finally {
                if (mySeq === activeCopySeq) {
                    isBusy = false;
                    setWidgetDisabled(false);
                }
            }
        }

        async function triggerSendToDichTam() {
            const novelId = getNovelIdFromUrl();
            if (!novelId) {
                showToast('Không tìm thấy ID novel hợp lệ trên URL.', 'error');
                return;
            }
            if (isBusy) return;

            const dichBtn = document.getElementById(DICH_BTN_ID);
            const mySeq = ++activeCopySeq;
            isBusy = true;
            if (isCompactViewport()) setPixivWidgetCollapsed(true);
            setWidgetDisabled(true);
            setButtonTempState(dichBtn, 'Đang gửi...', DICH_BTN_ID, 0);

            try {
                const payload = await fetchPixivNovelPayload(novelId);
                if (mySeq !== activeCopySeq || getNovelIdFromUrl() !== novelId) return;

                const fullText = buildCopyText({
                    ...payload,
                    text: payload.textWithImages || payload.text
                });
                const sent = await sendRuntimeMessage({
                    action: 'stvSendToDichTam',
                    payload: {
                        text: fullText,
                        title: payload.title || `Pixiv #${novelId}`,
                        authorName: payload.authorName || '',
                        seriesTitle: payload.seriesTitle || '',
                        sourceUrl: location.href,
                        images: Array.isArray(payload.images) ? payload.images : [],
                        autoTranslate: true
                    }
                });
                if (!sent?.ok) {
                    throw new Error(sent?.error || 'Không gửi được sang Dịch tạm.');
                }
                showToast(`Đã gửi sang Thư Phòng · Dịch tạm: ${payload.title || novelId}`, 'success');
                setButtonTempState(dichBtn, 'Đã gửi!', DICH_BTN_ID, 1500);
            } catch (error) {
                showToast(error?.message || 'Lỗi khi gửi novel sang Dịch tạm.', 'error');
                setButtonTempState(dichBtn, 'Thất bại', DICH_BTN_ID, 1400);
            } finally {
                if (mySeq === activeCopySeq) {
                    isBusy = false;
                    setWidgetDisabled(false);
                }
            }
        }

        async function triggerDownloadFile() {
            const novelId = getNovelIdFromUrl();
            if (!novelId || isBusy) return;

            const copyBtn = document.getElementById(COPY_BTN_ID);
            const mySeq = ++activeCopySeq;
            isBusy = true;
            if (isCompactViewport()) setPixivWidgetCollapsed(true);
            setWidgetDisabled(true);
            setButtonTempState(copyBtn, 'Đang tạo file...', COPY_BTN_ID, 0);

            try {
                const payload = await fetchPixivNovelPayload(novelId);
                if (mySeq !== activeCopySeq || getNovelIdFromUrl() !== novelId) return;

                const copyText = buildCopyText(payload);
                const filename = buildSafeFilename(payload);

                const blob = new Blob([copyText], { type: 'text/plain;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = filename;
                a.style.display = 'none';
                document.body.appendChild(a);
                a.click();
                a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 10000);

                showToast(`Đã tải xuống: ${filename}`, 'success');
                setButtonTempState(copyBtn, 'Đã tải file!', COPY_BTN_ID, 1500);
            } catch (error) {
                showToast(error?.message || 'Lỗi khi tải file novel.', 'error');
                setButtonTempState(copyBtn, 'Thất bại', COPY_BTN_ID, 1400);
            } finally {
                if (mySeq === activeCopySeq) {
                    isBusy = false;
                    setWidgetDisabled(false);
                }
            }
        }

        function ensurePixivWidget() {
            if (!document.body || document.getElementById(WIDGET_ID)) return;

            lastCompactMode = isCompactViewport();
            widgetCollapsed = lastCompactMode;

            const widget = document.createElement('div');
            widget.id = WIDGET_ID;
            widget.setAttribute('data-stv-ui', 'true');

            const menu = document.createElement('div');
            menu.id = MENU_ID;
            menu.setAttribute('data-stv-ui', 'true');

            const copyBtn = document.createElement('button');
            copyBtn.id = COPY_BTN_ID;
            copyBtn.type = 'button';
            copyBtn.setAttribute('data-stv-ui', 'true');
            copyBtn.title = 'Sao chép dạng file .txt để Ctrl+V dán ra file';
            copyBtn.addEventListener('click', triggerCopyAsFile);

            const div1 = document.createElement('span');
            div1.setAttribute('data-stv-ui', 'true');
            div1.setAttribute('data-stv-divider', 'true');
            div1.style.cssText = 'width:1px;height:18px;background:rgba(255,255,255,.35);display:block;';

            const dichBtn = document.createElement('button');
            dichBtn.id = DICH_BTN_ID;
            dichBtn.type = 'button';
            dichBtn.setAttribute('data-stv-ui', 'true');
            dichBtn.title = 'Gửi trực tiếp sang Thư Phòng · Dịch tạm với Tập Name STV17';
            dichBtn.addEventListener('click', triggerSendToDichTam);

            const div2 = document.createElement('span');
            div2.setAttribute('data-stv-ui', 'true');
            div2.setAttribute('data-stv-divider', 'true');
            div2.style.cssText = 'width:1px;height:18px;background:rgba(255,255,255,.35);display:block;';

            const dlBtn = document.createElement('button');
            dlBtn.id = DL_BTN_ID;
            dlBtn.type = 'button';
            dlBtn.setAttribute('data-stv-ui', 'true');
            dlBtn.title = 'Tải trực tiếp file .txt [Ctrl+Shift+G]';
            dlBtn.addEventListener('click', triggerDownloadFile);

            const toggleBtn = document.createElement('button');
            toggleBtn.id = TOGGLE_BTN_ID;
            toggleBtn.type = 'button';
            toggleBtn.setAttribute('data-stv-ui', 'true');
            toggleBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                setPixivWidgetCollapsed(!widgetCollapsed);
            });

            menu.append(copyBtn, div1, dichBtn, div2, dlBtn);
            widget.append(menu, toggleBtn);
            document.body.appendChild(widget);
            applyPixivWidgetLayout();

            if (!docListenersBound && typeof window !== 'undefined') {
                docListenersBound = true;
                let resizeTimer = null;
                window.addEventListener('resize', () => {
                    if (resizeTimer) clearTimeout(resizeTimer);
                    resizeTimer = setTimeout(() => {
                        resizeTimer = null;
                        applyPixivWidgetLayout();
                    }, 80);
                });
                document.addEventListener('pointerdown', (event) => {
                    if (!isCompactViewport() || widgetCollapsed) return;
                    const activeWidget = document.getElementById(WIDGET_ID);
                    if (activeWidget && !activeWidget.contains(event.target)) {
                        setPixivWidgetCollapsed(true);
                    }
                });
            }
        }

        function removePixivWidget() {
            document.getElementById(WIDGET_ID)?.remove();
        }

        function syncPixivPage() {
            const novelId = getNovelIdFromUrl();
            if (novelId) {
                ensurePixivWidget();
                if (novelId !== lastNovelId) {
                    lastNovelId = novelId;
                    activeCopySeq++;
                    isBusy = false;
                    activeTempButtonId = null;
                    setWidgetDisabled(false);
                    applyPixivWidgetLayout();
                }
            } else if (lastNovelId !== null || document.getElementById(WIDGET_ID)) {
                lastNovelId = null;
                activeCopySeq++;
                isBusy = false;
                activeTempButtonId = null;
                removePixivWidget();
            }
        }

        return {
            ensurePixivWidget,
            removePixivWidget,
            syncPixivPage,
            applyPixivWidgetLayout,
            setPixivWidgetCollapsed,
            triggerCopyAsFile,
            triggerSendToDichTam,
            triggerDownloadFile,
            fetchPixivNovelPayload
        };
    }

    function registerGlobalHotkeys(pixivCtrl) {
        if (typeof window === 'undefined') return;
        window.addEventListener('keydown', (e) => {
            if (e.repeat || e.isComposing) return;
            if (!e.ctrlKey || e.metaKey || e.altKey) return;

            const activeEl = document.activeElement;
            const tag = activeEl?.tagName;
            const isEditable = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(activeEl?.isContentEditable);

            if ((e.code === 'KeyG' || e.key.toLowerCase() === 'g') && getNovelIdFromUrl() && !isEditable && pixivCtrl) {
                e.preventDefault();
                if (e.shiftKey) pixivCtrl.triggerDownloadFile();
                else pixivCtrl.triggerCopyAsFile();
                return;
            }

            if (e.shiftKey && (e.code === 'KeyD' || e.key.toLowerCase() === 'd') && !isEditable) {
                if (getNovelIdFromUrl() && pixivCtrl) {
                    e.preventDefault();
                    pixivCtrl.triggerSendToDichTam();
                    return;
                }
                const selected = typeof window.getSelection === 'function' ? window.getSelection()?.toString()?.trim() : '';
                if (selected) {
                    e.preventDefault();
                    void sendRuntimeMessage({
                        action: 'stvSendToDichTam',
                        payload: {
                            text: selected,
                            title: document.title || '',
                            sourceUrl: location.href,
                            autoTranslate: true
                        }
                    }).then((sent) => {
                        if (sent?.ok) showToast('Đã gửi đoạn đã chọn sang Thư Phòng · Dịch tạm', 'success');
                        else showToast(sent?.error || 'Không gửi được sang Dịch tạm.', 'error');
                    });
                }
            }
        }, true);
    }

    function bootPixivNovelIntegration() {
        registerBrowserFilePasteInterceptor();
        const isPixivTop = typeof window !== 'undefined'
            && window.top === window.self
            && typeof location !== 'undefined'
            && location.hostname === 'www.pixiv.net';

        const pixivCtrl = isPixivTop ? createPixivPageController() : null;
        registerGlobalHotkeys(pixivCtrl);
        if (!pixivCtrl) return;

        const startPixiv = () => {
            pixivCtrl.syncPixivPage();
            const bodyObserver = new MutationObserver(() => {
                if (getNovelIdFromUrl() && !document.getElementById(WIDGET_ID)) {
                    pixivCtrl.ensurePixivWidget();
                }
            });
            if (document.body) {
                bodyObserver.observe(document.body, { childList: true });
            }
            window.addEventListener('popstate', pixivCtrl.syncPixivPage);
            window.addEventListener('hashchange', pixivCtrl.syncPixivPage);
            if (window.navigation && typeof window.navigation.addEventListener === 'function') {
                window.navigation.addEventListener('navigatesuccess', pixivCtrl.syncPixivPage);
            }
            setInterval(pixivCtrl.syncPixivPage, 600);
        };

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', startPixiv, { once: true });
        } else {
            startPixiv();
        }
    }

    const exported = {
        WIDGET_ID,
        TOGGLE_BTN_ID,
        MENU_ID,
        COPY_BTN_ID,
        DICH_BTN_ID,
        DL_BTN_ID,
        TOAST_BOX_ID,
        cleanPixivNovelMarkup,
        collectPixivIllustIds,
        extractPixivNovelWithImages,
        isCompactViewport,
        buildSafeFilename,
        buildCopyText,
        computeFingerprint,
        getNovelIdFromUrl,
        createPixivPageController,
        bootPixivNovelIntegration
    };

    root.STVPixivNovel = exported;
    if (typeof module === 'object' && module.exports) {
        module.exports = exported;
    } else if (typeof window !== 'undefined' && typeof document !== 'undefined') {
        bootPixivNovelIntegration();
    }
})(typeof self !== 'undefined' ? self : globalThis);
