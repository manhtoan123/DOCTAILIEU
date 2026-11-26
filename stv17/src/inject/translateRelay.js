// ================================================================
// translateRelay.js – translation relay handlers
// ================================================================

(function (global) {
    async function requestTranslation(url, options, format = 'text') {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        try {
            const response = await fetch(url, { ...options, signal: controller.signal });
            return response.ok ? await response[format]() : null;
        } finally { clearTimeout(timer); }
    }

    function buildServerUrl(server) {
        const raw = String(server || "").trim();
        if (!raw) return "";
        const normalized = raw.replace(/^https?:\/\//i, "");
        if (!normalized) return "";
        const hasPathOrQuery = normalized.includes("/") || normalized.includes("?");
        return "https://" + normalized + (hasPathOrQuery ? "" : "/");
    }

    function handleMessage(request, sendResponse) {
        if (request?.type === "stvTranslate") {
            const url = buildServerUrl(request.server);
            if (!url) {
                sendResponse({ text: null });
                return true;
            }
            requestTranslation(url, {
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: request.body
            })
                .then(text => sendResponse({ text }))
                .catch(() => sendResponse({ text: null }));
            return true;
        }

        return false;
    }

    global.STVTranslateRelay = {
        handleMessage
    };
})(self);
