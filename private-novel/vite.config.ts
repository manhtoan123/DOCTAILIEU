import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import {readFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname,join} from 'node:path';
import {createRequire} from 'node:module';
import {androidDictionaries} from './scripts/android-dictionaries';
// Keep CJK maps, fallback fonts and image decoders local, with the same PDF.js version.
function pdfAssets(){
 const root=dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
 const assets=new Map<string,string>();
 for(const folder of ['cmaps','standard_fonts','wasm'])for(const file of readdirSync(join(root,folder)))if((/\.(bcmap|pfb|ttf|wasm)$/.test(file)||['jbig2_nowasm_fallback.js','openjpeg_nowasm_fallback.js'].includes(file)))assets.set(`pdfjs/${folder}/${file}`,join(root,folder,file));
 return {name:'local-pdf-assets',generateBundle(this:{emitFile:(file:{type:'asset';fileName:string;source:Uint8Array})=>unknown}){for(const [fileName,path] of assets)this.emitFile({type:'asset',fileName,source:readFileSync(path)});},configureServer(server:import('vite').ViteDevServer){server.middlewares.use((req,res,next)=>{const path=assets.get((req.url??'').split('?')[0].replace(/^\//,''));if(!path)return next();res.setHeader('Content-Type',path.endsWith('.wasm')?'application/wasm':path.endsWith('.js')?'text/javascript':'application/octet-stream');res.end(readFileSync(path));});}};
}
function pwaAppShell(): Plugin {
  const OPTIONAL_ASSET_RE = /^assets\/(?:pdf-convert|docx-convert|pdf\.worker\.min|document-chapters)-/;
  return {
    name: 'pwa-app-shell',
    apply: 'build',
    generateBundle(_options, bundle) {
      const shellUrls = new Set<string>(['/', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/epub-bridge-v2.js', '/paper-grain.png']);
      const hash = createHash('sha256');
      for (const [fileName, item] of Object.entries(bundle).sort(([a], [b]) => a.localeCompare(b))) {
        if (fileName.startsWith('pdfjs/') || fileName === 'sw.js') continue;
        if (fileName === 'index.html' || (fileName.startsWith('assets/') && !OPTIONAL_ASSET_RE.test(fileName))) {
          if (fileName !== 'index.html') shellUrls.add('/' + fileName);
          hash.update(fileName);
          hash.update(item.type === 'chunk' ? item.code : item.source);
        }
      }
      const urls = [...shellUrls].sort();
      const cacheName = `thu-phong-shell-${hash.digest('hex').slice(0, 12)}`;
      const sw = `const CACHE_NAME = ${JSON.stringify(cacheName)};
const CACHE_PREFIX = 'thu-phong-shell-';
const SHELL_URLS = ${JSON.stringify(urls)};
const SHELL_SET = new Set(SHELL_URLS);

function isCacheableStatic(response, expectedPath) {
  if (!response || !response.ok || response.redirected || response.type !== 'basic') return false;
  try {
    return new URL(response.url).pathname === expectedPath;
  } catch {
    return false;
  }
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const concurrency = 6;
    let index = 0;
    const workers = Array.from({ length: Math.min(concurrency, SHELL_URLS.length) }, async () => {
      while (index < SHELL_URLS.length) {
        const path = SHELL_URLS[index++];
        const response = await fetch(path, { cache: 'reload', redirect: 'error' });
        if (!isCacheableStatic(response, path)) throw new Error('Invalid shell response for ' + path);
        await cache.put(path, response);
      }
    });
    await Promise.all(workers);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const target = all.find(c => 'focus' in c);
    if (target) return target.focus();
    if (self.clients.openWindow) return self.clients.openWindow('/');
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/sw.js' || url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/') || url.pathname === '/login') return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (url.pathname === '/' && isCacheableStatic(response, '/') && (response.headers.get('content-type') || '').includes('text/html')) {
          const copy = response.clone();
          event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.put('/', copy)));
        }
        return response;
      } catch {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match('/');
        return cached || Response.error();
      }
    })());
    return;
  }

  if (SHELL_SET.has(url.pathname) || url.pathname.startsWith('/assets/')) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(url.pathname);
      if (cached) return cached;
      const response = await fetch(request);
      if (isCacheableStatic(response, url.pathname)) {
        const copy = response.clone();
        event.waitUntil(cache.put(url.pathname, copy));
      }
      return response;
    })());
  }
});
`;
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: sw });
    }
  };
}
function readAndroidVersionInfo(){
  const props:Record<string,string>={};
  try{
    for(const line of readFileSync('android/app/version.properties','utf8').split(/\r?\n/)){
      const trimmed=line.trim();
      if(!trimmed||trimmed.startsWith('#'))continue;
      const eq=trimmed.indexOf('=');
      if(eq>0)props[trimmed.slice(0,eq).trim()]=trimmed.slice(eq+1).trim();
    }
  }catch{/* fallback when android/app/version.properties is absent */}
  const versionName=process.env.THU_PHONG_VERSION_NAME||props.versionName||'0.2.0';
  const versionCode=Number(props.versionCode||'2')||2;
  const bundleId=process.env.THU_PHONG_BUNDLE_ID||props.bundleId||`${versionName}-r${versionCode}`;
  return {versionCode,versionName,bundleId};
}
function androidBuildMeta(info:{versionCode:number;versionName:string;bundleId:string}):Plugin{
  return {
    name:'android-build-meta',
    apply:'build',
    generateBundle(){
      this.emitFile({type:'asset',fileName:'app-build.json',source:JSON.stringify({bundleId:info.bundleId,versionName:info.versionName,nativeVersionCode:info.versionCode})});
    },
  };
}
export default defineConfig(({mode,command})=>{
  const isAndroid=mode==='android';
  const isOtaBuild=isAndroid&&process.env.THU_PHONG_OTA_BUILD==='1';
  const androidVersion=isAndroid?readAndroidVersionInfo():undefined;
  const appVersion=process.env.VITE_APP_VERSION?.trim()||(command==='build'?(isAndroid?`android-${androidVersion!.bundleId}`:`web-${new Date().toISOString().slice(0,10).replace(/-/g,'')}`):undefined);
  const define:Record<string,string>={};
  if(isAndroid){
    define['import.meta.env.VITE_TTS_GATEWAY']=JSON.stringify('capcut-v2');
    define['import.meta.env.VITE_CONVERT_SERVER_ORIGIN']=JSON.stringify('');
    define['import.meta.env.VITE_APP_BUNDLE_ID']=JSON.stringify(androidVersion!.bundleId);
    define['import.meta.env.VITE_APP_VERSION_NAME']=JSON.stringify(androidVersion!.versionName);
  }
  if(appVersion){
    define['import.meta.env.VITE_APP_VERSION']=JSON.stringify(appVersion);
  }
  return {
    plugins:isAndroid
      ?[react(),...(isOtaBuild?[]:[pdfAssets(),androidDictionaries()]),androidBuildMeta(androidVersion!)]
      :[react(),pdfAssets(),pwaAppShell()],
    define:Object.keys(define).length?define:undefined,
    server:{port:5173,strictPort:true},
    build:{sourcemap:false},
  };
});
