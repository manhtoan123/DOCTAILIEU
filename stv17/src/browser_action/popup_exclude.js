const { el, getString, setString, KEYS } = window.STVStorage;

function showMessage(msg){
    const msgBox = el("message");
    msgBox.style.display = "block";
    msgBox.innerText = msg;
    setTimeout(function(){
        msgBox.style.display = "none";
    }, 1200);
}

document.addEventListener("DOMContentLoaded",async function() {
    var excludeData = await getString(KEYS.EXCLUDES, "");
    if(excludeData){
        el("excludes").value = excludeData;
    }
    function pushExcludesIfAvailable(baseMessage) {
        if (typeof chrome === "undefined" || typeof chrome?.runtime?.sendMessage !== "function") return;
        chrome.runtime.sendMessage({ action: "stvPushExcludes", force: true }, function(resp) {
            if (chrome.runtime?.lastError || !resp?.ok) return;
            showMessage(baseMessage + " · Đã đồng bộ lên Thư Phòng.");
        });
    }

    el("syncExcludesBtn")?.addEventListener("click", function() {
        if (typeof chrome === "undefined" || typeof chrome?.runtime?.sendMessage !== "function") {
            showMessage("Chế độ hiện tại chưa hỗ trợ đồng bộ nền.");
            return;
        }
        const btn = this;
        btn.disabled = true;
        showMessage("Đang đồng bộ Ngoại lệ với Thư Phòng…");
        chrome.runtime.sendMessage({ action: "stvSyncNow" }, async function(resp) {
            btn.disabled = false;
            if (chrome.runtime?.lastError || !resp?.ok) {
                showMessage("Đồng bộ thất bại: " + (chrome.runtime?.lastError?.message || resp?.error || "Không rõ lỗi"));
                return;
            }
            const refreshed = await getString(KEYS.EXCLUDES, "");
            el("excludes").value = refreshed || "";
            showMessage("Đã đồng bộ Ngoại lệ với Thư Phòng.");
        });
    });

	el("save").addEventListener("click", async function(){
		var data = el("excludes").value;
        try {
            await setString(KEYS.EXCLUDES, data);
            showMessage("Đã lưu thành công.");
            pushExcludesIfAvailable("Đã lưu thành công.");
        } catch (error) { showMessage('Không lưu được: ' + error.message); }
	});
    el("addCurrent").addEventListener("click", function(){
        const rawTab = new URLSearchParams(location.search).get('tabId');
        const tabId = rawTab === null ? null : Number(rawTab);
        chrome.tabs.query(Number.isInteger(tabId) ? {} : {active: true, lastFocusedWindow: true}, async function(tabs) {
            try {
            if (chrome.runtime.lastError) throw new Error(chrome.runtime.lastError.message);
            if (Number.isInteger(tabId)) tabs = tabs.filter(tab => tab.id === tabId);
            var url = tabs?.[0]?.url || '';
            var parsed = new URL(url);
            if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Chọn một trang web http/https.');
            var domain = parsed.hostname;
            var excludeField = el("excludes");
            var currentExcludes = excludeField.value.trim().split('\n').filter(line => line.trim() !== '');
            if (!currentExcludes.includes(domain)) {
                currentExcludes.push(domain);
                excludeField.value = currentExcludes.join('\n');
            }
            await setString(KEYS.EXCLUDES, excludeField.value);
            showMessage("Đã thêm.");
            pushExcludesIfAvailable("Đã thêm.");
            } catch (error) { showMessage('Không thêm được: ' + error.message); }
        });
    });
});
