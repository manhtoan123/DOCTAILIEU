import type {NamePack} from './name-packs';

export const STV17_BRIDGE_SOURCE='stv17-extension';
export const THU_PHONG_BRIDGE_SOURCE='thu-phong-web';

export interface Stv17ExtensionInfo {
  installed:boolean;
  version:string|null;
}

export interface Stv17IncomingImage {
  id:string;
  url?:string;
  dataUrl?:string;
  alt?:string;
  kind?:'embedded'|'illust'|'cover'|'web'|'pasted'|'uploaded';
}

export interface Stv17IncomingText {
  id?:string;
  text:string;
  title?:string;
  authorName?:string;
  seriesTitle?:string;
  sourceUrl?:string;
  images?:Stv17IncomingImage[];
  autoTranslate?:boolean;
}

export interface Stv17WebFetchResult {
  ok:boolean;
  text?:string;
  title?:string;
  authorName?:string;
  seriesTitle?:string;
  finalUrl?:string;
  site?:string;
  images?:Stv17IncomingImage[];
  status?:number;
  error?:string;
  message?:string;
}

export interface RemoteTocChapter {
  title:string;
  url:string;
  order?:number;
}

export interface Stv17WebSourceResult {
  ok:boolean;
  action:'toc'|'chapter';
  title?:string;
  chapters?:RemoteTocChapter[];
  text?:string;
  finalUrl?:string;
  status?:number;
  error?:string;
  message?:string;
}

let cachedExtensionInfo:Stv17ExtensionInfo={installed:false,version:null};
const infoListeners=new Set<(info:Stv17ExtensionInfo)=>void>();
let bridgeInitialized=false;

function updateExtensionInfo(next:Stv17ExtensionInfo){
  if(cachedExtensionInfo.installed===next.installed&&cachedExtensionInfo.version===next.version)return;
  cachedExtensionInfo=next;
  for(const listener of infoListeners)listener(cachedExtensionInfo);
}

function ensureBridgeListener(){
  if(bridgeInitialized||typeof window==='undefined')return;
  bridgeInitialized=true;
  window.addEventListener('message',event=>{
    if(event.source!==window||event.origin!==window.location.origin)return;
    const msg=event.data as Record<string,unknown>|null;
    if(!msg||msg.source!==STV17_BRIDGE_SOURCE)return;
    if(msg.type==='stv17-hello'||msg.type==='stv17-version'){
      updateExtensionInfo({
        installed:true,
        version:typeof msg.version==='string'&&msg.version.trim()?msg.version.trim():null,
      });
    }else if(msg.type==='stv17-sync-pull-needed'){
      window.dispatchEvent(new Event('stv17-sync-pull-needed'));
    }
  });
  try{
    window.postMessage({source:THU_PHONG_BRIDGE_SOURCE,type:'stv17-ping'},window.location.origin);
  }catch{
    // Ignore when location.origin is unavailable in synthetic tests.
  }
}

export function getStv17ExtensionInfo():Stv17ExtensionInfo{
  ensureBridgeListener();
  return cachedExtensionInfo;
}

export function subscribeStv17ExtensionInfo(listener:(info:Stv17ExtensionInfo)=>void):()=>void{
  ensureBridgeListener();
  infoListeners.add(listener);
  listener(cachedExtensionInfo);
  try{
    window.postMessage({source:THU_PHONG_BRIDGE_SOURCE,type:'stv17-ping'},window.location.origin);
  }catch{
    // Ignore
  }
  return ()=>{infoListeners.delete(listener);};
}

export function notifyStv17PackChanged(
  pack:Pick<NamePack,'id'|'title'|'content'|'updatedAt'>,
  mode:'replace'|'upsert'='replace',
  entries?:readonly {key:string;value:string}[],
  options:{dispatchSharedChange?:boolean}={},
){
  if(typeof window==='undefined')return;
  ensureBridgeListener();
  try{
    window.postMessage({
      source:THU_PHONG_BRIDGE_SOURCE,
      type:'stv17-pack-updated',
      mode,
      packId:pack.id,
      title:pack.title,
      namedata:pack.content,
      entries:entries?[...entries]:undefined,
      updatedAt:pack.updatedAt,
    },window.location.origin);
  }catch{
    // Ignore
  }
  if(options.dispatchSharedChange!==false){
    window.dispatchEvent(new Event('shared-state-changed'));
  }
}

export function notifyStv17ExcludesChanged(
  domains:readonly string[],
  updatedAt=Date.now(),
  options:{dispatchSharedChange?:boolean}={},
){
  if(typeof window==='undefined')return;
  ensureBridgeListener();
  try{
    window.postMessage({
      source:THU_PHONG_BRIDGE_SOURCE,
      type:'stv17-excludes-updated',
      domains:[...domains],
      excludes:domains.join('\n'),
      updatedAt,
    },window.location.origin);
  }catch{
    // Ignore
  }
  if(options.dispatchSharedChange!==false){
    window.dispatchEvent(new Event('shared-state-changed'));
  }
}

export function announceDichTamReady(){
  if(typeof window==='undefined')return;
  ensureBridgeListener();
  try{
    const handoff=new URLSearchParams(window.location.search).get('handoff')??undefined;
    window.postMessage({
      source:THU_PHONG_BRIDGE_SOURCE,
      type:'stv17-dich-tam-ready',
      handoff,
    },window.location.origin);
  }catch{
    // Ignore
  }
}

export function subscribeStv17Incoming(handlers:{
  onImportText?:(payload:Stv17IncomingText)=>void;
  onSyncPullNeeded?:()=>void;
}):()=>void{
  if(typeof window==='undefined')return ()=>{};
  ensureBridgeListener();
  const onMessage=(event:MessageEvent)=>{
    if(event.source!==window||event.origin!==window.location.origin)return;
    const msg=event.data as Record<string,unknown>|null;
    if(!msg||msg.source!==STV17_BRIDGE_SOURCE)return;
    if(msg.type==='stv17-import-text'&&(typeof msg.text==='string'||Array.isArray(msg.images))){
      handlers.onImportText?.({
        id:typeof msg.id==='string'?msg.id:undefined,
        text:typeof msg.text==='string'?msg.text:'',
        title:typeof msg.title==='string'?msg.title:undefined,
        authorName:typeof msg.authorName==='string'?msg.authorName:undefined,
        seriesTitle:typeof msg.seriesTitle==='string'?msg.seriesTitle:undefined,
        sourceUrl:typeof msg.sourceUrl==='string'?msg.sourceUrl:undefined,
        images:Array.isArray(msg.images)?msg.images as Stv17IncomingImage[]:undefined,
        autoTranslate:msg.autoTranslate!==false,
      });
    }
  };
  const onPull=()=>handlers.onSyncPullNeeded?.();
  window.addEventListener('message',onMessage);
  window.addEventListener('stv17-sync-pull-needed',onPull);
  return ()=>{
    window.removeEventListener('message',onMessage);
    window.removeEventListener('stv17-sync-pull-needed',onPull);
  };
}

function sendBridgeRequest<T>(
  requestType:string,
  responseType:string,
  payload:Record<string,unknown>,
  signal?:AbortSignal,
  timeoutMs=18000,
):Promise<T>{
  if(typeof window==='undefined')return Promise.reject(new Error('Không có cửa sổ trình duyệt.'));
  ensureBridgeListener();
  if(!cachedExtensionInfo.installed){
    return Promise.reject(new Error('Chưa kết nối tiện ích STV17.'));
  }
  if(signal?.aborted)return Promise.reject(new DOMException('Đã hủy yêu cầu.','AbortError'));
  return new Promise<T>((resolve,reject)=>{
    const requestId=crypto.randomUUID();
    let settled=false;
    const cleanup=()=>{
      window.removeEventListener('message',onMessage);
      signal?.removeEventListener('abort',onAbort);
      clearTimeout(timer);
    };
    const onAbort=()=>{
      if(settled)return;
      settled=true;
      cleanup();
      reject(new DOMException('Đã hủy yêu cầu.','AbortError'));
    };
    const onMessage=(event:MessageEvent)=>{
      if(event.source!==window||event.origin!==window.location.origin)return;
      const msg=event.data as Record<string,unknown>|null;
      if(!msg||msg.source!==STV17_BRIDGE_SOURCE||msg.type!==responseType||msg.requestId!==requestId)return;
      if(settled)return;
      settled=true;
      cleanup();
      resolve(msg.result as T);
    };
    const timer=setTimeout(()=>{
      if(settled)return;
      settled=true;
      cleanup();
      reject(new Error('Tiện ích STV17 không phản hồi kịp thời.'));
    },timeoutMs);
    signal?.addEventListener('abort',onAbort,{once:true});
    window.addEventListener('message',onMessage);
    window.postMessage({source:THU_PHONG_BRIDGE_SOURCE,type:requestType,requestId,...payload},window.location.origin);
  });
}

export function requestStv17WebFetch(url:string,signal?:AbortSignal):Promise<Stv17WebFetchResult>{
  return sendBridgeRequest<Stv17WebFetchResult>('stv17-web-fetch','stv17-web-fetch-result',{url},signal,20000);
}

export function requestStv17WebSource(
  payload:{action:'toc'|'chapter';url:string},
  signal?:AbortSignal,
):Promise<Stv17WebSourceResult>{
  return sendBridgeRequest<Stv17WebSourceResult>('stv17-web-source','stv17-web-source-result',payload,signal,25000);
}
