(function (global) {
    function sanitizeInputLine(line) {
        if (typeof line !== "string") return "";
        const trimmed = line.trim();
        if (!trimmed || trimmed === '"' || trimmed === "'") return "";
        return trimmed;
    }

    function parseNameEntry(rawLine) {
        const line = sanitizeInputLine(rawLine);
        if (!line) return null;

        let prefix = "$";
        let lineContent = line;
        if (line.startsWith("@") || line.startsWith("$")) {
            prefix = line.charAt(0);
            lineContent = line.substring(1).trim();
        }

        const eqIndex = lineContent.indexOf("=");
        if (eqIndex < 0) {
            return {
                prefix,
                source: lineContent.trim(),
                target: "",
                raw: line
            };
        }

        const source = lineContent.substring(0, eqIndex).trim();
        const target = lineContent.substring(eqIndex + 1).trim();

        return {
            prefix,
            source,
            target,
            raw: line
        };
    }

    function serializeNameEntry(entry) {
        if (!entry || typeof entry !== "object") return "";
        const prefix = entry.prefix === "@" ? "@" : "$";
        const source = (entry.source || "").trim();
        const target = (entry.target || "").trim();
        if (!source) return "";
        return `${prefix}${source}=${target}`;
    }

    function removeVietnameseDiacritics(input) {
        const value = String(input || "");
        return value
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .replace(/[đĐ]/g, (ch) => (ch === "đ" ? "d" : "D"));
    }

    global.STVNameUtils = {
        sanitizeInputLine,
        parseNameEntry,
        serializeNameEntry,
        removeVietnameseDiacritics
    };
})(window);
