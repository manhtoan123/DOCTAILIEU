// Bilingual annotations never replace or wrap the page's text nodes.
(function (global) {
    function create({ saveName, getNames, retranslate }) {
        const records = new Map();
        const parentIndex = new Map();
        let mode = 'hover', panel, root, active, pinned = false, saving = false;
        let hoverTimer, hideTimer;
        const modes = new Set(['off', 'hover', 'inline', 'both']);
        const $ = id => root.getElementById(id);
        const hasInline = () => mode === 'inline' || mode === 'both';
        const hasHover = () => mode === 'hover' || mode === 'both';
        const valid = record => record.node.isConnected && record.node.textContent === record.translated;
        function indexRecord(entry) {
            const owner = entry.node.nodeType === Node.ELEMENT_NODE ? entry.node : entry.node.parentElement;
            if (!owner) return;
            entry.owner = owner;
            let bucket = parentIndex.get(owner);
            if (!bucket) parentIndex.set(owner, bucket = new Set());
            bucket.add(entry);
        }
        function unindexRecord(entry) {
            if (!entry?.owner) return;
            const bucket = parentIndex.get(entry.owner);
            if (bucket) {
                bucket.delete(entry);
                if (bucket.size === 0) parentIndex.delete(entry.owner);
            }
            entry.owner = null;
        }
        function close() {
            clearTimeout(hoverTimer); clearTimeout(hideTimer);
            if (saving) return;
            if (panel) panel.hidden = true;
            active = null; pinned = false;
        }
        function ensurePanel() {
            if (panel) return;
            panel = document.createElement('div');
            panel.id = 'stv-bilingual-panel';
            panel.dataset.stvUi = 'true';
            panel.style.cssText = 'all:initial;position:fixed;z-index:2147483647;display:block;';
            root = panel.attachShadow({ mode: 'open' });
            root.innerHTML = `<style>
                :host([hidden]) { display:none !important }
                * { box-sizing:border-box } .card { width:min(460px,calc(100vw - 20px));max-height:calc(100vh - 20px);overflow:auto;padding:16px;background:#fff;color:#172033;border:1px solid #cbd5e1;border-radius:12px;box-shadow:0 12px 40px #0003;font:14px/1.6 Arial,sans-serif }
                header { display:flex;justify-content:space-between;align-items:center;gap:12px } h2 { font-size:16px;margin:0 } h3 { margin:12px 0 4px;font-size:12px;color:#475569 } p { margin:0;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text } #original { font-size:16px } .hint { color:#475569;font-size:12px;margin:8px 0 }
                button,input,select { font:inherit } button { cursor:pointer;border:1px solid #cbd5e1;border-radius:6px;background:#f1f5f9;color:#172033;padding:6px 10px } button:disabled { opacity:.6;cursor:wait } :focus-visible { outline:3px solid #2563eb;outline-offset:2px } #save { background:#1d4ed8;color:white;border-color:#1d4ed8 } label { display:block;margin:8px 0 4px } input,select { width:100%;padding:7px;border:1px solid #94a3b8;border-radius:6px;background:white;color:#172033 } .actions { display:flex;gap:8px;margin-top:12px;flex-wrap:wrap } #status { margin-top:8px;color:#166534 } #status.error { color:#b91c1c } [hidden] { display:none!important }
            </style><section class="card" role="dialog" aria-label="Nguyên văn và sửa tên">
                <header><h2>Đối chiếu song ngữ</h2><button id="close" aria-label="Đóng">✕</button></header>
                <h3>NGUYÊN VĂN</h3><p id="original" lang="zh"></p>
                <h3>BẢN DỊCH</h3><p id="translated" lang="vi"></p>
                <p class="hint">Bôi đen tên trong nguyên văn để điền tên Hán. Bôi đen trong bản dịch để điền tên Việt.</p>
                <div class="actions"><button id="edit">Sửa tên trong đoạn</button></div>
                <form id="editor" hidden>
                    <label for="existing">Tên đã lưu trong đoạn</label><select id="existing"><option value="">Thêm tên mới</option></select>
                    <label for="source">Tên Hán</label><input id="source" required maxlength="200" autocomplete="off">
                    <label for="target">Tên Việt</label><input id="target" required maxlength="200" autocomplete="off">
                    <p class="hint">Áp dụng cho danh sách tên chung trên các trang. Chọn một tên đã lưu để cập nhật cách dịch.</p>
                    <div class="actions"><button id="save" type="submit">Lưu tên và dịch lại</button><button id="cancel" type="button">Hủy sửa</button></div>
                </form><p id="status" role="status" aria-live="polite"></p>
            </section>`;
            document.documentElement.appendChild(panel);
            if (global.ResizeObserver) new ResizeObserver(fitPanel).observe(root.querySelector('.card'));
            $('close').onclick = close;
            $('edit').onclick = () => openEditor();
            $('cancel').onclick = () => { $('editor').hidden = true; pinned = false; };
            panel.addEventListener('pointerenter', () => clearTimeout(hideTimer));
            panel.addEventListener('pointerleave', () => { if (!pinned) hideTimer = setTimeout(close, 700); });
            root.addEventListener('pointerdown', () => { pinned = true; });
            root.addEventListener('mouseup', pickSelection);
            root.addEventListener('keyup', pickSelection);
            $('existing').onchange = () => {
                const entry = getNames()[Number($('existing').value)];
                if ($('existing').value !== '' && entry) {
                    $('source').value = entry.source; $('target').value = entry.value;
                } else { $('source').value = ''; $('target').value = ''; }
            };
            $('editor').onsubmit = async event => {
                event.preventDefault();
                if (saving || !active) return;
                const source = $('source').value.trim(), target = $('target').value.trim();
                if (!source || !target || /[\r\n=]/.test(source) || /[\r\n]/.test(target) || !active.original.includes(source)) {
                    status('Nhập tên Hán có trong nguyên văn và tên Việt trên một dòng.', true); return;
                }
                saving = true; $('save').disabled = true; $('cancel').disabled = true;
                status('Đang lưu tên…');
                const selected = $('existing').value;
                const entry = selected === '' ? null : getNames()[Number(selected)];
                try {
                    await saveName(source, target, entry?.source === source ? (entry.prefix || '$') : '$');
                    status('Đã lưu tên. Đang dịch lại trang…');
                    await retranslate();
                    status('Đã lưu tên và yêu cầu dịch lại. Nếu mạng lỗi, hãy thử dịch lại trang.');
                    fillExisting();
                } catch (error) {
                    status('Không thể lưu hoặc dịch lại: ' + error.message, true);
                } finally { saving = false; $('save').disabled = false; $('cancel').disabled = false; }
            };
        }
        function status(text, error = false) { $('status').textContent = text; $('status').className = error ? 'error' : ''; }
        function fillExisting() {
            $('existing').replaceChildren(new Option('Thêm tên mới', ''));
            getNames().forEach((entry, index) => {
                if (active?.original.includes(entry.source)) $('existing').appendChild(new Option(`${entry.source} = ${entry.value}`, String(index)));
            });
        }
        function openEditor() {
            pinned = true; $('editor').hidden = false; fillExisting(); $('source').focus();
            requestAnimationFrame(fitPanel);
        }
        function fitPanel() {
            if (!panel || panel.hidden) return;
            const box = panel.getBoundingClientRect();
            panel.style.left = `${Math.max(10, Math.min(box.left, window.innerWidth - box.width - 10))}px`;
            panel.style.top = `${Math.max(10, Math.min(box.top, window.innerHeight - box.height - 10))}px`;
        }
        window.addEventListener('resize', fitPanel);
        function pickSelection() {
            if (saving) return;
            const selection = root.getSelection?.() || window.getSelection();
            if (!selection || selection.isCollapsed) return;
            const text = selection.toString().trim();
            if (!text || text.length > 200 || /[\r\n]/.test(text)) return;
            const container = selection.getRangeAt(0).commonAncestorContainer;
            const original = $('original').contains(container), translated = $('translated').contains(container);
            if (!original && !translated) return;
            if ($('editor').hidden) { $('editor').hidden = false; fillExisting(); }
            pinned = true;
            $(original ? 'source' : 'target').value = text;
            requestAnimationFrame(fitPanel);
        }
        function show(record, x, y, edit = false) {
            if (!valid(record) || mode === 'off') return;
            ensurePanel(); clearTimeout(hideTimer);
            if (active !== record) {
                $('editor').hidden = true; $('source').value = ''; $('target').value = ''; status('');
            }
            active = record;
            $('original').textContent = record.original; $('translated').textContent = record.translated;
            panel.hidden = false;
            const width = Math.min(460, window.innerWidth - 20);
            panel.style.left = `${Math.max(10, Math.min(x, window.innerWidth - width - 10))}px`;
            panel.style.top = `${Math.max(10, Math.min(y + 10, window.innerHeight - 240))}px`;
            if (edit) openEditor();
            requestAnimationFrame(fitPanel);
        }
        function annotate(record) {
            if (record.annotation || !valid(record)) return;
            const parent = record.node.parentElement;
            // Keep controls, links, SVG, editable content and live video overlays structurally intact.
            if (!parent || parent.namespaceURI !== 'http://www.w3.org/1999/xhtml' || parent.closest('a,button,select,textarea,input,[contenteditable],.bpx-player-container,.bili-dm,.b-danmaku,.bpx-player-dm-wrap,.bpx-player-subtitle-wrap,.dplayer-danmaku,.ytp-caption-window-container,.vjs-text-track-display')) return;
            const host = document.createElement('span');
            host.dataset.stvUi = 'true'; host.dataset.stvBilingual = 'true';
            host.style.cssText = 'display:inline;';
            const shadow = host.attachShadow({ mode: 'open' });
            const style = document.createElement('style');
            style.textContent = ':host{display:inline} .original{color:#334155;background:#eff6ff;border-left:2px solid #93c5fd;padding:2px 6px;margin:0 5px;font:14px/1.7 Arial,sans-serif;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}button{font:12px Arial,sans-serif;color:#1d4ed8;background:white;border:1px solid #93c5fd;border-radius:4px;padding:3px 6px;cursor:pointer}button:focus-visible{outline:3px solid #2563eb}';
            const original = document.createElement('span'); original.className = 'original'; original.lang = 'zh'; original.textContent = record.original;
            const edit = document.createElement('button'); edit.type = 'button'; edit.textContent = 'Sửa tên'; edit.setAttribute('aria-label', 'Sửa tên trong đoạn nguyên văn');
            edit.onclick = event => { event.preventDefault(); event.stopPropagation(); const box = host.getBoundingClientRect(); show(record, box.left, box.bottom, true); };
            shadow.append(style, original, edit); record.node.after(host); record.annotation = host;
        }
        function remove(node) {
            const existing = records.get(node);
            if (!existing) return;
            existing.annotation?.remove();
            unindexRecord(existing);
            records.delete(node);
            if (active === existing && !saving) close();
        }
        function prune() {
            for (const [node, entry] of records) {
                if (!valid(entry)) {
                    entry.annotation?.remove();
                    unindexRecord(entry);
                    records.delete(node);
                }
            }
        }
        function record(node, original, translated) {
            const previous = records.get(node);
            if (previous) {
                previous.annotation?.remove();
                unindexRecord(previous);
            }
            const entry = { node, original, translated, owner: null, annotation: null };
            records.set(node, entry);
            indexRecord(entry);
            if (hasInline()) annotate(entry);
            if (saving && active?.original === original) {
                active = entry; $('translated').textContent = translated;
            }
        }
        function clear() {
            for (const entry of records.values()) entry.annotation?.remove();
            records.clear();
            parentIndex.clear();
            close();
        }
        function setMode(value) {
            mode = modes.has(value) ? value : 'hover'; close(); prune();
            for (const entry of records.values()) {
                entry.annotation?.remove(); entry.annotation = null;
                if (hasInline()) annotate(entry);
            }
        }
        document.addEventListener('pointerover', event => {
            if (records.size === 0 || !hasHover() || pinned || panel?.contains(event.target)) return;
            clearTimeout(hoverTimer);
            if (event.target.closest?.('[data-stv-ui]')) return;
            let element = event.target, found;
            while (element && !found && element !== document.body) {
                const bucket = parentIndex.get(element);
                if (bucket) {
                    for (const entry of bucket) {
                        if (valid(entry)) { found = entry; break; }
                    }
                }
                if (!found && records.has(element)) found = records.get(element);
                element = element.parentElement;
            }
            if (found && valid(found)) {
                clearTimeout(hideTimer);
                hoverTimer = setTimeout(() => show(found, event.clientX, event.clientY), 300);
            } else if (!pinned) hideTimer = setTimeout(close, 700);
        });
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && panel && !panel.hidden) { close(); event.stopPropagation(); }
        }, true);
        document.addEventListener('pointerdown', event => {
            if (panel && !panel.hidden && !event.composedPath().includes(panel) && !pinned) close();
        });
        return { record, remove, clear, setMode, prune };
    }
    global.STVBilingual = { create };
})(globalThis);
