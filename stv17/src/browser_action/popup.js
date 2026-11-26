const {
	el,
	KEYS,
	getSettings,
	getLocal,
	setLocal,
	setSync,
	setString,
	setNumber,
	setBoolString,
	mutateNames
} = window.STVStorage;

const CHECKBOX_KEYS = [
	KEYS.ENABLE,
	KEYS.ENABLE_AJAX,
	KEYS.ENABLE_SCRIPT,
	KEYS.STRICT_ARIAL,
	KEYS.SHOW_BTN
];

const OVERFLOW_MODES = ["safe", "aggressive", "off"];

function resolveOverflowModeFromSettings(settings) {
	if (OVERFLOW_MODES.includes(settings[KEYS.OVERFLOW_MODE])) {
		return settings[KEYS.OVERFLOW_MODE];
	}
	const boolOrDefault = (key, def) => settings[key] == null ? def : (settings[key] === true || settings[key] === "true");
	const h = boolOrDefault(KEYS.HEIGHT_AUTO, true);
	const w = boolOrDefault(KEYS.WIDTH_AUTO, false);
	const s = boolOrDefault(KEYS.SCALE_AUTO, true);
	if (!h && !w && !s) return "off";
	if (w) return "aggressive";
	return "safe";
}

async function saveOverflowMode(mode) {
	const normalized = OVERFLOW_MODES.includes(mode) ? mode : "safe";
	const legacy = normalized === "off"
		? { [KEYS.HEIGHT_AUTO]: "false", [KEYS.WIDTH_AUTO]: "false", [KEYS.SCALE_AUTO]: "false" }
		: normalized === "aggressive"
			? { [KEYS.HEIGHT_AUTO]: "true", [KEYS.WIDTH_AUTO]: "true", [KEYS.SCALE_AUTO]: "true" }
			: { [KEYS.HEIGHT_AUTO]: "true", [KEYS.WIDTH_AUTO]: "false", [KEYS.SCALE_AUTO]: "true" };
	await setSync({ [KEYS.OVERFLOW_MODE]: normalized, ...legacy });
}

let activeDomain = "";

function normalizeDomain(input) {
	const val = (input || "").trim().toLowerCase();
	if (!val) return "";
	return val.replace(/^www\./, "");
}

function extractDomainFromUrl(rawUrl) {
	try {
		if (!rawUrl) return "";
		const u = new URL(rawUrl);
		if (!/^https?:$/i.test(u.protocol)) return "";
		return normalizeDomain(u.hostname || "");
	} catch (e) {
		return "";
	}
}

function openManager(page, width, height) {
    const reportError = error => {
        el('settingsStatus').textContent = 'Không mở được cửa sổ: ' + error;
    };
    chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
        if (chrome.runtime.lastError) {
            reportError(chrome.runtime.lastError.message);
            return;
        }
        const tabId = tabs?.[0]?.id;
        const url = chrome.runtime.getURL('src/browser_action/' + page)
            + (Number.isInteger(tabId) ? '?tabId=' + tabId : '');
        chrome.windows.create({ url, type: 'popup', width, height, focused: true }, created => {
            if (chrome.runtime.lastError) reportError(chrome.runtime.lastError.message);
            else if (!created) reportError('Trình duyệt không tạo được cửa sổ.');
        });
    });
}

function openNameManager() {
    openManager('name_window.html', 500, 700);
}

function openExcludeManager() {
    openManager('exclude_window.html', 400, 600);
}

async function saveSetting(action) {
    try { await action(); el('settingsStatus').textContent = ''; }
    catch (error) { el('settingsStatus').textContent = 'Không lưu được cài đặt: ' + error.message; }
}

function setQuickNameStatus(message, isError = false) {
	const status = el("quickNameStatus");
	if (!status) return;
	status.textContent = message || "";
	status.className = isError ? "error" : "";
}

function parseQuickNameEntry(raw) {
	const line = String(raw || "").trim();
	const eq = line.indexOf("=");
	if (eq < 1) return null;
	const rawKey = line.slice(0, eq).trim();
	const target = line.slice(eq + 1).trim();
	const prefix = rawKey.startsWith("@") ? "@" : "$";
	const source = /^[\$@]/.test(rawKey) ? rawKey.slice(1).trim() : rawKey;
	if (!source || !target || /[\r\n=]/.test(source) || /[\r\n]/.test(target)) return null;
	return { prefix, source, target, line: `${prefix}${source}=${target}` };
}

function parseQuickNameEntries(raw) {
	const lines = String(raw || "").split(/\r?\n/).map(l => l.trim()).filter(Boolean);
	if (!lines.length) return { entries: [], invalidLine: null };
	const bySource = new Map();
	for (const line of lines) {
		const parsed = parseQuickNameEntry(line);
		if (!parsed) return { entries: [], invalidLine: line };
		bySource.set(parsed.source, parsed);
	}
	return { entries: [...bySource.values()], invalidLine: null };
}

function applyNamedataToActiveTab(namedata) {
	return new Promise((resolve) => {
		chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
			if (chrome.runtime.lastError) { resolve(false); return; }
			const tabId = tabs?.[0]?.id;
			if (!Number.isInteger(tabId)) { resolve(false); return; }
			chrome.runtime.sendMessage({
				type: "stvApplyNameToActiveTab",
				tabId,
				namedata: typeof namedata === "string" ? namedata : ""
			}, (response) => {
				resolve(!chrome.runtime.lastError && response?.ok === true);
			});
		});
	});
}

async function handleQuickNameSubmit(event) {
	event.preventDefault();
	const input = el("quickNameInput");
	const btn = el("quickAddNameBtn");
	if (!input || !btn) return;

	const { entries, invalidLine } = parseQuickNameEntries(input.value);
	if (!entries.length) {
		setQuickNameStatus(
			invalidLine
				? `Dòng không hợp lệ: "${invalidLine}". Dùng dạng: Tên Hán=Tên Việt`
				: "Nhập theo dạng: Tên Hán=Tên Việt (mỗi dòng 1 name)",
			true
		);
		input.focus();
		return;
	}

	btn.disabled = true;
	setQuickNameStatus("Đang lưu…");
	try {
		const payload = entries.map(e => e.line).join("\n");
		const updatedNamedata = await mutateNames({
			kind: "upsertMany",
			value: payload
		});
		const applied = await applyNamedataToActiveTab(updatedNamedata);
		const summary = entries.length === 1
			? `"${entries[0].line}"`
			: `${entries.length} name`;
		input.value = "";
		input.focus();
		setQuickNameStatus(applied
			? `✓ Đã thêm ${summary} và dịch lại trang.`
			: `✓ Đã thêm ${summary} (chưa dịch lại được trang, bấm Alt+A để thử lại).`);
	} catch (error) {
		setQuickNameStatus("Không thêm được: " + error.message, true);
	} finally {
		btn.disabled = false;
	}
}

function bindEventHandlers() {
	for (const key of CHECKBOX_KEYS) {
		const node = el(key);
		if (!node) continue;
		node.addEventListener("change", function () {
			saveSetting(() => setBoolString(key, this.checked));
		});
	}

	el("delaymutation").addEventListener("change", function () {
		let val = parseInt(this.value, 10);
		if (!Number.isFinite(val) || val < 20) val = 20;
		this.value = val;
		saveSetting(() => setNumber(KEYS.DELAY_MUTATION, val));
	});

	el("delaytrans").addEventListener("change", function () {
		let val = parseInt(this.value, 10);
		if (!Number.isFinite(val) || val < 30) val = 30;
		this.value = val;
		saveSetting(() => setNumber(KEYS.DELAY_TRANS, val));
	});

	el("server").addEventListener("change", function () {
		saveSetting(() => setString(KEYS.SERVER, this.value || ""));
	});

	el("bilingualMode")?.addEventListener("change", function () {
		saveSetting(() => setString(KEYS.BILINGUAL_MODE, this.value || "hover"));
	});

	el("overflowMode")?.addEventListener("change", function () {
		saveSetting(() => saveOverflowMode(this.value || "safe"));
	});

	el("openname").addEventListener("click", openNameManager);
	el("openexclude").addEventListener("click", openExcludeManager);
	el("quickNameForm")?.addEventListener("submit", handleQuickNameSubmit);
	el("quickNameInput")?.addEventListener("keydown", function (e) {
		if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
			e.preventDefault();
			el("quickNameForm")?.requestSubmit?.();
		}
	});

	el("overflow_site_mode").addEventListener("change", function () {
		saveSetting(() => saveSiteOverflowMode(this.value || "auto"));
	});

	el("openDichTamBtn")?.addEventListener("click", async function () {
		const origin = await resolveConfiguredOrigin();
		openThuPhongPath(origin, "/dich-tam");
	});

	el("openUpdatePageBtn")?.addEventListener("click", async function () {
		const origin = await resolveConfiguredOrigin();
		openThuPhongPath(origin, "/settings/about");
	});

	el("syncThuPhongBtn")?.addEventListener("click", function () {
		void syncThuPhongFromPopup();
	});

	el("thuPhongAutoSync")?.addEventListener("change", function () {
		const checked = this.checked;
		saveSetting(() => setSync({ [KEYS.THU_PHONG_AUTO_SYNC]: checked }));
		if (checked) void syncThuPhongFromPopup();
	});

	el("saveThuPhongOriginBtn")?.addEventListener("click", async function () {
		const raw = (el("thuPhongOriginInput")?.value || "").trim();
		const normalized = normalizeOriginValue(raw);
		if (!normalized) {
			setThuPhongStatus("Địa chỉ Thư Phòng phải bắt đầu bằng https:// hoặc http://.");
			return;
		}
		if (el("thuPhongOriginInput")) el("thuPhongOriginInput").value = normalized;
		await setSync({ [KEYS.THU_PHONG_ORIGIN]: normalized });
		setThuPhongStatus("Đã lưu địa chỉ: " + normalized);
		await syncThuPhongFromPopup();
		await refreshThuPhongUpdateStatus(true);
	});

	el("pixivUseLocalHelper")?.addEventListener("change", function () {
		const checked = this.checked;
		saveSetting(() => setLocal({ [KEYS.PIXIV_USE_LOCAL_HELPER]: checked }));
	});
}

const DEFAULT_THU_PHONG_ORIGIN = "https://thu-phong-private.pages.dev";

function normalizeOriginValue(raw) {
	if (!raw) return DEFAULT_THU_PHONG_ORIGIN;
	try {
		const parsed = new URL(raw);
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
		return parsed.origin.replace(/\/+$/, "");
	} catch {
		return "";
	}
}

async function resolveConfiguredOrigin() {
	const inputVal = (el("thuPhongOriginInput")?.value || "").trim();
	const normalizedInput = inputVal ? normalizeOriginValue(inputVal) : "";
	if (normalizedInput) return normalizedInput;
	const result = await getSettings([KEYS.THU_PHONG_ORIGIN]);
	return normalizeOriginValue(result?.[KEYS.THU_PHONG_ORIGIN]) || DEFAULT_THU_PHONG_ORIGIN;
}

function openThuPhongPath(origin, path) {
	const target = origin.replace(/\/+$/, "") + path;
	if (typeof chrome !== "undefined" && typeof chrome?.tabs?.create === "function") {
		chrome.tabs.create({ url: target });
	}
}

function setThuPhongStatus(text) {
	const node = el("thuPhongSyncStatus");
	if (node) node.textContent = text || "";
}

function sendRuntimeAsync(message) {
	return new Promise((resolve) => {
		if (typeof chrome === "undefined" || typeof chrome?.runtime?.sendMessage !== "function") {
			resolve({ ok: false, error: "runtime_unavailable" });
			return;
		}
		chrome.runtime.sendMessage(message, (resp) => {
			if (chrome.runtime?.lastError) {
				resolve({ ok: false, error: chrome.runtime.lastError.message });
				return;
			}
			resolve(resp || { ok: false });
		});
	});
}

function applyUpdateBanner(statusRes) {
	const banner = el("stvUpdateBanner");
	const textEl = el("stvUpdateBannerText");
	if (!banner || !textEl) return;
	if (statusRes?.hasUpdate && statusRes?.remoteRelease?.version) {
		banner.hidden = false;
		textEl.textContent = `Có STV17 v${statusRes.remoteRelease.version} (hiện tại v${statusRes.currentVersion || "?"}).`;
	} else {
		banner.hidden = true;
	}
}

async function refreshThuPhongUpdateStatus(forceCheck = false) {
	if (typeof chrome === "undefined" || typeof chrome?.runtime?.sendMessage !== "function") return;
	const statusRes = await sendRuntimeAsync({ action: "stvGetSyncStatus" });
	if (statusRes?.ok) {
		applyUpdateBanner(statusRes);
		if (statusRes.lastSyncedAt && !el("thuPhongSyncStatus")?.textContent) {
			setThuPhongStatus(`Đã đồng bộ (Name rev ${statusRes.nameRevision || 0} · Ngoại lệ rev ${statusRes.excludesRevision || 0}).`);
		}
	}
	if (forceCheck || !statusRes?.lastReleaseCheckAt || (Date.now() - statusRes.lastReleaseCheckAt > 15 * 60 * 1000)) {
		const checkRes = await sendRuntimeAsync({ action: "stvCheckUpdate" });
		if (checkRes?.ok) applyUpdateBanner(checkRes);
	}
}

async function syncThuPhongFromPopup() {
	if (typeof chrome === "undefined" || typeof chrome?.runtime?.sendMessage !== "function") return;
	const btn = el("syncThuPhongBtn");
	if (btn) btn.disabled = true;
	setThuPhongStatus("Đang đồng bộ với Thư Phòng…");
	try {
		const res = await sendRuntimeAsync({ action: "stvSyncNow" });
		if (res?.ok) {
			setThuPhongStatus(`Đã đồng bộ (Name rev ${res.nameRevision || 0} · Ngoại lệ rev ${res.excludesRevision || 0}).`);
		} else {
			setThuPhongStatus(res?.error || "Chưa đồng bộ được với Thư Phòng.");
		}
	} finally {
		if (btn) btn.disabled = false;
	}
}

function applySettingValuesToUI(settings) {
	for (const key of CHECKBOX_KEYS) {
		const node = el(key);
		if (!node) continue;
		const defaults = { heightauto: true, scaleauto: true, enablescript: true };
		node.checked = settings[key] == null ? !!defaults[key] : settings[key] === true || settings[key] === "true";
	}

	el("delaytrans").value = settings[KEYS.DELAY_TRANS] || 120;
	el("delaymutation").value = settings[KEYS.DELAY_MUTATION] || 250;
	el("server").value = settings[KEYS.SERVER] || "sangtacviet.com";
	const bilingualSel = el("bilingualMode");
	if (bilingualSel) {
		const mode = settings[KEYS.BILINGUAL_MODE];
		bilingualSel.value = ["hover", "inline", "both", "off"].includes(mode) ? mode : "hover";
	}
	const overflowSel = el("overflowMode");
	if (overflowSel) {
		overflowSel.value = resolveOverflowModeFromSettings(settings);
	}
	const originInput = el("thuPhongOriginInput");
	if (originInput) {
		originInput.value = normalizeOriginValue(settings[KEYS.THU_PHONG_ORIGIN]) || DEFAULT_THU_PHONG_ORIGIN;
	}
	const autoSyncEl = el("thuPhongAutoSync");
	if (autoSyncEl) {
		const rawAuto = settings[KEYS.THU_PHONG_AUTO_SYNC];
		autoSyncEl.checked = rawAuto == null ? true : rawAuto === true || rawAuto === "true";
	}
}

function loadSiteOverflowMode(overflowMap) {
	const label = el("site_domain_label");
	const modeSel = el("overflow_site_mode");
	if (!label || !modeSel) return;

	chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
		const tab = tabs && tabs.length ? tabs[0] : null;
		activeDomain = extractDomainFromUrl(tab?.url || "");

		if (!activeDomain) {
			label.textContent = "(không phải trang web http/https)";
			modeSel.value = "auto";
			modeSel.disabled = true;
			return;
		}

		label.textContent = activeDomain;
		modeSel.disabled = false;
		const val = overflowMap?.[activeDomain];
		modeSel.value = (val === "on" || val === "off") ? val : "auto";
	});
}

async function saveSiteOverflowMode(mode) {
	if (!activeDomain) return;
	const result = await getSettings([KEYS.OVERFLOW_DOMAIN_OVERRIDES]);
	const map = result?.[KEYS.OVERFLOW_DOMAIN_OVERRIDES] || {};
	if (mode === "on" || mode === "off") map[activeDomain] = mode;
	else delete map[activeDomain];
	await setSync({ [KEYS.OVERFLOW_DOMAIN_OVERRIDES]: map });
}

async function loadAllSettings() {
	const settings = await getSettings([
		...CHECKBOX_KEYS,
		KEYS.HEIGHT_AUTO,
		KEYS.WIDTH_AUTO,
		KEYS.SCALE_AUTO,
		KEYS.OVERFLOW_MODE,
		KEYS.DELAY_MUTATION,
		KEYS.DELAY_TRANS,
		KEYS.SERVER,
		KEYS.BILINGUAL_MODE,
		KEYS.OVERFLOW_DOMAIN_OVERRIDES,
		KEYS.THU_PHONG_ORIGIN,
		KEYS.THU_PHONG_AUTO_SYNC
	]);

	applySettingValuesToUI(settings);
	loadSiteOverflowMode(settings[KEYS.OVERFLOW_DOMAIN_OVERRIDES] || {});
	const helperEl = el("pixivUseLocalHelper");
	if (helperEl && typeof chrome !== "undefined" && typeof chrome?.storage?.local?.get === "function") {
		try {
			const local = await getLocal([KEYS.PIXIV_USE_LOCAL_HELPER]);
			const rawHelper = local?.[KEYS.PIXIV_USE_LOCAL_HELPER];
			helperEl.checked = rawHelper == null ? true : rawHelper === true || rawHelper === "true";
		} catch {
			helperEl.checked = true;
		}
	}
	void refreshThuPhongUpdateStatus(false);
}

document.addEventListener("DOMContentLoaded", function () {
	bindEventHandlers();
	loadAllSettings().catch(error => { el('settingsStatus').textContent = 'Không đọc được cài đặt: ' + error.message; });
});
