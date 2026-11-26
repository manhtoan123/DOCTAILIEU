(function (global) {
    const { el } = global.STVStorage;

    let toastTimer = null;

    function escapeHtml(value) {
        return String(value || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function showToast(message, type) {
        const toast = el('toast');
        if (!toast) return;

        toast.className = `toast show ${type || 'info'}`;
        toast.textContent = message;

        if (toastTimer) {
            clearTimeout(toastTimer);
        }
        toastTimer = setTimeout(() => {
            toast.className = 'toast';
            toast.textContent = '';
        }, 2200);
    }

    function renderEditableContent(container, text, prefix, onWordClick) {
        container.innerHTML = '';
        const words = String(text || '').split(/(\s+)/);

        words.forEach(word => {
            if (word.match(/^\s+$/)) {
                container.appendChild(document.createTextNode(word));
                return;
            }
            if (!word.trim()) return;

            const span = document.createElement('span');
            span.className = 'word-input';
            span.textContent = word;
            span.contentEditable = 'true';

            if (prefix === '$') {
                span.addEventListener('click', function (e) {
                    e.stopPropagation();
                    onWordClick?.(span, word);
                });
            } else {
                span.style.cursor = 'text';
                span.contentEditable = true;
            }

            container.appendChild(span);
        });
    }

    function displaySuggestions(listEl, boxEl, suggestions, onApply) {
        listEl.innerHTML = '';

        if (!Array.isArray(suggestions) || suggestions.length === 0) {
            listEl.innerHTML = '<p>Không có gợi ý</p>';
            boxEl.classList.add('show');
            return;
        }

        suggestions.forEach((item) => {
            const div = document.createElement('div');
            div.className = 'suggestion-item';

            let tagClass = 'suggestion-tag';
            if (item.tag === 'tf') tagClass += ' tf';
            else if (item.tag === 'name') tagClass += ' name';
            else if (item.tag === 'vp') tagClass += ' vp';
            else if (item.tag === 'db') tagClass += ' db';

            div.innerHTML = `
                <strong>${escapeHtml(item.text)}</strong>
                <span class="${tagClass}">${escapeHtml(item.tag)}</span>
            `;
            div.addEventListener('click', () => onApply?.(item.text));
            listEl.appendChild(div);
        });

        boxEl.classList.add('show');
    }

    function getEditedContent(container) {
        return container.textContent || '';
    }

    function renderBatchResults(batchList, batchResults) {
        batchList.innerHTML = '';

        if (!Array.isArray(batchResults) || batchResults.length === 0) {
            batchList.innerHTML = '<p style="color: #999;">Không có kết quả</p>';
            return;
        }

        const fragment = document.createDocumentFragment();

        batchResults.forEach((item, index) => {
            const row = document.createElement('div');
            row.className = 'batch-item';
            row.dataset.index = String(index);

            const prefixLabel = item.prefix === '@' ? '@' : '$';
            const prefixColor = item.prefix === '@' ? '#9b59b6' : '#2ecc71';

            row.innerHTML = `
                <div class="batch-body">
                    <span style="color: ${prefixColor}; font-weight: bold;">${prefixLabel}</span>
                    <strong>${escapeHtml(item.source)}</strong> = <span class="batch-suggested" style="color: #3498db;">${escapeHtml(item.suggested)}</span>
                    <br>
                    <small style="color: #999;">Target: ${escapeHtml(item.target)}</small>
                </div>
                <div class="batch-actions">
                    <button data-action="edit" style="padding: 5px 10px; font-size: 12px;">Sửa</button>
                </div>
            `;

            fragment.appendChild(row);
        });

        batchList.appendChild(fragment);
    }

    function setBatchItemEditing(batchList, index, initialValue) {
        const row = batchList.querySelector(`.batch-item[data-index="${index}"]`);
        if (!row) return;
        row.classList.add('editing');

        const body = row.querySelector('.batch-body');
        const actions = row.querySelector('.batch-actions');
        if (!body || !actions) return;

        body.innerHTML = `
            <label style="display:block;font-weight:bold;color:#555;margin-bottom:4px;">Giá trị mới</label>
            <input class="batch-inline-input" type="text" value="${escapeHtml(initialValue)}" />
        `;
        actions.innerHTML = `
            <button data-action="save" style="padding: 5px 10px; font-size: 12px;">Lưu</button>
            <button data-action="cancel" class="secondary" style="padding: 5px 10px; font-size: 12px;">Huỷ</button>
        `;

        const input = row.querySelector('.batch-inline-input');
        input?.focus();
        input?.select();
    }

    function readInlineBatchValue(batchList, index) {
        const row = batchList.querySelector(`.batch-item[data-index="${index}"]`);
        if (!row) return '';
        const input = row.querySelector('.batch-inline-input');
        return (input?.value || '').trim();
    }

    function setApplyLoading(isLoading) {
        const btn = el('applyBtn');
        if (!btn) return;
        if (!btn.dataset.originalText) {
            btn.dataset.originalText = btn.textContent || '✓ Lưu & Áp dụng';
        }

        if (isLoading) {
            btn.disabled = true;
            btn.innerHTML = '<span class="btn-spinner"></span> Đang lưu...';
            return;
        }

        btn.disabled = false;
        btn.textContent = btn.dataset.originalText;
    }

    function updateCountdown(seconds) {
        const box = el('countdownBox');
        const num = el('countdownNum');
        if (!box || !num) return;

        if (seconds > 0) {
            num.textContent = String(seconds);
            box.style.display = 'inline-block';
            return;
        }

        box.style.display = 'none';
    }

    function debounce(fn, waitMs) {
        let timer = null;
        return function (...args) {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => fn.apply(this, args), waitMs);
        };
    }

    global.STVNameEditorUI = {
        showToast,
        renderEditableContent,
        displaySuggestions,
        getEditedContent,
        renderBatchResults,
        setBatchItemEditing,
        readInlineBatchValue,
        setApplyLoading,
        updateCountdown,
        debounce
    };
})(window);
