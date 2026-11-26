(function (global) {
    let nameSnapshot;
    function mutateNames(operation) {
        return new Promise((resolve, reject) => chrome.runtime.sendMessage({ type: 'stvMutateNames', operation }, response => {
            if (chrome.runtime.lastError || !response?.ok) reject(new Error(chrome.runtime.lastError?.message || response?.error || 'Không lưu được danh sách tên.'));
            else { nameSnapshot = response.namedata; resolve(response.namedata); }
        }));
    }
    const KEYS = {
        NAMEDATA: "namedata",
        EXCLUDES: "excludes",
        DELAY_MUTATION: "delaymutation",
        DELAY_TRANS: "delaytrans",
        SERVER: "server",
        ENABLE: "enable",
        HEIGHT_AUTO: "heightauto",
        WIDTH_AUTO: "widthauto",
        SCALE_AUTO: "scaleauto",
        ENABLE_AJAX: "enableajax",
        ENABLE_SCRIPT: "enablescript",
        STRICT_ARIAL: "strictarial",
        SHOW_BTN: "showbtn",
        BILINGUAL_MODE: "bilingualMode",
        OVERFLOW_MODE: "overflowMode",
        OVERFLOW_DOMAIN_OVERRIDES: "overflowDomainOverrides",
        THU_PHONG_ORIGIN: "thuPhongOrigin",
        THU_PHONG_AUTO_SYNC: "thuPhongAutoSync",
        PIXIV_USE_LOCAL_HELPER: "stvPixivUseLocalHelper"
    };

    function el(id) {
        return document.getElementById(id);
    }

    function getSync(keys) {
        return new Promise((resolve, reject) => {
            chrome.storage.sync.get(keys, function (result) {
                if (chrome.runtime.lastError) { reject(new Error(chrome.runtime.lastError.message)); return; }
                resolve(result || {});
            });
        });
    }

    function setSync(valueObject) {
        return new Promise((resolve, reject) => {
            chrome.storage.sync.set(valueObject, function () {
                if (chrome.runtime.lastError) { reject(new Error(chrome.runtime.lastError.message)); return; }
                resolve();
            });
        });
    }

    function getLocal(keys) {
        return new Promise((resolve, reject) => {
            chrome.storage.local.get(keys, function (result) {
                if (chrome.runtime.lastError) { reject(new Error(chrome.runtime.lastError.message)); return; }
                resolve(result || {});
            });
        });
    }

    function setLocal(valueObject) {
        return new Promise((resolve, reject) => {
            chrome.storage.local.set(valueObject, function () {
                if (chrome.runtime.lastError) { reject(new Error(chrome.runtime.lastError.message)); return; }
                resolve();
            });
        });
    }

    async function getSettings(keys) {
        return await getSync(keys);
    }

    async function getString(key, defaultValue) {
        const isLargeData = key === KEYS.NAMEDATA;
        const storage = isLargeData ? getLocal : getSync;
        const result = await storage([key]);
        const value = result[key];
        if (value === undefined || value === null) {
            if (isLargeData && defaultValue === '') {
                const syncResult = await getSync([key]);
                if (syncResult[key]) { nameSnapshot = String(syncResult[key]); return nameSnapshot; }
            }
            if (isLargeData) nameSnapshot = defaultValue;
            return defaultValue;
        }
        if (isLargeData) nameSnapshot = String(value);
        return String(value);
    }

    async function setString(key, value) {
        if (key === KEYS.NAMEDATA) {
            return await mutateNames({ kind: 'replace', expected: nameSnapshot, value });
        } else {
            await setSync({ [key]: value });
            return value;
        }
    }

    async function getNumber(key, defaultValue) {
        const result = await getSync([key]);
        const raw = result[key];
        if (raw === undefined || raw === null || raw === "") return defaultValue;
        const num = Number(raw);
        return Number.isFinite(num) ? num : defaultValue;
    }

    async function setNumber(key, value) {
        await setSync({ [key]: value });
    }

    async function getBoolString(key, defaultValue) {
        const result = await getSync([key]);
        const raw = result[key];
        if (raw === undefined || raw === null) return !!defaultValue;
        return raw === true || raw === "true";
    }

    async function setBoolString(key, value) {
        await setSync({ [key]: value ? "true" : "false" });
    }

    global.STVStorage = {
        mutateNames,
        KEYS,
        el,
        getSync,
        setSync,
        getLocal,
        setLocal,
        getSettings,
        getString,
        setString,
        getNumber,
        setNumber,
        getBoolString,
        setBoolString
    };
})(window);
