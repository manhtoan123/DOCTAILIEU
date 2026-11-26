// ================================================================
// selectionUi.js – Tooltip, selection replacement, floating button & toast
// ================================================================

(function (global) {
    const g = (id) => document.getElementById(id);

    let selMouseX = 0;
    let selMouseY = 0;
    let currentSelectionContext = null;
    let toastTimer = null;

    document.addEventListener('mousemove', (e) => {
        selMouseX = e.clientX;
        selMouseY = e.clientY;
    }, { passive: true });

    // ── Status toast for instant hotkey/action feedback ──────────
    function showToast(message, durationMs = 1500) {
        if (!message || typeof document === 'undefined') return;
        let toast = g('stv-status-toast');
        if (!toast) {
            toast = document.createElement('div');
            toast.id = 'stv-status-toast';
            toast.setAttribute('data-stv-ui', 'true');
            toast.setAttribute('role', 'status');
            toast.setAttribute('aria-live', 'polite');
            toast.setAttribute('style', [
                'position:fixed', 'right:16px', 'bottom:16px', 'z-index:2147483647',
                'background:rgba(24,24,37,0.92)', 'color:#cdd6f4',
                'border:1px solid #45475a', 'border-radius:8px',
                'padding:7px 12px', 'font:13px/1.4 Arial,sans-serif',
                'box-shadow:0 4px 16px rgba(0,0,0,.35)', 'pointer-events:none',
                'transition:opacity 0.18s ease', 'opacity:0'
            ].join(';'));
            (document.body || document.documentElement)?.appendChild(toast);
        }
        toast.textContent = message;
        toast.style.display = 'block';
        toast.style.opacity = '1';
        clearTimeout(toastTimer);
        if (durationMs > 0) {
            toastTimer = setTimeout(() => {
                if (!toast) return;
                toast.style.opacity = '0';
                setTimeout(() => {
                    if (toast && toast.style.opacity === '0') toast.style.display = 'none';
                }, 200);
            }, durationMs);
        }
    }

    // ── Selection tooltip ────────────────────────────────────────
    function hideTooltip() {
        const el = g('stv-selection-tooltip');
        if (el) el.style.display = 'none';
    }

    function createTooltip() {
        const existing = g('stv-selection-tooltip');
        if (existing) return existing;

        const el = document.createElement('div');
        el.id = 'stv-selection-tooltip';
        el.setAttribute('data-stv-ui', 'true');
        el.setAttribute('style', [
            'position:fixed', 'z-index:2147483647', 'max-width:420px', 'min-width:140px',
            'max-height:calc(100vh - 16px)', 'overflow:auto', 'background:#1e1e2e',
            'color:#cdd6f4', 'border:1px solid #45475a', 'border-radius:8px',
            'padding:10px 14px 8px', 'font-size:14px', 'line-height:1.6',
            'box-shadow:0 4px 20px rgba(0,0,0,.55)', 'display:none',
            'word-break:break-word', 'pointer-events:auto', 'font-family:Arial,sans-serif'
        ].join(';'));

        const close = document.createElement('span');
        close.textContent = '✕';
        close.setAttribute('style', 'position:absolute;top:5px;right:9px;cursor:pointer;opacity:.5;font-size:12px;');
        close.onclick = hideTooltip;
        el.appendChild(close);

        const label = document.createElement('div');
        label.id = 'stv-tooltip-label';
        label.setAttribute('style', 'font-size:11px;color:#6c7086;margin-bottom:4px;');
        label.textContent = 'STV Dịch:';
        el.appendChild(label);

        const content = document.createElement('div');
        content.id = 'stv-tooltip-content';
        el.appendChild(content);

        const actions = document.createElement('div');
        actions.setAttribute('style', 'display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;');
        el.appendChild(actions);

        const copyBtn = document.createElement('button');
        copyBtn.id = 'stv-tooltip-copy';
        copyBtn.textContent = '📋 Copy';
        copyBtn.setAttribute('style', [
            'padding:3px 10px', 'font-size:12px', 'background:#313244', 'color:#cdd6f4',
            'border:1px solid #45475a', 'border-radius:4px', 'cursor:pointer'
        ].join(';'));
        copyBtn.onclick = () => {
            const txt = g('stv-tooltip-content')?.textContent || '';
            navigator.clipboard?.writeText(txt).catch(() => {});
        };
        actions.appendChild(copyBtn);

        const replaceBtn = document.createElement('button');
        replaceBtn.id = 'stv-tooltip-replace';
        replaceBtn.textContent = '✍ Thay thế';
        replaceBtn.setAttribute('style', [
            'padding:3px 10px', 'font-size:12px', 'background:#89b4fa', 'color:#1e1e2e',
            'border:1px solid #89b4fa', 'border-radius:4px', 'cursor:pointer',
            'display:none', 'font-weight:bold'
        ].join(';'));
        actions.appendChild(replaceBtn);

        (document.body || document.documentElement).appendChild(el);
        return el;
    }

    function showTooltip(text, x, y, labelText = 'STV Dịch:') {
        const el = createTooltip();
        const content = g('stv-tooltip-content');
        if (content) content.textContent = text;
        const label = g('stv-tooltip-label');
        if (label) label.textContent = labelText || 'STV Dịch:';
        el.style.display = 'block';
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const tw = Math.min(420, vw - 20);
        let left = x;
        let top = y + 14;
        if (left + tw > vw - 10) left = vw - tw - 10;
        if (top + 140 > vh) top = y - 150;
        el.style.left = Math.max(5, left) + 'px';
        el.style.top = Math.max(5, top) + 'px';
        requestAnimationFrame(() => {
            const margin = 6;
            const rect = el.getBoundingClientRect();
            let l = rect.left;
            let t = rect.top;
            if (rect.right > vw - margin) l -= (rect.right - (vw - margin));
            if (rect.bottom > vh - margin) t -= (rect.bottom - (vh - margin));
            if (l < margin) l = margin;
            if (t < margin) t = margin;
            el.style.left = `${Math.round(l)}px`;
            el.style.top = `${Math.round(t)}px`;
        });
    }

    // ── Selection context & safe replacement ─────────────────────
    function isTextEntryElement(el) {
        if (!el || el.disabled || el.readOnly) return false;
        if (el.tagName === 'TEXTAREA') return true;
        if (el.tagName !== 'INPUT') return false;
        const type = (el.type || 'text').toLowerCase();
        return ['text', 'search', 'url', 'tel', 'password', 'email', 'number'].includes(type);
    }

    function getEditableHost(node) {
        if (!node) return null;
        const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
        if (!el) return null;
        return el.closest?.('[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"]') ||
            (el.isContentEditable ? el : null);
    }

    function getSelectionAnchorPoint(range) {
        const rect = range?.getBoundingClientRect?.();
        if (rect && (rect.width || rect.height)) {
            return {
                x: Math.min(Math.max(rect.left + rect.width / 2, 10), window.innerWidth - 10),
                y: Math.min(Math.max(rect.bottom, 10), window.innerHeight - 10)
            };
        }
        return {
            x: Math.min(Math.max(selMouseX || window.innerWidth / 2, 10), window.innerWidth - 10),
            y: Math.min(Math.max(selMouseY || window.innerHeight / 2, 10), window.innerHeight - 10)
        };
    }

    function buildInputSelectionContext(target) {
        if (!isTextEntryElement(target)) return null;
        const start = target.selectionStart;
        const end = target.selectionEnd;
        if (typeof start !== 'number' || typeof end !== 'number' || start === end) return null;
        const rawText = target.value.slice(start, end);
        if (!rawText?.trim()) return null;
        const rect = target.getBoundingClientRect();
        return {
            kind: 'form-field',
            text: rawText.trim(),
            rawText,
            element: target,
            start,
            end,
            originalValue: target.value,
            replaceable: true,
            x: Math.min(Math.max(selMouseX || rect.left + rect.width / 2, 10), window.innerWidth - 10),
            y: Math.min(Math.max(selMouseY || rect.bottom, 10), window.innerHeight - 10)
        };
    }

    function buildDocumentSelectionContext() {
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
        const rawText = sel.toString();
        if (!rawText?.trim()) return null;
        const range = sel.getRangeAt(0).cloneRange();
        const host = getEditableHost(range.commonAncestorContainer);
        const point = getSelectionAnchorPoint(range);
        return {
            kind: host ? 'contenteditable' : 'document',
            text: rawText.trim(),
            rawText,
            range,
            element: host,
            originalValue: host?.innerHTML,
            replaceable: !!host,
            x: point.x,
            y: point.y
        };
    }

    function getCurrentSelectionContext(preferredTarget = null) {
        const inputContext = buildInputSelectionContext(preferredTarget) || buildInputSelectionContext(document.activeElement);
        const selectionContext = inputContext ? null : buildDocumentSelectionContext();
        currentSelectionContext = inputContext || selectionContext;
        return currentSelectionContext;
    }

    function replaceSelectionText(selectionContext, translatedText) {
        if (!selectionContext?.replaceable || !translatedText) return false;
        if (selectionContext.kind === 'form-field') {
            const el = selectionContext.element;
            if (!el || !document.contains(el)) return false;
            if (el.value !== selectionContext.originalValue ||
                el.value.slice(selectionContext.start, selectionContext.end) !== selectionContext.rawText) return false;
            el.focus();
            if (typeof el.setSelectionRange === 'function') {
                el.setSelectionRange(selectionContext.start, selectionContext.end);
            }
            if (typeof el.setRangeText === 'function') {
                el.setRangeText(translatedText, selectionContext.start, selectionContext.end, 'end');
            } else {
                el.value = el.value.slice(0, selectionContext.start) + translatedText + el.value.slice(selectionContext.end);
            }
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
            return true;
        }
        if (selectionContext.kind === 'contenteditable' && selectionContext.range) {
            const host = selectionContext.element;
            if (!host || !document.contains(host) ||
                host.innerHTML !== selectionContext.originalValue ||
                selectionContext.range.toString() !== selectionContext.rawText) return false;
            const range = selectionContext.range.cloneRange();
            const sel = window.getSelection();
            if (!sel) return false;
            sel.removeAllRanges();
            sel.addRange(range);
            range.deleteContents();
            const textNode = document.createTextNode(translatedText);
            range.insertNode(textNode);
            const afterRange = document.createRange();
            afterRange.setStartAfter(textNode);
            afterRange.collapse(true);
            sel.removeAllRanges();
            sel.addRange(afterRange);
            host.dispatchEvent(new Event('input', { bubbles: true }));
            return true;
        }
        return false;
    }

    function updateTooltipActions(translatedText, selectionContext) {
        const copyBtn = g('stv-tooltip-copy');
        const replaceBtn = g('stv-tooltip-replace');
        if (copyBtn) copyBtn.disabled = !translatedText;
        if (replaceBtn) {
            const canReplace = !!translatedText && !!selectionContext?.replaceable;
            replaceBtn.style.display = canReplace ? 'inline-block' : 'none';
            replaceBtn.onclick = () => {
                if (replaceSelectionText(selectionContext, translatedText)) hideTooltip();
                else showTooltip('Nội dung đã thay đổi. Hãy chọn lại đoạn cần thay.', selectionContext.x, selectionContext.y);
            };
        }
    }

    document.addEventListener('mousedown', (e) => {
        const tip = g('stv-selection-tooltip');
        if (tip && tip.style.display !== 'none' && !tip.contains(e.target)) hideTooltip();
    }, true);

    // Lightweight invalidation on selectionchange (avoids forced reflows & innerHTML serialization while typing)
    document.addEventListener('selectionchange', () => {
        currentSelectionContext = null;
    });

    // ── Floating button ──────────────────────────────────────────
    function showBtn(onToggle) {
        if (g('stv-translate-button')) return;
        const btn = document.createElement('button');
        btn.id = 'stv-translate-button';
        btn.setAttribute('data-stv-ui', 'true');
        btn.setAttribute('style',
            'display:block;position:fixed;bottom:20%;left:5px;width:40px;height:40px;' +
            'background:#eaeaea80;border-radius:50%;font-size:12px;text-align:center;' +
            'z-index:2147483647;cursor:pointer;border:1px solid #ccc;box-shadow:0 0 5px rgba(0,0,0,.2);'
        );
        btn.textContent = 'Dịch';
        btn.onclick = onToggle;
        (document.body || document.documentElement)?.appendChild(btn);
    }

    function hideBtn() {
        const btn = g('stv-translate-button');
        if (btn) btn.remove();
    }

    function updateBtnLabel(isTranslated) {
        const btn = g('stv-translate-button');
        if (btn) btn.textContent = isTranslated ? 'Gốc' : 'Dịch';
    }

    global.STVSelectionUI = {
        showToast,
        createTooltip,
        showTooltip,
        hideTooltip,
        updateTooltipActions,
        isTextEntryElement,
        getEditableHost,
        buildInputSelectionContext,
        buildDocumentSelectionContext,
        getCurrentSelectionContext,
        getLastSelectionContext: () => currentSelectionContext,
        setLastSelectionContext: (ctx) => { currentSelectionContext = ctx; },
        replaceSelectionText,
        showBtn,
        hideBtn,
        updateBtnLabel
    };
})(globalThis);
