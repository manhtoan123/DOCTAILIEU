const { el, getString, setString, KEYS } = window.STVStorage;

let messageTimer = null;

function normalizeImportedText(text) {
    return String(text || '')
        .replace(/^\uFEFF/, '')
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n');
}

function showMessage(msg) {
    const msgBox = el('message');
    if (!msgBox) return;

    msgBox.style.display = 'block';
    msgBox.innerText = msg;

    if (messageTimer) {
        clearTimeout(messageTimer);
    }

    messageTimer = setTimeout(function () {
        msgBox.style.display = 'none';
        msgBox.innerText = '';
    }, 1800);
}

function countNameEntries(rawText) {
    const lines = normalizeImportedText(rawText).split('\n');
    let count = 0;

    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed === '"' || trimmed === "'") continue;
        if (!trimmed.includes('=')) continue;
        count += 1;
    }

    return count;
}

async function readFileAsText(file) {
    if (!file) return '';
    if (typeof file.text === 'function') {
        return await file.text();
    }

    return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result || '');
        reader.onerror = () => reject(reader.error || new Error('Không đọc được file'));
        reader.readAsText(file);
    });
}

async function importFromFile(file) {
    if (!file) return;

    try {
        const raw = await readFileAsText(file);
        const text = normalizeImportedText(raw);

        el('name').value = text;
        showMessage(`Đã nạp file "${file.name}" thành công (${countNameEntries(text)} mục hợp lệ).`);
    } catch (error) {
        showMessage('Không thể đọc file name.');
        console.error(error);
    }
}

document.addEventListener("DOMContentLoaded", async function() {
    const namedata = await getString(KEYS.NAMEDATA, "");
    if (namedata) {
        el("name").value = namedata;
    }

    el('importBtn').addEventListener('click', function () {
        el('importFile')?.click();
    });

    el('importFile').addEventListener('change', async function () {
        const file = this.files && this.files[0];
        if (!file) return;
        await importFromFile(file);
        this.value = '';
    });

    el("syncNamesBtn")?.addEventListener("click", async function() {
        if (typeof chrome === "undefined" || typeof chrome?.runtime?.sendMessage !== "function") {
            showMessage("Chế độ hiện tại chưa hỗ trợ đồng bộ nền.");
            return;
        }
        const btn = this;
        btn.disabled = true;
        showMessage("Đang đồng bộ Name với Thư Phòng…");
        chrome.runtime.sendMessage({ action: "stvSyncNow" }, async function(resp) {
            btn.disabled = false;
            if (chrome.runtime?.lastError || !resp?.ok) {
                showMessage("Đồng bộ thất bại: " + (chrome.runtime?.lastError?.message || resp?.error || "Không rõ lỗi"));
                return;
            }
            const refreshed = await getString(KEYS.NAMEDATA, "");
            el("name").value = refreshed || "";
            const total = countNameEntries(refreshed || "");
            showMessage(`Đã đồng bộ 2 chiều với Thư Phòng (${total} mục).`);
        });
    });

    el("save").addEventListener("click", async function() {
        const data = normalizeImportedText(el("name").value);

        try {
            const saved = await setString(KEYS.NAMEDATA, data);
            if (typeof saved === 'string') el("name").value = saved;

            const finalText = typeof saved === 'string' ? saved : data;
            const total = countNameEntries(finalText);
            const baseMsg = total > 1
                ? `Đã nhận list name thành công (${total} mục hợp lệ, đã loại trùng).`
                : total === 1
                    ? 'Đã nhận name thành công.'
                    : (finalText || '').trim()
                        ? 'Đã lưu nội dung name thành công.'
                        : 'Đã xoá danh sách name.';
            showMessage(baseMsg);
            if (typeof chrome !== "undefined" && typeof chrome?.runtime?.sendMessage === "function") {
                chrome.runtime.sendMessage({ action: "stvPushNames", force: true }, function(resp) {
                    if (chrome.runtime?.lastError || !resp?.ok) return;
                    showMessage(baseMsg + " · Đã đồng bộ lên Thư Phòng.");
                });
            }
        } catch (error) {
            showMessage('Lưu name thất bại: ' + error.message);
            console.error(error);
        }
    });
});
