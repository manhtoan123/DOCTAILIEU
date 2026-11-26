// All dictionary mutations share this service-worker queue.
(function (global) {
    let queue = Promise.resolve();
    function storageCall(area, method, value) {
        return new Promise((resolve, reject) => chrome.storage[area][method](value, result => {
            if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
            else resolve(result || {});
        }));
    }
    async function read() {
        const local = await storageCall('local', 'get', ['namedata']);
        if (local.namedata != null) return String(local.namedata);
        return String((await storageCall('sync', 'get', ['namedata'])).namedata || '');
    }
    function extractSourceKey(line) {
        const trimmed = String(line || '').trim();
        const eq = trimmed.indexOf('=');
        if (eq < 1) return null;
        const key = trimmed.slice(0, eq).trim();
        const source = /^[\$@]/.test(key) ? key.slice(1).trim() : key;
        return source || null;
    }
    function dedupeLines(lines, preferLast = false) {
        const ordered = preferLast ? [...lines].reverse() : lines;
        const seen = new Set();
        const result = [];
        for (const raw of ordered) {
            const line = String(raw || '').trim();
            if (!line) continue;
            const source = extractSourceKey(line);
            if (source) {
                if (seen.has(source)) continue;
                seen.add(source);
            }
            result.push(line);
        }
        return preferLast ? result.reverse() : result;
    }
    function mutate(operation) {
        const task = queue.then(async () => {
            const current = await read();
            let next;
            if (operation.kind === 'replace') {
                if (typeof operation.expected !== 'string' || operation.expected !== current)
                    throw new Error('Danh sách tên đã thay đổi ở nơi khác. Sao chép bản đang sửa, tải lại danh sách rồi gộp trước khi lưu.');
                if (typeof operation.value !== 'string') throw new Error('Dữ liệu tên không hợp lệ.');
                next = dedupeLines(operation.value.split(/\r?\n/), true).join('\n');
            } else if (operation.kind === 'append' || operation.kind === 'prepend') {
                if (typeof operation.value !== 'string' || !operation.value.trim()) throw new Error('Danh sách tên đang trống.');
                const combined = operation.kind === 'append'
                    ? [...current.split(/\r?\n/), ...operation.value.split(/\r?\n/)]
                    : [...operation.value.split(/\r?\n/), ...current.split(/\r?\n/)];
                next = dedupeLines(combined, operation.kind === 'append').join('\n');
            } else if (operation.kind === 'upsertMany') {
                const entries = String(operation.value || '').split(/\r?\n/).filter(line => line.trim()).map(line => {
                    const eq = line.indexOf('=');
                    const key = line.slice(0, eq).trim();
                    const prefix = key.startsWith('@') ? '@' : '$';
                    const source = /^[\$@]/.test(key) ? key.slice(1).trim() : key;
                    const target = line.slice(eq + 1).trim();
                    if (eq < 1 || !source || !target) throw new Error('Tên phải có đủ hai phần trên một dòng.');
                    return { prefix, source, value: `${prefix}${source}=${target}` };
                });
                if (!entries.length) throw new Error('Danh sách tên đang trống.');
                const updates = new Map(entries.map(entry => [entry.source, entry.value]));
                next = dedupeLines([...updates.values(), ...current.split(/\r?\n/)], false).join('\n');
            } else if (operation.kind === 'upsert') {
                const source = String(operation.source || '').trim(), target = String(operation.target || '').trim();
                const prefix = operation.prefix === '@' ? '@' : '$';
                if (!source || !target || /[\r\n=]/.test(source) || /[\r\n]/.test(target)) throw new Error('Tên phải có đủ hai phần trên một dòng.');
                const entry = `${prefix}${source}=${target}`;
                let updated = false;
                const lines = current.split(/\r?\n/).filter(line => line.trim()).flatMap(line => {
                    if (extractSourceKey(line) === source) {
                        if (updated) return [];
                        updated = true; return [entry];
                    }
                    return [line];
                });
                if (!updated) lines.unshift(entry);
                next = dedupeLines(lines, false).join('\n');
            } else throw new Error('Thao tác tên không hợp lệ.');
            await storageCall('local', 'set', { namedata: next });
            return next;
        });
        queue = task.catch(() => {});
        return task;
    }
    function handleMessage(request, sendResponse) {
        if (request?.type !== 'stvMutateNames') return false;
        mutate(request.operation || {}).then(namedata => sendResponse({ ok: true, namedata }),
            error => sendResponse({ ok: false, error: error.message }));
        return true;
    }
    global.STVNameStore = { read, mutate, handleMessage };
})(self);
