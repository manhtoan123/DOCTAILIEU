// ================================================================
// contextMenu.js – context menu setup, click & command routing
// ================================================================

(function (global) {
    function sendMessageWithFrame(tabId, message, frameId, callback) {
        if (!tabId) return;
        const cb = typeof callback === 'function' ? callback : function () {};
        if (Number.isInteger(frameId) && frameId >= 0) {
            chrome.tabs.sendMessage(tabId, message, { frameId }, cb);
            return;
        }
        chrome.tabs.sendMessage(tabId, message, cb);
    }

    async function getTabFrameIds(tabId) {
        return await new Promise((resolve) => {
            if (!tabId || !chrome.webNavigation?.getAllFrames) { resolve([0]); return; }
            chrome.webNavigation.getAllFrames({ tabId }, (frames) => {
                if (chrome.runtime.lastError || !Array.isArray(frames) || !frames.length) { resolve([0]); return; }
                const ids = Array.from(new Set(frames
                    .map(f => f?.frameId)
                    .filter(id => Number.isInteger(id) && id >= 0)));
                if (!ids.includes(0)) ids.unshift(0);
                resolve(ids.length ? ids : [0]);
            });
        });
    }

    async function sendMessageToAllFrames(tabId, message, excludeFrameId = null) {
        const frameIds = (await getTabFrameIds(tabId))
            .filter(id => !Number.isInteger(excludeFrameId) || id !== excludeFrameId);
        if (!frameIds.length) return false;
        const results = await Promise.all(frameIds.map((frameId) =>
            new Promise((resolve) => {
                sendMessageWithFrame(tabId, message, frameId, response =>
                    resolve(!chrome.runtime.lastError && response?.ok === true));
            })
        ));
        return results.some(Boolean);
    }

    async function broadcastActionToTab(tabId, message, excludeFrameId = null) {
        if (!tabId) return false;
        return await sendMessageToAllFrames(tabId, message, excludeFrameId);
    }

    async function isAnyFrameTranslated(tabId) {
        const frameIds = await getTabFrameIds(tabId);
        const states = await Promise.all(frameIds.map((frameId) =>
            new Promise((resolve) => {
                sendMessageWithFrame(tabId, { action: 'getTranslationState' }, frameId, (res) => {
                    if (chrome.runtime.lastError || !res?.ok) { resolve(false); return; }
                    resolve(!!res.isActive);
                });
            })
        ));
        return states.some(Boolean);
    }

    async function dispatchHotkeyCommand(tabId, command) {
        if (!tabId) return false;
        if (command === 'toggle-translate') {
            const active = await isAnyFrameTranslated(tabId);
            const action = active ? 'undoTranslation' : 'translatePage';
            return await sendMessageToAllFrames(tabId, {
                action,
                fromCommand: true,
                commandName: 'toggle-translate',
                showFeedback: true
            });
        }
        if (command === 'force-translate') {
            return await sendMessageToAllFrames(tabId, {
                action: 'translatePage',
                fromCommand: true,
                commandName: 'force-translate',
                showFeedback: true
            });
        }
        return false;
    }

    function createMenus() {
        chrome.contextMenus.create({
            id: 'stv-root',
            title: 'STV RealtimeChineseTranslate',
            contexts: ['all']
        });

        chrome.contextMenus.create({
            id: 'stv-translate-page',
            parentId: 'stv-root',
            title: 'Dịch toàn trang (Alt+Z)',
            contexts: ['all']
        });

        chrome.contextMenus.create({
            id: 'stv-translate-selection',
            parentId: 'stv-root',
            title: 'Dịch văn bản đã chọn',
            contexts: ['selection', 'editable']
        });

        chrome.contextMenus.create({
            id: 'stv-copy-original',
            parentId: 'stv-root',
            title: 'Sao chép văn bản gốc (Hán)',
            contexts: ['all']
        });

        chrome.contextMenus.create({
            id: 'stv-copy-name',
            parentId: 'stv-root',
            title: 'Sao chép tên Hán – Việt',
            contexts: ['all']
        });

        chrome.contextMenus.create({
            id: 'stv-sep1',
            parentId: 'stv-root',
            type: 'separator',
            contexts: ['all']
        });

        chrome.contextMenus.create({
            id: 'stv-send-dich-tam',
            parentId: 'stv-root',
            title: 'Gửi sang Dịch tạm (Thư Phòng)',
            contexts: ['selection', 'page']
        });

        chrome.contextMenus.create({
            id: 'stv-undo',
            parentId: 'stv-root',
            title: 'Hoàn tác dịch',
            contexts: ['all']
        });

        chrome.contextMenus.create({
            id: 'stv-quick-translate',
            title: 'Translate to Vietnamese (Alt+A)',
            contexts: ['all']
        });
    }

    async function onContextMenuClicked(info, tab) {
        if (!tab?.id) return;
        const frameId = Number.isInteger(info?.frameId) ? info.frameId : null;

        switch (info.menuItemId) {
            case 'stv-translate-page':
            case 'stv-quick-translate':
                await sendMessageToAllFrames(tab.id, { action: 'translatePage', showFeedback: true });
                break;

            case 'stv-translate-selection':
                sendMessageWithFrame(tab.id, {
                    action: 'translateSelection',
                    selectionText: info.selectionText || ''
                }, frameId);
                break;

            case 'stv-copy-original':
                sendMessageWithFrame(tab.id, 'copySelected', frameId, (res) => {
                    if (res?.value) {
                        sendMessageWithFrame(tab.id, { action: 'copyToClipboard', text: res.value }, frameId);
                    }
                });
                break;

            case 'stv-copy-name':
                sendMessageWithFrame(tab.id, 'copyName', frameId, (res) => {
                    if (res?.chi || res?.vi) {
                        const text = `${res.chi}\n${res.vi}`;
                        sendMessageWithFrame(tab.id, { action: 'copyToClipboard', text }, frameId);
                    }
                });
                break;

            case 'stv-send-dich-tam': {
                const sync = global.STVThuPhongSync;
                if (!sync) break;
                const selectedText = typeof info.selectionText === 'string' ? info.selectionText.trim() : '';
                if (selectedText) {
                    await sync.sendToDichTam({
                        text: selectedText,
                        title: tab.title || '',
                        sourceUrl: tab.url || '',
                        autoTranslate: true
                    }).catch(() => {});
                } else if (tab.url && /^https?:/i.test(tab.url)) {
                    const fetched = await sync.handleWebFetch(tab.url).catch(() => null);
                    if (fetched?.ok && fetched.text) {
                        await sync.sendToDichTam({
                            text: fetched.text,
                            title: fetched.title || tab.title || '',
                            sourceUrl: fetched.finalUrl || tab.url,
                            autoTranslate: true
                        }).catch(() => {});
                    }
                }
                break;
            }

            case 'stv-undo':
                await sendMessageToAllFrames(tab.id, { action: 'undoTranslation', showFeedback: true });
                break;
        }
    }

    function initialize() {
        chrome.runtime.onInstalled.addListener(() => {
            if (typeof chrome.contextMenus?.removeAll === 'function') {
                chrome.contextMenus.removeAll(createMenus);
            } else {
                createMenus();
            }
        });
        chrome.contextMenus.onClicked.addListener((info, tab) => {
            onContextMenuClicked(info, tab);
        });
        if (chrome.commands?.onCommand) {
            chrome.commands.onCommand.addListener((command, tab) => {
                if (tab?.id) {
                    dispatchHotkeyCommand(tab.id, command);
                    return;
                }
                chrome.tabs.query({ active: true, lastFocusedWindow: true }, (tabs) => {
                    if (chrome.runtime.lastError || !tabs?.[0]?.id) return;
                    dispatchHotkeyCommand(tabs[0].id, command);
                });
            });
        }
    }

    global.STVContextMenu = {
        initialize,
        broadcastActionToTab,
        dispatchHotkeyCommand
    };
})(self);
