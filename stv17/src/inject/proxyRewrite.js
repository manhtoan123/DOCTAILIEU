// ================================================================
// proxyRewrite.js – STV proxy URL rewriting (only on configured proxy)
// ================================================================

(function (global) {
    function create(getServer) {
        let hostname = '';
        let path = '';
        let protocol = '';
        let file = '';
        let step = 0;

        function getStvBase() {
            const srv = getServer() || 'trans.sangtacviet.com';
            return (srv.startsWith('http') ? srv : '//' + srv) + '/';
        }

        function lnk(a) {
            return step === 0 ? `${getStvBase()}?url=${encodeURIComponent(a)}` : a;
        }

        function makeUrl(url) {
            if (!url || typeof url !== 'string') return '';
            url = url.trim();
            if (/^(data:|blob:|javascript:)/.test(url)) return url;
            if (url.includes('?url=') || url.includes('?stv_url=')) return url;
            if (/^https?:\/\//.test(url)) return lnk(url);
            if (url.startsWith('//')) return lnk(protocol.split(':')[0] + ':' + url);
            if (url.startsWith('/')) return lnk(protocol + hostname + url);
            if (url.startsWith('#') || url.startsWith('mailto:')) return url;
            return lnk(protocol + hostname + (path.endsWith('/') ? path : path + '/') + url);
        }

        function pureUrl(url) {
            step = 0;
            return makeUrl(url);
        }

        function readVar() {
            const p = new URLSearchParams(location.search);
            const raw = p.get('url') || p.get('stv_url');
            if (!raw) return false;
            let proxyOrigin;
            try { proxyOrigin = new URL(getStvBase(), location.href).origin; } catch { return false; }
            if (location.origin !== proxyOrigin || !['/', '/tsm.php'].includes(location.pathname)) return false;
            if (!/^https?:\/\//.test(raw)) return false;
            const parts = raw.split('/');
            protocol = parts[0] + '//';
            hostname = parts[2];
            parts.splice(0, 3);
            file = parts.pop();
            if (file && !file.includes('.')) { parts.push(file); file = ''; }
            path = '/' + parts.join('/');
            if (path === '/') path = '';
            return true;
        }

        function attachAnchor(node) {
            if (!hostname) return;
            step = 0;
            (node ? node.querySelectorAll('a[href]') : document.querySelectorAll('a[href]')).forEach(e => {
                const h = e.getAttribute('href');
                if (h && !h.startsWith('javascript:')) e.setAttribute('href', makeUrl(h));
            });
        }

        function attachImage() {
            if (!hostname) return;
            step = 1;
            document.querySelectorAll('img[src]').forEach(e => e.setAttribute('src', makeUrl(e.getAttribute('src'))));
        }

        function attachForm() {
            if (!hostname) return;
            step = 0;
            document.querySelectorAll('form[action]').forEach(e => {
                const orig = e.getAttribute('action');
                e.setAttribute('data-stv-baseorigin', orig);
                e.setAttribute('action', makeUrl(orig));
                if (e.method?.toLowerCase() === 'get') {
                    e.addEventListener('submit', ev => {
                        ev.preventDefault();
                        const params = new URLSearchParams(new FormData(e)).toString();
                        const target = orig + (orig.includes('?') ? '&' : '?') + params;
                        step = 0;
                        const final = makeUrl(target);
                        e.target === '_blank' ? window.open(final) : (location.href = final);
                    });
                }
            });
        }

        function attachCss() {
            if (!hostname) return;
            step = 1;
            document.querySelectorAll('link[rel="stylesheet"][href]').forEach(e => e.setAttribute('href', makeUrl(e.getAttribute('href'))));
        }

        function attachIframe() {
            if (!hostname) return;
            step = 0;
            document.querySelectorAll('iframe[src]').forEach(e => {
                if (e.id === 'navigatebar') return;
                e.setAttribute('src', makeUrl(e.getAttribute('src')));
            });
        }

        function attachSelect() {
            if (!hostname) return;
            document.querySelectorAll('select[onchange]').forEach(e => {
                const oc = e.getAttribute('onchange');
                if (oc?.match(/location(?:\.href)?\s*=\s*['"]?([^ ;'"]+)['"]?/)) {
                    e.setAttribute('onchange', oc.replace(/location(?:\.href)?\s*=\s*['"]?([^ ;'"]+)['"]?/, (_, u) => `location.href=pureUrl(${u.startsWith('http') || u.startsWith('/') ? `'${u}'` : u})`));
                }
            });
        }

        function attachOnclick() {
            if (!hostname) return;
            document.querySelectorAll('[onclick]').forEach(e => {
                const oc = e.getAttribute('onclick');
                if (oc?.match(/location(?:\.href)?\s*=\s*['"]?([^ ;'"]+)['"]?/)) {
                    e.setAttribute('onclick', oc.replace(/location(?:\.href)?\s*=\s*['"]?([^ ;'"]+)['"]?/g, (_, u) => `location.href=pureUrl(${u.startsWith('http') || u.startsWith('/') ? `'${u}'` : u})`));
                }
            });
        }

        function detectContent() {
            const dlist = document.querySelectorAll('div[class],div[id]');
            const ranking = {};
            const dupli = {};
            const arr = [];
            for (const el of dlist) {
                const cls = el.getAttribute('class');
                const id = el.getAttribute('id');
                const key = 'div' + (cls ? '.' + cls.trim().replace(/\s+/g, '.') : '') + (id ? '#' + id : '');
                if (key === 'div' || dupli[key]) continue;
                if (ranking[key]) { delete ranking[key]; dupli[key] = true; continue; }
                const tlen = (el.textContent || '').length;
                if (tlen > 3000 && el.getElementsByTagName('p').length > 5) {
                    ranking[key] = true;
                    arr.push({ element: el, score: tlen });
                }
            }
            if (!arr.length) {
                const fb = document.getElementById('bigmaincontent');
                if (fb) { fb.id = 'maincontent'; return true; }
                return false;
            }
            arr.sort((a, b) => b.score - a.score);
            arr[0].element.id = 'maincontent';
            return true;
        }

        function attachAll() {
            if (!readVar()) return;
            attachAnchor();
            attachImage();
            attachForm();
            attachCss();
            attachIframe();
            attachOnclick();
            attachSelect();
            detectContent();
        }

        return { attachAll, pureUrl, readVar };
    }

    global.STVProxyRewrite = { create };
})(globalThis);
