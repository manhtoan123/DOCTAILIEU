// ================================================================
// overflowFix.js – Safe, layout-aware batched overflow correction
// Handles both box overflow and Flexbox/Grid viewport overflow,
// including late-loaded / dynamically mutated content.
// ================================================================

(function (global) {
    const STV_CALC_ATTR = 'data-stv-calculated';
    const OVERFLOW_FIX_BLOCKED_HOST_RE = /(\.|^)(x\.com|twitter\.com|bilibili\.com|acquainte\.xyz|catai\.wiki)$/i;
    const MEDIA_SELECTOR = 'img,picture,video,audio,canvas,svg,iframe';
    const FRAGILE_ANCESTOR_SELECTOR = [
        '[data-injector="nano"]', '.bpx-docker', '.bpx-player-container',
        '.bili-card-inline-player', '.bpx-player-video-area', '.bpx-player-control-wrap',
        '.bili-cover-card__stats', '.bili-card-watch-later',
        '#__next', '[data-nextjs-scroll-focus-boundary]', '.loading-backdrop',
        '.backdrop-blur-sm', '.nprogress-custom-parent', '#nprogress'
    ].join(',');
    const FRAGILE_CLASS_RE = /(^|\s)(bpx-player|bpx-|bili-card-inline-player|bili-cover-card__stats|bili-card-watch-later|loading-backdrop|backdrop-blur-sm)(\s|$)/;
    const CONTAINER_SELECTOR = `div:not([${STV_CALC_ATTR}]),nav:not([${STV_CALC_ATTR}]),main:not([${STV_CALC_ATTR}]),section:not([${STV_CALC_ATTR}])`;
    const SCALE_SELECTOR = ['p', 'a', 'label', 'button', 'li', 'span', 'i', 'h1', 'h2', 'h3', 'h4', "[type='submit']"]
        .map(t => `${t}:not([${STV_CALC_ATTR}])`).join(',');

    const overflowStyles = new Map();
    const calculatedElements = new Set();

    function markCalculated(el, value) {
        calculatedElements.add(el);
        el.setAttribute(STV_CALC_ATTR, value);
    }

    function invalidateCalculatedForNodes(nodes) {
        if (!nodes || !nodes.length) return;
        for (let i = 0; i < nodes.length; i++) {
            const node = nodes[i];
            if (!node || !node.isConnected) continue;
            let el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
            for (let depth = 0; el && depth < 4 && el !== document.body && el !== document.documentElement; depth++) {
                if (el.getAttribute(STV_CALC_ATTR) === 'true') {
                    el.removeAttribute(STV_CALC_ATTR);
                    calculatedElements.delete(el);
                }
                el = el.parentElement;
            }
        }
    }

    function setOverflowStyle(el, values) {
        let changes = overflowStyles.get(el);
        if (!changes) overflowStyles.set(el, changes = new Map());
        for (const key in values) {
            const property = key.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
            const previous = changes.get(property);
            const live = el.style.getPropertyValue(property);
            const priority = el.style.getPropertyPriority(property);
            if (!previous || live !== previous.applied || priority !== previous.appliedPriority) {
                changes.set(property, { value: live, priority });
            }
            el.style[key] = values[key];
            const record = changes.get(property);
            record.applied = el.style.getPropertyValue(property);
            record.appliedPriority = el.style.getPropertyPriority(property);
        }
    }

    function restoreOverflowStyles() {
        for (const [el, properties] of overflowStyles) {
            for (const [property, record] of properties) {
                if (el.style.getPropertyValue(property) !== record.applied ||
                    el.style.getPropertyPriority(property) !== record.appliedPriority) continue;
                if (record.value) el.style.setProperty(property, record.value, record.priority);
                else el.style.removeProperty(property);
            }
        }
        overflowStyles.clear();
        for (const el of calculatedElements) el.removeAttribute(STV_CALC_ATTR);
        calculatedElements.clear();
    }

    function pruneDisconnected() {
        for (const el of overflowStyles.keys()) {
            if (!el.isConnected) overflowStyles.delete(el);
        }
        for (const el of calculatedElements) {
            if (!el.isConnected) calculatedElements.delete(el);
        }
    }

    function hasNextJsSignals() {
        if (typeof document === 'undefined') return false;
        if (document.getElementById('__NEXT_DATA__')) return true;
        if (document.getElementById('__next')) return true;
        if (document.querySelector('script[src*="/_next/static/chunks/"]')) return true;
        const body = document.body;
        if (!body) return false;
        return body.hasAttribute('data-api-prefix')
            || body.hasAttribute('data-pubic-api-prefix')
            || body.hasAttribute('data-public-edition');
    }

    function resolveOverflowMode(setting) {
        if (!setting) return 'safe';
        if (setting.overflowMode === 'off' || setting.overflowMode === 'safe' || setting.overflowMode === 'aggressive') {
            return setting.overflowMode;
        }
        if (setting.heightauto === false && !setting.widthauto && setting.scaleauto === false) {
            return 'off';
        }
        if (setting.widthauto) return 'aggressive';
        return 'safe';
    }

    function shouldDisableAggressiveOverflowFix(overflowDomainMode, uiHost) {
        if (overflowDomainMode === 'on') return false;
        if (overflowDomainMode === 'off') return true;
        return OVERFLOW_FIX_BLOCKED_HOST_RE.test(uiHost || '') || hasNextJsSignals();
    }

    function isOverflowing(el) {
        return el.clientWidth < el.scrollWidth || el.clientHeight < el.scrollHeight;
    }

    function hasLineClamp(stl) {
        if (!stl) return false;
        const clamp = stl.webkitLineClamp || stl.getPropertyValue?.('-webkit-line-clamp') || stl.lineClamp;
        return !!(clamp && clamp !== 'none' && clamp !== 'unset' && clamp !== '0');
    }

    function isInsideFlexOrGrid(el, getStyle) {
        const parent = el?.parentElement;
        if (!parent || parent === document.body || parent === document.documentElement) return false;
        const ps = getStyle(parent);
        return !!(ps && (ps.display.includes('flex') || ps.display.includes('grid')));
    }

    function isScrollableX(stl) {
        return stl && (stl.overflowX === 'auto' || stl.overflowX === 'scroll');
    }

    function isFragileUiElement(el, stl, styleCache = null, ancestorCache = null) {
        if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
        if (el.matches(MEDIA_SELECTOR)) return true;
        const cls = (el.className && typeof el.className === 'string') ? el.className : '';
        if (cls && FRAGILE_CLASS_RE.test(cls)) return true;
        if (el.closest?.(FRAGILE_ANCESTOR_SELECTOR)) return true;

        const getStyle = (node) => {
            if (node === el && stl) return stl;
            if (styleCache?.has(node)) return styleCache.get(node);
            const computed = getComputedStyle(node);
            styleCache?.set(node, computed);
            return computed;
        };

        stl = getStyle(el);
        if (stl.display.includes('grid') || stl.display.includes('flex')) return true;
        if (hasLineClamp(stl)) return true;

        const chain = [];
        let ancestorFragile = false;
        for (let ancestor = el; ancestor; ancestor = ancestor.parentElement) {
            if (ancestorCache?.has(ancestor)) {
                ancestorFragile = ancestorCache.get(ancestor);
                break;
            }
            const css = getStyle(ancestor);
            const isSelfFragile = ancestor.hidden || ancestor.getAttribute('aria-hidden') === 'true' ||
                css.display === 'none' || css.visibility === 'hidden' ||
                css.position === 'absolute' || css.position === 'fixed' || css.position === 'sticky' ||
                (css.backgroundImage && css.backgroundImage !== 'none');
            chain.push(ancestor);
            if (isSelfFragile) {
                ancestorFragile = true;
                break;
            }
        }
        if (ancestorCache) {
            for (let i = 0; i < chain.length; i++) ancestorCache.set(chain[i], ancestorFragile);
        }
        if (ancestorFragile) return true;

        if (el.querySelector(MEDIA_SELECTOR)) return true;
        return false;
    }

    // ── Viewport horizontal overflow guard (fixes Flex/Grid blowout like Pixiv) ─
    function isSafeForFlexConstraint(el, getStyle) {
        if (!el || el === document.body || el === document.documentElement) return false;
        if (el.matches(MEDIA_SELECTOR)) return false;
        const stl = getStyle(el);
        if (stl.position === 'fixed' || stl.position === 'absolute' || stl.position === 'sticky') return false;
        if (stl.display === 'none' || stl.visibility === 'hidden') return false;
        if (isScrollableX(stl)) return false;
        return true;
    }

    function fixHorizontalViewportOverflow(specificNodes, isIgnore, getStyle, styleCache, ancestorCache) {
        const docEl = document.documentElement;
        const vw = typeof window !== 'undefined' ? (docEl?.clientWidth || window.innerWidth) : 0;
        if (!docEl || !vw || docEl.scrollWidth <= vw + 1) return;

        // Collect candidate elements that received text or belong to newly loaded roots
        const candidates = new Set();
        if (specificNodes && specificNodes.length) {
            for (let i = 0; i < specificNodes.length; i++) {
                const node = specificNodes[i];
                if (!node || !node.isConnected) continue;
                const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
                if (!el || isIgnore(el)) continue;
                candidates.add(el);
                if (node.nodeType === Node.ELEMENT_NODE && el.querySelectorAll) {
                    const inner = el.querySelectorAll('[data-stv-translated-node],a,p,span,li,h1,h2,h3,h4,div');
                    for (let j = 0; j < inner.length; j++) candidates.add(inner[j]);
                }
            }
        } else {
            const translated = document.querySelectorAll('[data-stv-translated-node]');
            for (let i = 0; i < translated.length; i++) candidates.add(translated[i]);
        }

        if (!candidates.size) return;

        const writes = new Map();
        const queueWrite = (el, patch) => {
            const existing = writes.get(el);
            if (existing) Object.assign(existing, patch);
            else writes.set(el, { ...patch });
        };

        for (const el of candidates) {
            if (!el.isConnected || isIgnore(el)) continue;
            if (typeof el.getBoundingClientRect !== 'function') continue;
            const rect = el.getBoundingClientRect();
            const exceedsViewport = rect.width > 0 && rect.right > vw + 1;
            const exceedsSelf = el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1;
            if (!exceedsViewport && !exceedsSelf) continue;

            // Check if inside an intentionally horizontally scrollable container
            let insideScrollX = false;
            for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
                if (isScrollableX(getStyle(p))) { insideScrollX = true; break; }
            }
            if (insideScrollX) continue;

            const stl = getStyle(el);
            if (!isFragileUiElement(el, stl, styleCache, ancestorCache)) {
                const patch = { overflowWrap: 'anywhere', maxWidth: '100%' };
                if (stl.whiteSpace === 'nowrap') {
                    const textLen = (el.textContent || '').trim().length;
                    if (textLen > 20 || exceedsViewport) {
                        patch.whiteSpace = 'normal';
                    } else {
                        patch.overflow = 'hidden';
                        patch.textOverflow = 'ellipsis';
                    }
                }
                queueWrite(el, patch);
            }

            // Constrain flex/grid ancestor chain so flex items cannot expand past viewport width
            let cur = el;
            for (let depth = 0; cur && depth < 12 && cur !== document.body && cur !== docEl; depth++) {
                const parent = cur.parentElement;
                if (!parent || parent === docEl) break;
                const parentStyle = getStyle(parent);
                if (isScrollableX(parentStyle)) break;

                if ((parentStyle.display.includes('flex') || parentStyle.display.includes('grid')) &&
                    isSafeForFlexConstraint(cur, getStyle)) {
                    queueWrite(cur, { minWidth: '0', maxWidth: '100%' });
                }

                const curStyle = getStyle(cur);
                if (curStyle.whiteSpace === 'nowrap' && isSafeForFlexConstraint(cur, getStyle) &&
                    !cur.matches('button,[role="button"],nav,nav *')) {
                    const curRect = cur.getBoundingClientRect();
                    if (curRect.right > vw + 1 && (cur.textContent || '').trim().length > 20) {
                        queueWrite(cur, { whiteSpace: 'normal', overflowWrap: 'anywhere' });
                    }
                }
                cur = parent;
            }
        }

        for (const [el, patch] of writes) {
            setOverflowStyle(el, patch);
        }
    }

    function collectScopedElements(roots, selector) {
        if (!roots || !roots.length) {
            return Array.from(document.querySelectorAll(selector));
        }
        const found = new Set();
        for (let i = 0; i < roots.length; i++) {
            const node = roots[i];
            if (!node || !node.isConnected) continue;
            let el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
            if (!el) continue;
            // Walk up 3 ancestor levels so enclosing containers of late-loaded text are included
            let up = el;
            for (let depth = 0; up && depth < 4 && up !== document.body && up !== document.documentElement; depth++) {
                if (up.matches?.(selector)) found.add(up);
                up = up.parentElement;
            }
            if (node.nodeType === Node.ELEMENT_NODE) {
                const descendants = el.querySelectorAll?.(selector);
                if (descendants) {
                    for (let j = 0; j < descendants.length; j++) found.add(descendants[j]);
                }
            }
        }
        return Array.from(found);
    }

    function removeOverflow({ setting, overflowDomainMode, uiHost, isIgnore, specificNodes = null }) {
        if (shouldDisableAggressiveOverflowFix(overflowDomainMode, uiHost)) return;
        const mode = resolveOverflowMode(setting);
        if (mode === 'off') return;

        const isAggressive = mode === 'aggressive';
        const allowHeightAuto = setting.heightauto !== false;
        const allowWidthAuto = isAggressive && !!setting.widthauto;
        const allowScaleAuto = setting.scaleauto !== false;
        if (!allowHeightAuto && !allowWidthAuto && !allowScaleAuto) return;

        // Re-evaluate elements that just received newly loaded/translated text
        if (specificNodes && specificNodes.length) {
            invalidateCalculatedForNodes(specificNodes);
        }

        const styleCache = new Map();
        const ancestorCache = new Map();
        const getStyle = (el) => {
            if (styleCache.has(el)) return styleCache.get(el);
            const computed = getComputedStyle(el);
            styleCache.set(el, computed);
            return computed;
        };

        // ── Pass 0: Fix Flexbox/Grid viewport horizontal blowout first ──
        fixHorizontalViewportOverflow(specificNodes, isIgnore, getStyle, styleCache, ancestorCache);

        // ── Pass 1: Container height/width correction (batched read -> write) ──
        if (allowHeightAuto || allowWidthAuto) {
            const containerCandidates = collectScopedElements(specificNodes, CONTAINER_SELECTOR);
            const containerWrites = [];

            for (let i = 0; i < containerCandidates.length; i++) {
                const e = containerCandidates[i];
                if (e.hasAttribute(STV_CALC_ATTR)) continue;
                if (isIgnore(e)) { markCalculated(e, 'skip'); continue; }

                const isNav = e.tagName === 'NAV';
                const horizOverflow = e.clientWidth < e.scrollWidth;
                const vertOverflow = e.clientHeight < e.scrollHeight;
                const overflowing = horizOverflow || vertOverflow;
                if (!overflowing && !(isAggressive && isNav)) {
                    markCalculated(e, 'true');
                    continue;
                }

                const stl = getStyle(e);
                if (isFragileUiElement(e, stl, styleCache, ancestorCache)) {
                    markCalculated(e, 'skip');
                    continue;
                }

                if (!isAggressive && isInsideFlexOrGrid(e, getStyle)) {
                    markCalculated(e, 'skip');
                    continue;
                }
                markCalculated(e, 'true');

                const patch = {};
                let hasPatch = false;
                if (overflowing) {
                    if (allowHeightAuto) {
                        const h = parseInt(stl.height, 10);
                        if (stl.maxHeight === 'none' && !isNaN(h)) { patch.maxHeight = (h * 2) + 'px'; hasPatch = true; }
                        if (!isNaN(h) && h + 'px' === stl.height) { patch.minHeight = stl.height; hasPatch = true; }
                        if (stl.overflowY !== 'auto' && stl.overflowY !== 'scroll') { patch.height = 'auto'; hasPatch = true; }
                    }
                    if (horizOverflow) {
                        if (allowWidthAuto) {
                            const w = parseInt(stl.width, 10);
                            if (!isNaN(w) && w + 'px' === stl.width) { patch.minWidth = stl.width; hasPatch = true; }
                            patch.width = 'auto';
                            hasPatch = true;
                        } else if (stl.whiteSpace !== 'nowrap') {
                            patch.overflowWrap = 'anywhere';
                            hasPatch = true;
                        }
                    }
                }
                if (isAggressive && isNav) {
                    const fs = parseInt(stl.fontSize, 10);
                    if (!isNaN(fs)) patch.fontSize = (fs * 0.75) + 'px';
                    patch.overflow = 'hidden';
                    hasPatch = true;
                }
                if (hasPatch) containerWrites.push([e, patch]);
            }

            const ulCandidates = collectScopedElements(specificNodes, `ul:not([${STV_CALC_ATTR}])`);
            for (let i = 0; i < ulCandidates.length; i++) {
                const e = ulCandidates[i];
                if (e.hasAttribute(STV_CALC_ATTR)) continue;
                if (isIgnore(e)) { markCalculated(e, 'skip'); continue; }

                const ulOverflow = isOverflowing(e);
                if (ulOverflow) {
                    const stl = getStyle(e);
                    if (isFragileUiElement(e, stl, styleCache, ancestorCache) || (!isAggressive && isInsideFlexOrGrid(e, getStyle))) {
                        markCalculated(e, 'skip');
                    } else {
                        markCalculated(e, 'true');
                        const patch = {};
                        if (allowHeightAuto) {
                            const h = parseInt(stl.height, 10);
                            if (!isNaN(h) && h + 'px' === stl.height) patch.minHeight = stl.height;
                            if (stl.overflowY !== 'auto' && stl.overflowY !== 'scroll') patch.height = 'auto';
                        }
                        if (allowWidthAuto || (isAggressive && stl.position === 'absolute')) {
                            const w = parseInt(stl.width, 10);
                            if (!isNaN(w) && w + 'px' === stl.width) patch.minWidth = stl.width;
                            patch.width = 'auto';
                        }
                        if (Object.keys(patch).length) containerWrites.push([e, patch]);
                    }
                } else {
                    markCalculated(e, 'true');
                }

                if (isAggressive) {
                    const p = e.parentElement;
                    if (p && !p.hasAttribute(STV_CALC_ATTR)) {
                        if (isIgnore(p)) { markCalculated(p, 'skip'); continue; }
                        if (!isOverflowing(p)) continue;
                        const ps = getStyle(p);
                        if (isFragileUiElement(p, ps, styleCache, ancestorCache)) {
                            markCalculated(p, 'skip');
                            continue;
                        }
                        markCalculated(p, 'true');
                        const patch = {};
                        if (allowHeightAuto) {
                            const h = parseInt(ps.height, 10);
                            if (!isNaN(h) && h + 'px' === ps.height) patch.minHeight = ps.height;
                            if (ps.overflowY !== 'auto' && ps.overflowY !== 'scroll') patch.height = 'auto';
                        }
                        if (ps.position === 'absolute' || allowWidthAuto) {
                            const w = parseInt(ps.width, 10);
                            if (!isNaN(w) && w + 'px' === ps.width) patch.minWidth = ps.width;
                            patch.width = 'auto';
                        }
                        if (Object.keys(patch).length) containerWrites.push([p, patch]);
                    }
                }
            }

            for (let i = 0; i < containerWrites.length; i++) {
                setOverflowStyle(containerWrites[i][0], containerWrites[i][1]);
            }
        }

        // ── Pass 2: Safe text wrapping & font scaling (NEVER forces nowrap!) ──
        if (allowScaleAuto) {
            const scaleCandidates = collectScopedElements(specificNodes, SCALE_SELECTOR);
            const wrapWrites = [];
            let shrinkQueue = [];

            for (let i = 0; i < scaleCandidates.length; i++) {
                const e = scaleCandidates[i];
                if (e.hasAttribute(STV_CALC_ATTR)) continue;
                if (isIgnore(e)) { markCalculated(e, 'skip'); continue; }

                const horizOverflow = e.clientWidth < e.scrollWidth;
                const vertOverflow = e.clientHeight < e.scrollHeight;
                if (!horizOverflow && !vertOverflow) {
                    markCalculated(e, 'true');
                    continue;
                }

                const stl = getStyle(e);
                if (isFragileUiElement(e, stl, styleCache, ancestorCache)) {
                    markCalculated(e, 'skip');
                    continue;
                }
                markCalculated(e, 'true');

                const tag = e.tagName;
                if (tag === 'A' && !String(e.className || '').match(/btn|click|button/i) && e.children.length > 1) continue;
                if (tag === 'LABEL' && e.children.length > 1) continue;

                const wasNowrap = stl.whiteSpace === 'nowrap';
                const inFlexGrid = isInsideFlexOrGrid(e, getStyle);

                if (horizOverflow && !wasNowrap) {
                    const wrapPatch = { overflowWrap: 'anywhere' };
                    if (inFlexGrid) wrapPatch.minWidth = '0';
                    wrapWrites.push([e, wrapPatch]);
                }

                const fontsize = parseInt(stl.fontSize, 10);
                if (isNaN(fontsize)) continue;
                const pd = parseInt(stl.paddingLeft, 10) || 0;
                const mult = fontsize > 26 ? 4 : fontsize > 22 ? 3 : fontsize >= 16 ? 2 : 1;
                shrinkQueue.push({ el: e, fontsize, mult, pd, wasNowrap, inFlexGrid });
            }

            for (let i = 0; i < wrapWrites.length; i++) {
                setOverflowStyle(wrapWrites[i][0], wrapWrites[i][1]);
            }

            const maxRounds = isAggressive ? 3 : 2;
            const minFontSize = isAggressive ? 10 : 11;

            if (shrinkQueue.length > 0) {
                const needShrink = [];
                for (let i = 0; i < shrinkQueue.length; i++) {
                    if (isOverflowing(shrinkQueue[i].el)) needShrink.push(shrinkQueue[i]);
                }
                shrinkQueue = needShrink;
            }

            for (let i = 0; i < shrinkQueue.length; i++) {
                const item = shrinkQueue[i];
                item.fontsize = Math.max(minFontSize, item.fontsize - item.mult);
                const patch = { fontSize: item.fontsize + 'px' };
                if (isAggressive && item.pd > 0) {
                    const m2 = item.pd > 30 ? 20 : item.pd > 20 ? 16 : item.pd > 10 ? 7 : item.pd > 5 ? 3 : 1;
                    const np = Math.max(0, item.pd - m2) + 'px';
                    patch.paddingLeft = np;
                    patch.paddingRight = np;
                }
                setOverflowStyle(item.el, patch);
            }

            for (let round = 1; round < maxRounds && shrinkQueue.length > 0; round++) {
                const stillOverflowing = [];
                for (let i = 0; i < shrinkQueue.length; i++) {
                    const item = shrinkQueue[i];
                    if (item.fontsize > minFontSize && isOverflowing(item.el)) {
                        stillOverflowing.push(item);
                    }
                }
                for (let i = 0; i < stillOverflowing.length; i++) {
                    const item = stillOverflowing[i];
                    item.fontsize = Math.max(minFontSize, item.fontsize - item.mult);
                    setOverflowStyle(item.el, { fontSize: item.fontsize + 'px' });
                }
                shrinkQueue = stillOverflowing;
            }

            if (shrinkQueue.length > 0) {
                const ellipsisTargets = [];
                for (let i = 0; i < shrinkQueue.length; i++) {
                    const item = shrinkQueue[i];
                    if (item.wasNowrap && isOverflowing(item.el)) {
                        ellipsisTargets.push(item);
                    }
                }
                for (let i = 0; i < ellipsisTargets.length; i++) {
                    const patch = { textOverflow: 'ellipsis', overflow: 'hidden', maxWidth: '100%' };
                    if (ellipsisTargets[i].inFlexGrid) patch.minWidth = '0';
                    setOverflowStyle(ellipsisTargets[i].el, patch);
                }
            }
        }
    }

    global.STVOverflowFix = {
        STV_CALC_ATTR,
        overflowStyles,
        calculatedElements,
        markCalculated,
        invalidateCalculatedForNodes,
        setOverflowStyle,
        restoreOverflowStyles,
        pruneDisconnected,
        hasNextJsSignals,
        resolveOverflowMode,
        shouldDisableAggressiveOverflowFix,
        checkOverflow: isOverflowing,
        isFragileUiElement,
        removeOverflow
    };
})(globalThis);
