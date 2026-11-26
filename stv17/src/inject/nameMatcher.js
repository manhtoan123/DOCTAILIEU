// ================================================================
// nameMatcher.js – Fast Trie name matcher & domain exclusion helpers
// ================================================================

(function (global) {
    const CHINESE_RE = /[\u3400-\u9FBF]/;

    function escapeRegExp(str) {
        return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function normalizeDomainLike(input) {
        const val = (input || '').trim().toLowerCase();
        if (!val) return '';
        return val.replace(/^www\./, '');
    }

    function normalizeExcludeEntry(raw) {
        let entry = (raw || '').trim();
        if (!entry || entry.startsWith('#')) return '';
        if (/^https?:\/\//i.test(entry)) {
            try { entry = new URL(entry).hostname || ''; } catch { return ''; }
        }
        entry = entry
            .replace(/^\*\./, '')
            .replace(/^www\./i, '')
            .replace(/:\d+$/, '')
            .split('/')[0]
            .trim();
        return normalizeDomainLike(entry);
    }

    function parseExcludeDomains(rawExcludes) {
        if (typeof rawExcludes !== 'string' || !rawExcludes.trim()) return new Set();
        const set = new Set();
        for (const line of rawExcludes.split(/\r?\n/)) {
            const domain = normalizeExcludeEntry(line);
            if (domain) set.add(domain);
        }
        return set;
    }

    function isHostExcluded(host, excludeSet) {
        const domain = normalizeDomainLike(host);
        if (!domain || !excludeSet || !excludeSet.size) return false;
        if (excludeSet.has(domain)) return true;
        for (const item of excludeSet) {
            if (!item) continue;
            if (domain === item || domain.endsWith(`.${item}`)) return true;
        }
        return false;
    }

    function parseNameLine(line) {
        const trimmed = (line || '').trim();
        if (!trimmed || trimmed === '"' || trimmed === "'") return null;
        const idx = trimmed.indexOf('=');
        if (idx < 1) return null;
        const rawKey = trimmed.substring(0, idx).trim();
        const value = trimmed.substring(idx + 1).trim();
        if (!rawKey || !value) return null;
        let prefix = '';
        let source = rawKey;
        if (rawKey.startsWith('$') || rawKey.startsWith('@')) {
            prefix = rawKey.charAt(0);
            source = rawKey.substring(1).trim();
        }
        if (!source) return null;
        return { prefix, rawKey, source, value, line: trimmed };
    }

    function parseNameList(namedata) {
        if (!namedata) return [];
        const list = [];
        for (const line of String(namedata).split(/\r?\n/)) {
            const parsed = parseNameLine(line);
            if (parsed) list.push(parsed);
        }
        return list;
    }

    // ── Trie-based O(L) longest-match literal replacer ───────────
    function createTrieNode() {
        return { children: null, value: null };
    }

    function insertTrie(root, key, value) {
        let node = root;
        for (let i = 0; i < key.length; i++) {
            const code = key.charCodeAt(i);
            if (!node.children) node.children = new Map();
            let next = node.children.get(code);
            if (!next) {
                next = createTrieNode();
                node.children.set(code, next);
            }
            node = next;
        }
        // Keep the first definition if duplicate keys exist in raw input
        if (node.value === null) node.value = value;
    }

    function applyTrie(text, root) {
        if (!root || !root.children || !text) return text;
        const len = text.length;
        const rootChildren = root.children;
        let out = '';
        let lastCopied = 0;
        let i = 0;

        while (i < len) {
            let node = rootChildren.get(text.charCodeAt(i));
            if (!node) {
                i++;
                continue;
            }
            let matchEnd = -1;
            let matchVal = null;
            let j = i;
            while (node) {
                if (node.value !== null) {
                    matchEnd = j + 1;
                    matchVal = node.value;
                }
                j++;
                if (j >= len || !node.children) break;
                node = node.children.get(text.charCodeAt(j));
            }
            if (matchEnd !== -1) {
                if (i > lastCopied) out += text.slice(lastCopied, i);
                out += matchVal;
                i = matchEnd;
                lastCopied = matchEnd;
            } else {
                i++;
            }
        }

        if (lastCopied === 0) return text;
        if (lastCopied < len) out += text.slice(lastCopied);
        return out;
    }

    function compileNamedata(namedata) {
        const allTrie = createTrieNode();
        const nonChineseTrie = createTrieNode();
        const allRegex = [];
        const nonChineseRegex = [];
        let hasAllLiteral = false;
        let hasNonChineseLiteral = false;

        if (namedata) {
            for (const line of String(namedata).split(/\r?\n/)) {
                const idx = line.indexOf('=');
                if (idx < 1) continue;
                const raw = line.substring(0, idx).trim();
                const rep = line.substring(idx + 1).trim();
                if (!raw || !rep) continue;

                let pattern = raw;
                let useLiteral = false;
                if (raw.startsWith('$') || raw.startsWith('@')) {
                    pattern = raw.substring(1).trim();
                    useLiteral = true;
                }
                if (!pattern) continue;

                const isChinese = CHINESE_RE.test(pattern);
                if (useLiteral) {
                    insertTrie(allTrie, pattern, rep);
                    hasAllLiteral = true;
                    if (!isChinese) {
                        insertTrie(nonChineseTrie, pattern, rep);
                        hasNonChineseLiteral = true;
                    }
                    continue;
                }

                try {
                    const re = new RegExp(pattern, 'g');
                    allRegex.push([re, rep]);
                    if (!isChinese) nonChineseRegex.push([re, rep]);
                } catch (e) {
                    insertTrie(allTrie, pattern, rep);
                    hasAllLiteral = true;
                    if (!isChinese) {
                        insertTrie(nonChineseTrie, pattern, rep);
                        hasNonChineseLiteral = true;
                    }
                }
            }
        }

        return {
            allTrie: hasAllLiteral ? allTrie : null,
            nonChineseTrie: hasNonChineseLiteral ? nonChineseTrie : null,
            allRegex,
            nonChineseRegex
        };
    }

    function replaceWithCompiled(text, compiled, translatedOnly = false) {
        if (!text || !compiled) return text;
        const trie = translatedOnly ? compiled.nonChineseTrie : compiled.allTrie;
        const regexes = translatedOnly ? compiled.nonChineseRegex : compiled.allRegex;
        if (!trie && regexes.length === 0) return text;

        let result = trie ? applyTrie(text, trie) : text;
        for (let i = 0; i < regexes.length; i++) {
            const [re, rep] = regexes[i];
            result = result.replace(re, rep);
        }
        return result;
    }

    global.STVNameMatcher = {
        CHINESE_RE,
        escapeRegExp,
        normalizeDomainLike,
        normalizeExcludeEntry,
        parseExcludeDomains,
        isHostExcluded,
        parseNameLine,
        parseNameList,
        compileNamedata,
        replaceWithCompiled
    };
})(globalThis);
