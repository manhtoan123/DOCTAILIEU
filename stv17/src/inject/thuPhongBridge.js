(function (root) {
    'use strict';

    const STV17_BRIDGE_SOURCE = 'stv17-extension';
    const THU_PHONG_BRIDGE_SOURCE = 'thu-phong-web';

    function getChrome() {
        return typeof root.chrome !== 'undefined' ? root.chrome : (typeof chrome !== 'undefined' ? chrome : null);
    }

    function postToPage(type, extra = {}) {
        if (typeof window === 'undefined') return;
        const origin = window.location?.origin || '*';
        try {
            window.postMessage({
                source: STV17_BRIDGE_SOURCE,
                type,
                ...extra
            }, origin === 'null' ? '*' : origin);
        } catch {
            // Ignore
        }
    }

    function sendToBackground(message, callback) {
        const c = getChrome();
        if (!c?.runtime?.sendMessage) {
            if (typeof callback === 'function') callback({ ok: false, error: 'runtime_unavailable' });
            return;
        }
        c.runtime.sendMessage(message, (response) => {
            if (c.runtime?.lastError) {
                if (typeof callback === 'function') callback({ ok: false, error: c.runtime.lastError.message });
                return;
            }
            if (typeof callback === 'function') callback(response || { ok: false });
        });
    }

    function getExtensionVersion() {
        try {
            return getChrome()?.runtime?.getManifest?.()?.version || '1.8.1';
        } catch {
            return '1.8.1';
        }
    }

    function deliverImportPayload(payload) {
        if (!payload || (typeof payload.text !== 'string' || !payload.text) && !(Array.isArray(payload.images) && payload.images.length > 0)) return;
        postToPage('stv17-import-text', {
            id: payload.id,
            text: typeof payload.text === 'string' ? payload.text : '',
            title: payload.title,
            authorName: payload.authorName,
            seriesTitle: payload.seriesTitle,
            sourceUrl: payload.sourceUrl,
            images: Array.isArray(payload.images) ? payload.images : undefined,
            autoTranslate: payload.autoTranslate !== false
        });
    }

    function attachThuPhongBridge() {
        if (typeof window === 'undefined') return;

        postToPage('stv17-hello', { version: getExtensionVersion() });

        window.addEventListener('message', (event) => {
            if (event.source !== window || event.origin !== window.location.origin) return;
            const msg = event.data;
            if (!msg || typeof msg !== 'object' || msg.source !== THU_PHONG_BRIDGE_SOURCE) return;

            switch (msg.type) {
                case 'stv17-ping':
                    postToPage('stv17-version', { version: getExtensionVersion() });
                    break;
                case 'stv17-dich-tam-ready':
                    sendToBackground({
                        action: 'stvTakeDichTamHandoff',
                        handoffId: typeof msg.handoff === 'string' ? msg.handoff : ''
                    }, (resp) => {
                        if (resp?.ok && resp.handoff) {
                            deliverImportPayload(resp.handoff);
                        }
                    });
                    break;
                case 'stv17-pack-updated':
                    sendToBackground({
                        action: 'stvApplyRemotePack',
                        payload: {
                            mode: msg.mode,
                            packId: msg.packId,
                            title: msg.title,
                            namedata: msg.namedata,
                            entries: msg.entries,
                            updatedAt: msg.updatedAt
                        }
                    });
                    break;
                case 'stv17-excludes-updated':
                    sendToBackground({
                        action: 'stvApplyRemoteExcludes',
                        payload: {
                            domains: msg.domains,
                            excludes: msg.excludes,
                            updatedAt: msg.updatedAt
                        }
                    });
                    break;
                case 'stv17-web-fetch':
                    sendToBackground({
                        action: 'stvWebFetch',
                        url: msg.url
                    }, (resp) => {
                        postToPage('stv17-web-fetch-result', {
                            requestId: msg.requestId,
                            result: resp || { ok: false, error: 'bridge_error', message: 'Không nhận được phản hồi từ STV17.' }
                        });
                    });
                    break;
                case 'stv17-web-source':
                    sendToBackground({
                        action: 'stvWebSource',
                        sourceAction: msg.action,
                        url: msg.url
                    }, (resp) => {
                        postToPage('stv17-web-source-result', {
                            requestId: msg.requestId,
                            result: resp || { ok: false, action: msg.action, error: 'bridge_error', message: 'Không nhận được phản hồi từ STV17.' }
                        });
                    });
                    break;
            }
        });

        const c = getChrome();
        if (c?.runtime?.onMessage?.addListener) {
            c.runtime.onMessage.addListener((request, _sender, sendResponse) => {
                if (!request || typeof request !== 'object') return false;
                if (request.action === 'stvDeliverDichTam' && request.payload) {
                    deliverImportPayload(request.payload);
                    sendResponse({ ok: true });
                    return true;
                }
                if (request.action === 'stvThuPhongSynced') {
                    postToPage('stv17-sync-pull-needed', { kind: request.kind || 'all' });
                    sendResponse({ ok: true });
                    return true;
                }
                return false;
            });
        }
    }

    const exported = {
        STV17_BRIDGE_SOURCE,
        THU_PHONG_BRIDGE_SOURCE,
        attachThuPhongBridge,
        deliverImportPayload
    };

    root.STVThuPhongBridge = exported;
    if (typeof module === 'object' && module.exports) {
        module.exports = exported;
    } else if (typeof window !== 'undefined') {
        attachThuPhongBridge();
    }
})(typeof self !== 'undefined' ? self : globalThis);
