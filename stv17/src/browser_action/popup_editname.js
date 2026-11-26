const { el, getString, setString, KEYS } = window.STVStorage;
const { parseNameEntry, serializeNameEntry } = window.STVNameUtils;
const { getEditSuggest } = window.STVSuggestionEngine;
const {
    showToast,
    renderEditableContent,
    displaySuggestions,
    getEditedContent,
    renderBatchResults,
    setBatchItemEditing,
    readInlineBatchValue,
    setApplyLoading,
    updateCountdown,
    debounce
} = window.STVNameEditorUI;

let batchResults = [];
let currentTab = 'single';
let currentPrefix = '$';
let selectedWord = null;
let closeCountdownTimer = null;

function setStatus(message) {
    el('statusText').textContent = message || '';
}

function setBatchStatus(message) {
    el('batchStatusText').textContent = message || '';
}

function clearSelectionSuggestion() {
    if (selectedWord) {
        selectedWord.classList.remove('selected');
        selectedWord = null;
    }
    el('suggestionBox').classList.remove('show');
}

function switchTab(tab) {
    currentTab = tab;
    el('single').classList.remove('active');
    el('batch').classList.remove('active');
    el(tab).classList.add('active');

    document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
    const activeBtn = document.querySelector(`.tab-btn[data-tab="${tab}"]`);
    activeBtn?.classList.add('active');
}

function onWordClick(span, originalWord) {
    if (selectedWord) {
        selectedWord.classList.remove('selected');
    }

    selectedWord = span;
    selectedWord.classList.add('selected');

    const suggestions = getEditSuggest(originalWord);
    displaySuggestions(el('suggestionList'), el('suggestionBox'), suggestions, function (text) {
        if (!selectedWord) return;
        selectedWord.textContent = text;
        clearSelectionSuggestion();
    });
}

async function loadContent() {
    const inputText = el('inputText').value.trim();
    if (!inputText) {
        setStatus('⚠️ Vui lòng nhập nội dung để chỉnh sửa');
        return;
    }

    const parsed = parseNameEntry(inputText);
    if (!parsed || !parsed.source) {
        setStatus('⚠️ Dòng không hợp lệ. Dùng dạng: $nguồn=đích');
        return;
    }

    currentPrefix = parsed.prefix;
    let savedTarget = '';
    if (!parsed.target) {
        try {
            const names = await getString(KEYS.NAMEDATA, '');
            savedTarget = names.split('\n').map(parseNameEntry).find(entry =>
                entry && entry.prefix === parsed.prefix && entry.source === parsed.source)?.target || '';
        } catch (error) {
            setStatus('Không đọc được tên đã lưu: ' + error.message);
            return;
        }
        if (el('inputText').value.trim() !== inputText) return;
    }
    const editableText = parsed.target || savedTarget || parsed.source;

    renderEditableContent(el('editContent'), editableText, currentPrefix, onWordClick);

    if (currentPrefix === '@') {
        setStatus('✓ Chế độ @ (multi-word): Nhấn "Lưu & Áp dụng" để lưu');
        el('suggestionBox').classList.remove('show');
    } else if (parsed.target) {
        setStatus('✓ Đã nạp đúng format $nguồn=đích. Bạn có thể sửa vế phải rồi lưu.');
    } else {
        setStatus('✓ Gõ trực tiếp để sửa tên, hoặc click vào từ để chọn gợi ý');
    }
}

const onInputTextDebounced = debounce(function () {
    const val = el('inputText').value.trim();
    if (!val) {
        setStatus('');
        clearSelectionSuggestion();
        return;
    }
    setStatus('⌛ Đang nhập... Nhấn Enter hoặc nút "Tải & Chỉnh sửa" để nạp nội dung');
}, 300);

function processBatch() {
    const batchInput = el('batchInput').value.trim();
    if (!batchInput) {
        setBatchStatus('⚠️ Vui lòng nhập danh sách');
        return;
    }

    batchResults = [];
    const lines = batchInput.split('\n');

    for (const rawLine of lines) {
        const parsed = parseNameEntry(rawLine);
        if (!parsed || !parsed.source) continue;

        let suggested = parsed.target;
        if (!suggested) {
            if (parsed.prefix === '$') {
                const suggestions = getEditSuggest(parsed.source);
                suggested = suggestions.length > 0 ? suggestions[0].text : parsed.source;
            } else {
                suggested = parsed.source;
            }
        }

        batchResults.push({
            prefix: parsed.prefix,
            source: parsed.source,
            target: parsed.target,
            suggested,
            original: parsed.raw
        });
    }

    renderBatchResults(el('batchList'), batchResults);
    setBatchStatus(`✓ Đã xử lý ${batchResults.length} mục`);
}

function startInlineEdit(index) {
    const item = batchResults[index];
    if (!item) return;
    setBatchItemEditing(el('batchList'), index, item.suggested || '');
}

function saveInlineEdit(index) {
    const newValue = readInlineBatchValue(el('batchList'), index);
    if (!newValue) {
        showToast('⚠️ Giá trị mới không được để trống', 'error');
        return;
    }

    if (!batchResults[index]) return;
    batchResults[index].suggested = newValue;
    renderBatchResults(el('batchList'), batchResults);
    showToast('✓ Đã cập nhật mục', 'success');
}

function cancelInlineEdit() {
    renderBatchResults(el('batchList'), batchResults);
}

function handleBatchListClick(event) {
    const actionBtn = event.target.closest('button[data-action]');
    if (!actionBtn) return;

    const row = actionBtn.closest('.batch-item');
    if (!row) return;

    const index = Number(row.dataset.index);
    const action = actionBtn.dataset.action;

    if (action === 'edit') {
        startInlineEdit(index);
    } else if (action === 'save') {
        saveInlineEdit(index);
    } else if (action === 'cancel') {
        cancelInlineEdit();
    }
}

function resetEditorForCurrentTab() {
    if (currentTab === 'single') {
        el('inputText').value = '';
        el('editContent').innerHTML = '';
        setStatus('');
        clearSelectionSuggestion();
        return;
    }

    el('batchInput').value = '';
    batchResults = [];
    el('batchList').innerHTML = '';
    setBatchStatus('');
}

function startCloseCountdown(seconds) {
    if (closeCountdownTimer) {
        clearInterval(closeCountdownTimer);
        closeCountdownTimer = null;
    }

    let remaining = seconds;
    updateCountdown(remaining);

    closeCountdownTimer = setInterval(function () {
        remaining -= 1;
        if (remaining <= 0) {
            updateCountdown(0);
            clearInterval(closeCountdownTimer);
            closeCountdownTimer = null;
            window.close();
            return;
        }
        updateCountdown(remaining);
    }, 1000);
}

function applyNamedataToActivePage(namedata) {
    return new Promise((resolve, reject) => {
        const rawTabId = new URLSearchParams(location.search).get('tabId');
        const parsedTabId = rawTabId ? Number(rawTabId) : NaN;
        chrome.runtime.sendMessage({
            type: 'stvApplyNameToActiveTab',
            tabId: Number.isInteger(parsedTabId) ? parsedTabId : undefined,
            namedata: typeof namedata === 'string' ? namedata : ''
        }, response => {
            if (chrome.runtime.lastError || !response?.ok) reject(new Error('Tên đã lưu, nhưng chưa áp dụng được vào trang. Mở trang cần dịch và dịch lại.'));
            else resolve();
        });
    });
}

async function applyChanges() {
    try {
        setApplyLoading(true);
        let namedata = '';
        let addedCount = 0;

        if (currentTab === 'single') {
            const inputValue = el('inputText').value.trim();
            const editedText = getEditedContent(el('editContent')).trim();

            if (!inputValue || !editedText) {
                showToast('⚠️ Vui lòng nhập nội dung', 'error');
                return;
            }

            const parsed = parseNameEntry(inputValue);
            if (!parsed || !parsed.source) {
                showToast('⚠️ Dòng không hợp lệ. Dùng dạng: $nguồn=đích', 'error');
                return;
            }

            const newEntry = serializeNameEntry({
                prefix: parsed.prefix,
                source: parsed.source,
                target: editedText
            });

            if (!newEntry) {
                showToast('⚠️ Không thể tạo dòng dữ liệu hợp lệ', 'error');
                return;
            }

            namedata = newEntry + '\n' + namedata;
            addedCount = 1;
        } else if (currentTab === 'batch') {
            if (batchResults.length === 0) {
                showToast('⚠️ Không có dữ liệu để lưu', 'error');
                return;
            }

            const entries = batchResults
                .map(item => serializeNameEntry({
                    prefix: item.prefix,
                    source: item.source,
                    target: item.suggested
                }))
                .filter(Boolean)
                .join('\n');

            if (!entries) {
                showToast('⚠️ Không có mục hợp lệ để lưu', 'error');
                return;
            }

            namedata = entries + '\n' + namedata;
            addedCount = batchResults.length;
        }

        namedata = await window.STVStorage.mutateNames({ kind: 'upsertMany', value: namedata.trim() });
        await applyNamedataToActivePage(namedata);
        resetEditorForCurrentTab();
        showToast(`✓ Đã lưu ${addedCount} mục thành công!`, 'success');
        startCloseCountdown(3);
    } catch (error) {
        showToast('❌ Lỗi: ' + error.message, 'error');
        console.error(error);
    } finally {
        setApplyLoading(false);
    }
}

function clearEditor() {
    resetEditorForCurrentTab();
    showToast('🧹 Đã xóa nội dung tạm', 'info');
}

function bindEvents() {
    document.querySelectorAll('.tab-btn[data-tab]').forEach((btn) => {
        btn.addEventListener('click', function () {
            switchTab(btn.dataset.tab);
        });
    });

    el('loadBtn').addEventListener('click', loadContent);
    el('processBatchBtn').addEventListener('click', processBatch);
    el('applyBtn').addEventListener('click', applyChanges);
    el('clearBtn').addEventListener('click', clearEditor);
    el('closeBtn').addEventListener('click', () => window.close());

    el('batchList').addEventListener('click', handleBatchListClick);

    el('inputText').addEventListener('keypress', function (e) {
        if (e.key === 'Enter') {
            loadContent();
        }
    });

    el('inputText').addEventListener('input', onInputTextDebounced);

    el('batchInput').addEventListener('keydown', function (e) {
        if (e.key === 'Tab') {
            e.preventDefault();
            const start = e.target.selectionStart;
            const end = e.target.selectionEnd;
            e.target.value = e.target.value.substring(0, start) + '\t' + e.target.value.substring(end);
            e.target.selectionStart = e.target.selectionEnd = start + 1;
        }
    });
}

document.addEventListener('DOMContentLoaded', function () {
    bindEvents();
    switchTab('single');
});
