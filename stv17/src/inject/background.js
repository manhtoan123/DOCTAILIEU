// ================================================================
// background.js – Service Worker bootstrap + message router
// ================================================================

importScripts('translateRelay.js', 'contextMenu.js', 'nameStore.js', 'thuPhongSync.js');

self.STVContextMenu.initialize();

function respondAsync(sendResponse, promiseFactory) {
    Promise.resolve()
        .then(promiseFactory)
        .then(
            (res) => sendResponse(res ?? { ok: true }),
            (err) => sendResponse({ ok: false, error: err?.message || 'Unknown error' })
        );
    return true;
}

const syncTimers = {
    names: null,
    excludes: null
};

function readAutoSyncEnabled(callback) {
    const syncOrLocal = chrome.storage?.sync || chrome.storage?.local;
    if (!syncOrLocal?.get) {
        callback(true);
        return;
    }
    syncOrLocal.get(['thuPhongAutoSync'], (items) => {
        if (items && items.thuPhongAutoSync !== undefined) {
            callback(items.thuPhongAutoSync !== false && items.thuPhongAutoSync !== 'false');
            return;
        }
        chrome.storage?.local?.get?.(['thuPhongAutoSync'], (localItems) => {
            callback(localItems?.thuPhongAutoSync !== false && localItems?.thuPhongAutoSync !== 'false');
        });
    });
}

const PERIODIC_SYNC_ALARM = 'stvThuPhongPeriodicSync';
const PERIODIC_SYNC_MINUTES = 5;
const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

function ensurePeriodicThuPhongSyncAlarm() {
    if (!chrome.alarms?.create) return;
    try {
        if (typeof chrome.alarms.get === 'function') {
            chrome.alarms.get(PERIODIC_SYNC_ALARM, (existing) => {
                if (!existing) {
                    chrome.alarms.create(PERIODIC_SYNC_ALARM, { periodInMinutes: PERIODIC_SYNC_MINUTES });
                }
            });
        } else {
            chrome.alarms.create(PERIODIC_SYNC_ALARM, { periodInMinutes: PERIODIC_SYNC_MINUTES });
        }
    } catch {
        // Ignore in environments without alarms permission
    }
}

function runStartupThuPhongSync() {
    ensurePeriodicThuPhongSyncAlarm();
    if (!self.STVThuPhongSync) return;
    readAutoSyncEnabled((enabled) => {
        if (enabled) {
            self.STVThuPhongSync.pullFromThuPhong().catch(() => {});
        }
        self.STVThuPhongSync.checkForExtensionUpdate().catch(() => {});
    });
}

ensurePeriodicThuPhongSyncAlarm();

chrome.alarms?.onAlarm?.addListener((alarm) => {
    if (alarm?.name !== PERIODIC_SYNC_ALARM || !self.STVThuPhongSync) return;
    readAutoSyncEnabled((enabled) => {
        if (enabled) {
            self.STVThuPhongSync.pullFromThuPhong().catch(() => {});
        }
        self.STVThuPhongSync.getSyncStatusSummary?.().then((summary) => {
            if (!summary?.lastReleaseCheckAt || Date.now() - summary.lastReleaseCheckAt > UPDATE_CHECK_INTERVAL_MS) {
                self.STVThuPhongSync.checkForExtensionUpdate().catch(() => {});
            }
        }).catch(() => {});
    });
});

chrome.runtime?.onInstalled?.addListener(() => {
    runStartupThuPhongSync();
});

chrome.runtime?.onStartup?.addListener(() => {
    runStartupThuPhongSync();
});

chrome.storage?.onChanged?.addListener((changes, areaName) => {
    const sync = self.STVThuPhongSync;
    if (!sync || !changes) return;

    if ((!areaName || areaName === 'sync') && (changes.thuPhongOrigin || changes.thuPhongAutoSync)) {
        readAutoSyncEnabled((enabled) => {
            if (enabled) {
                sync.pullFromThuPhong().catch(() => {});
            }
            sync.checkForExtensionUpdate().catch(() => {});
        });
    }

    if ((!areaName || areaName === 'local') && changes.namedata && typeof changes.namedata.newValue === 'string') {
        const nextNamedata = changes.namedata.newValue;
        if (!sync.isSuppressedNameChange(nextNamedata)) {
            if (syncTimers.names) clearTimeout(syncTimers.names);
            syncTimers.names = setTimeout(() => {
                syncTimers.names = null;
                readAutoSyncEnabled((enabled) => {
                    if (enabled) {
                        sync.pushNamesToThuPhong({ namedata: nextNamedata }).catch(() => {});
                    }
                });
            }, 400);
        }
    }

    if ((!areaName || areaName === 'sync' || areaName === 'local') && changes.excludes && typeof changes.excludes.newValue === 'string') {
        const nextExcludes = changes.excludes.newValue;
        if (!sync.isSuppressedExcludesChange(nextExcludes)) {
            if (syncTimers.excludes) clearTimeout(syncTimers.excludes);
            syncTimers.excludes = setTimeout(() => {
                syncTimers.excludes = null;
                readAutoSyncEnabled((enabled) => {
                    if (enabled) {
                        sync.pushExcludesToThuPhong({ excludes: nextExcludes }).catch(() => {});
                    }
                });
            }, 400);
        }
    }
});

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (self.STVNameStore.handleMessage(request, sendResponse)) return true;

    const action = request?.action || request?.type;
    const sync = self.STVThuPhongSync;
    if (sync && action) {
        switch (action) {
            case 'stvSyncNow':
            case 'stvSyncPull':
                return respondAsync(sendResponse, () => sync.pullFromThuPhong());
            case 'stvPushNames':
                if (syncTimers.names) { clearTimeout(syncTimers.names); syncTimers.names = null; }
                return respondAsync(sendResponse, () => sync.pushNamesToThuPhong({
                    force: Boolean(request.force),
                    action: request.mode === 'upsert' ? 'upsertNames' : 'replaceNames',
                    patchNamedata: request.patchNamedata
                }));
            case 'stvPushExcludes':
                if (syncTimers.excludes) { clearTimeout(syncTimers.excludes); syncTimers.excludes = null; }
                return respondAsync(sendResponse, () => sync.pushExcludesToThuPhong({
                    force: Boolean(request.force)
                }));
            case 'stvGetSyncStatus':
                return respondAsync(sendResponse, () => sync.getSyncStatusSummary());
            case 'stvCheckUpdate':
                return respondAsync(sendResponse, () => sync.checkForExtensionUpdate());
            case 'stvSendToDichTam':
                return respondAsync(sendResponse, () => sync.sendToDichTam(request.payload));
            case 'stvTakeDichTamHandoff':
                return respondAsync(sendResponse, async () => ({
                    ok: true,
                    handoff: await sync.takePendingHandoff(request.handoffId)
                }));
            case 'stvApplyRemotePack':
                return respondAsync(sendResponse, () => sync.applyRemotePackUpdate(request.payload));
            case 'stvApplyRemoteExcludes':
                return respondAsync(sendResponse, () => sync.applyRemoteExcludesUpdate(request.payload));
            case 'stvWebFetch':
                return respondAsync(sendResponse, () => sync.handleWebFetch(request.url));
            case 'stvWebSource':
                return respondAsync(sendResponse, () => sync.handleWebSource(request.sourceAction, request.url));
            case 'stvPixivCopyLocalHelper':
                return respondAsync(sendResponse, () => sync.copyViaLocalHelper(request.filename, request.content));
        }
    }

    if (request?.type === 'stvHotkeySync') {
        const tabId = sender?.tab?.id;
        const excludeFrameId = Number.isInteger(sender?.frameId) ? sender.frameId : null;
        if (!tabId || !['translatePage', 'undoTranslation'].includes(request.resolvedAction)) {
            sendResponse({ ok: false });
            return false;
        }
        self.STVContextMenu.broadcastActionToTab(tabId, {
            action: request.resolvedAction,
            fromCommand: true,
            commandName: request.commandName || 'toggle-translate',
            showFeedback: true
        }, excludeFrameId).then(
            ok => sendResponse({ ok }),
            () => sendResponse({ ok: false })
        );
        return true;
    }

    if (request?.type === 'stvApplyNameToActiveTab') {
        chrome.tabs.query(Number.isInteger(request.tabId) ? {} : { active: true, lastFocusedWindow: true }, async (tabs) => {
            if (chrome.runtime.lastError) { sendResponse({ ok: false }); return; }
            if (Number.isInteger(request.tabId)) tabs = (tabs || []).filter(tab => tab.id === request.tabId);
            const tabId = tabs?.[0]?.id;
            if (!tabId) { sendResponse({ ok: false }); return; }
            try {
                const ok = await self.STVContextMenu.broadcastActionToTab(tabId, {
                    action: 'applyNamedataAndTranslate',
                    namedata: typeof request.namedata === 'string' ? request.namedata : ''
                });
                sendResponse({ ok, tabId });
            } catch {
                sendResponse({ ok: false, tabId });
            }
        });
        return true;
    }

    if (self.STVTranslateRelay.handleMessage(request, sendResponse)) return true;
    return false;
});
