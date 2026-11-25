export const CONVERTED_TITLE_CACHE_KEY='converted-title-cache-v1';
const MAX_CACHED_TITLES=2000;
const MAX_SERVER_CONCURRENCY=4;

export interface CachedConvertedTitle {
  value:string;
  signature:string;
}

let memoryCache:Map<string,CachedConvertedTitle>|null=null;
let flushTimer:ReturnType<typeof setTimeout>|undefined;
const inflight=new Map<string,Promise<string>>();
let activeServerJobs=0;
const serverQueue:Array<()=>void>=[];

function cacheKey(bookId:string,text:string){
  return `${bookId}\0${text}`;
}

function ensureLoaded():Map<string,CachedConvertedTitle>{
  if(memoryCache)return memoryCache;
  memoryCache=new Map();
  try{
    const raw=localStorage.getItem(CONVERTED_TITLE_CACHE_KEY);
    if(!raw)return memoryCache;
    const parsed=JSON.parse(raw) as unknown;
    if(Array.isArray(parsed)){
      for(const item of parsed){
        if(Array.isArray(item)&&typeof item[0]==='string'&&typeof item[1]==='string'&&typeof item[2]==='string'){
          memoryCache.set(item[0],{value:item[1],signature:item[2]});
        }
      }
    }
  }catch{/* Ignore malformed or unavailable storage. */}
  return memoryCache;
}

export function flushConvertedTitleCache(){
  if(flushTimer!==undefined){clearTimeout(flushTimer);flushTimer=undefined;}
  if(!memoryCache)return;
  try{
    const entries:[string,string,string][]=[];
    for(const [key,entry] of memoryCache.entries())entries.push([key,entry.value,entry.signature]);
    localStorage.setItem(CONVERTED_TITLE_CACHE_KEY,JSON.stringify(entries));
  }catch{/* Ignore quota or privacy mode errors. */}
}

function scheduleFlush(){
  if(flushTimer!==undefined)return;
  flushTimer=setTimeout(flushConvertedTitleCache,150);
}

export function readCachedConvertedTitle(bookId:string,text:string):CachedConvertedTitle|undefined{
  const cache=ensureLoaded();
  return cache.get(cacheKey(bookId,text));
}

export function writeCachedConvertedTitle(bookId:string,text:string,value:string,signature:string){
  const trimmed=value.trim();
  if(!trimmed||trimmed===text.trim())return;
  const cache=ensureLoaded();
  const key=cacheKey(bookId,text);
  const existing=cache.get(key);
  if(existing&&existing.value===trimmed&&existing.signature===signature)return;
  cache.delete(key);
  cache.set(key,{value:trimmed,signature});
  while(cache.size>MAX_CACHED_TITLES){
    const oldest=cache.keys().next().value;
    if(oldest===undefined)break;
    cache.delete(oldest);
  }
  scheduleFlush();
}

export function runDeduplicatedTitleConvert(
  dedupeKey:string,
  task:()=>Promise<string>,
  throttled=false,
):Promise<string>{
  const existing=inflight.get(dedupeKey);
  if(existing)return existing;
  const run=async()=>{
    if(!throttled)return task();
    if(activeServerJobs>=MAX_SERVER_CONCURRENCY){
      await new Promise<void>(resolve=>serverQueue.push(resolve));
    }
    activeServerJobs++;
    try{
      return await task();
    }finally{
      activeServerJobs--;
      serverQueue.shift()?.();
    }
  };
  const promise=run().finally(()=>{inflight.delete(dedupeKey);});
  inflight.set(dedupeKey,promise);
  return promise;
}

export function resetConvertedTitleCacheForTests(){
  if(flushTimer!==undefined){clearTimeout(flushTimer);flushTimer=undefined;}
  memoryCache=null;
  inflight.clear();
  activeServerJobs=0;
  serverQueue.length=0;
}
