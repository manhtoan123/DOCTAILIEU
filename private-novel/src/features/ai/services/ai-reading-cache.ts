import {db} from '../../../core/db';
import {aiReadingKey,legacyAiReadingKey,type AiReadingSource,type ReadingAiSettings} from './ai-reading';
import {readingPartModels,validReadingResult} from './ai-fallback';
import type {AiTranslateClientResponse} from './ai-translate';
import type {AiPartRecord} from './ai-parts';
import {filterNamesForText} from './ai-translate';
import {completedAiCandidates,completedAiIdentity,mayReuseCompletedAi,validCompletedAi} from './ai-completed-reuse';
import {isAiModelId} from '../types/ai-models';
import {offlinePreloadStore} from './offline-preload-store';
import {
  aiTranslationStore,
  sanitizeAiResponse,
  subscribeAiPersistError,
  type AiPersistResult,
  type AiTranslationFormat,
} from './ai-translation-store';

export {subscribeAiPersistError,type AiPersistResult,type AiTranslationFormat};
export const AI_READING_CACHE_PREFIX='ai-reading-cache:v1:';
export const AI_PART_CACHE_PREFIX='ai-reading-cache:parts:v1:';
const CACHE_ROOT='ai-reading-cache:';
const MIGRATED_MARKER_KEY='ai-durable-migrated:v1';
export const AI_READING_CACHE_MAX_RECORDS=100;
export const AI_READING_CACHE_MAX_BYTES=32*1024*1024;
const MAX_RESPONSE_BYTES=1024*1024;
type Names={key:string;value:string}[];
interface CacheEntry {version:1;bookId:string;chapterId:string;digest:string;contentDigest?:string;accessedAt:number;response:AiTranslateClientResponse}
interface Row {key:string;value:unknown}
interface PartEntry {version:'parts-1';bookId:string;chapterId:string;digest:string;partId:string;accessedAt:number;response:AiTranslateClientResponse}
export const validAiPartId=(id:string)=>/^\d{1,4}(?:\/[01])*$/.test(id);
const encoder=new TextEncoder();
const rowSizeCache=new Map<string,{accessedAt:number;size:number}>();
const contentKeyIndex=new Map<string,string>();

function rememberContentKey(contentDigest:string|undefined,cacheKey:string){
  if(!contentDigest)return;
  if(contentKeyIndex.size>=256&&!contentKeyIndex.has(contentDigest))contentKeyIndex.delete(contentKeyIndex.keys().next().value!);
  contentKeyIndex.set(contentDigest,cacheKey);
}
function forgetContentKeys(removedKeys:Set<string>){
  if(!removedKeys.size||!contentKeyIndex.size)return;
  for(const [cd,ck] of contentKeyIndex)if(removedKeys.has(ck))contentKeyIndex.delete(cd);
}
function bytes(value:unknown):number{try{return encoder.encode(JSON.stringify(value)).byteLength;}catch{return Infinity;}}
function cachedRowBytes(row:Row,known?:CacheEntry|PartEntry):number{
  if(!known)return bytes(row);
  const hit=rowSizeCache.get(row.key);
  if(hit&&hit.accessedAt===known.accessedAt)return hit.size;
  const size=bytes(row);
  if(rowSizeCache.size>=256)rowSizeCache.clear();
  rowSizeCache.set(row.key,{accessedAt:known.accessedAt,size});
  return size;
}
function object(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value);}
const response=(value:unknown)=>sanitizeAiResponse(value,MAX_RESPONSE_BYTES);
function entry(row:Row):CacheEntry|undefined{
  const v=row.value;
  if(!object(v)||v.version!==1||typeof v.bookId!=='string'||typeof v.chapterId!=='string'||typeof v.digest!=='string'||!/^[a-f0-9]{64}$/.test(v.digest)||row.key!==AI_READING_CACHE_PREFIX+v.digest||typeof v.accessedAt!=='number'||!Number.isSafeInteger(v.accessedAt)||v.accessedAt<0)return;
  if(v.contentDigest!==undefined&&(typeof v.contentDigest!=='string'||!/^[a-f0-9]{64}$/.test(v.contentDigest)))return;
  const r=response(v.response);if(!r)return;
  return {version:1,bookId:v.bookId,chapterId:v.chapterId,digest:v.digest,...(v.contentDigest?{contentDigest:v.contentDigest}:{}),accessedAt:v.accessedAt,response:r};
}
function partEntry(row:Row):PartEntry|undefined{
 const v=row.value;if(!object(v)||v.version!=='parts-1'||typeof v.bookId!=='string'||typeof v.chapterId!=='string'||typeof v.digest!=='string'||!/^[a-f0-9]{64}$/.test(v.digest)||typeof v.partId!=='string'||!validAiPartId(v.partId)||row.key!==AI_PART_CACHE_PREFIX+v.digest+':'+v.partId||!Number.isSafeInteger(v.accessedAt)||Number(v.accessedAt)<0)return;
 const r=response(v.response);if(!r)return;return {version:'parts-1',bookId:v.bookId,chapterId:v.chapterId,digest:v.digest,partId:v.partId,accessedAt:Number(v.accessedAt),response:r};
}
const knownEntry=(row:Row)=>entry(row)??partEntry(row);
function inferAiFormat(settings:ReadingAiSettings,result?:AiTranslateClientResponse):AiTranslationFormat{
  if(settings.systemPrompt.includes('EPUB: Nguồn là JSON gồm các ID và chữ.'))return 'epub';
  if(result?.result.trimStart().startsWith('{')){
    try{
      const parsed=JSON.parse(result.result);
      if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed)&&Object.prototype.hasOwnProperty.call(parsed,'0'))return 'epub';
    }catch{/* TXT prose */}
  }
  return 'txt';
}
function isValidEpubJsonShape(text:string):boolean{
  const trimmed=text.trim();
  if(!trimmed.startsWith('{'))return false;
  try{
    const parsed=JSON.parse(trimmed);
    return !!parsed&&typeof parsed==='object'&&!Array.isArray(parsed);
  }catch{
    return false;
  }
}
function request<T>(value:IDBRequest<T>):Promise<T>{return new Promise((resolve,reject)=>{value.onsuccess=()=>resolve(value.result);value.onerror=()=>reject(value.error);});}
function cancelled(signal?:AbortSignal){if(signal?.aborted)throw new DOMException('Cancelled','AbortError');}
async function digest(key:string):Promise<string>{return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(key))),n=>n.toString(16).padStart(2,'0')).join('');}
/** Native completion/abort settles the promise only after commit/rollback, including late abort. */
async function transaction<T>(operation:(tx:IDBTransaction)=>Promise<T>,signal?:AbortSignal,mode:IDBTransactionMode='readwrite'):Promise<T>{
  cancelled(signal);await db.open();cancelled(signal);
  return new Promise<T>((resolve,reject)=>{
    const tx=db.backendDB().transaction(['settings','books','chapters'],mode);let result:T;let failure:unknown;
    const abort=()=>{try{tx.abort();}catch{/* Already completed; caller checks signal again. */}};
    const clean=()=>signal?.removeEventListener('abort',abort);
    tx.oncomplete=()=>{clean();if(signal?.aborted)reject(new DOMException('Cancelled','AbortError'));else resolve(result);};
    tx.onabort=()=>{clean();reject(failure??tx.error??new DOMException('Cancelled','AbortError'));};
    signal?.addEventListener('abort',abort,{once:true});
    if(signal?.aborted){abort();return;}
    void operation(tx).then(value=>{result=value;},error=>{failure=error;abort();});
  });
}
async function current(tx:IDBTransaction,source:AiReadingSource):Promise<boolean>{
  const book=await request(tx.objectStore('books').get(source.bookId));
  const chapter=await request(tx.objectStore('chapters').get(source.id));
  return book?.status==='ready'&&!book.hiddenChapterIds?.includes(source.id)&&chapter?.bookId===source.bookId&&chapter.revision===source.revision&&chapter.text===source.text;
}
function rows(tx:IDBTransaction,prefix=CACHE_ROOT):Promise<Row[]>{return request(tx.objectStore('settings').getAll(IDBKeyRange.bound(prefix,prefix+'\uffff')));}
async function saveRow(tx:IDBTransaction,row:Row,signal?:AbortSignal,preloaded?:Row[]):Promise<{saved:boolean;removed:Set<string>}>{
 const store=tx.objectStore('settings'),all=preloaded??await rows(tx),existing=all.find(r=>r.key===row.key);if(existing&&!knownEntry(existing))return {saved:false,removed:new Set()};
 const retained=all.filter(r=>r.key!==row.key);
 const rowSize=bytes(row);
 let size=rowSize,count=retained.length+1;
 const removable:{row:Row;time:number;size:number;part:boolean}[]=[];
 for(const r of retained){
  const e=knownEntry(r),s=cachedRowBytes(r,e);
  size+=s;
  if(e)removable.push({row:r,time:e.accessedAt,size:s,part:e.version==='parts-1'});
 }
 removable.sort((a,b)=>Number(b.part)-Number(a.part)||a.time-b.time||a.row.key.localeCompare(b.row.key));
 const remove:string[]=[];for(const old of removable){if(count<=AI_READING_CACHE_MAX_RECORDS&&size<=AI_READING_CACHE_MAX_BYTES)break;remove.push(old.row.key);count--;size-=old.size;}
 if(count>AI_READING_CACHE_MAX_RECORDS||size>AI_READING_CACHE_MAX_BYTES)return {saved:false,removed:new Set()};
 const removedSet=new Set(remove);
 cancelled(signal);for(const key of remove){rowSizeCache.delete(key);await request(store.delete(key));}forgetContentKeys(removedSet);cancelled(signal);await request(store.put(row));
 const savedKnown=knownEntry(row);if(savedKnown)rowSizeCache.set(row.key,{accessedAt:savedKnown.accessedAt,size:rowSize});
 return {saved:true,removed:removedSet};
}

/** Optional local cache. Failure is a miss; never prevents a successful translation being shown. */
async function readCompletedCache(source:AiReadingSource,settings:ReadingAiSettings,names:Names,signal:AbortSignal|undefined,keepCompleted:boolean,format?:AiTranslationFormat):Promise<AiTranslateClientResponse|undefined>{
  try{
    source={...source};cancelled(signal);
    if(!keepCompleted){
      const expected=new Map<string,ReadingAiSettings>();
      for(const key of [aiReadingKey(source,settings,names,false),legacyAiReadingKey(source,settings,names)])if(!expected.has(key))expected.set(key,settings);
      const hashes=await Promise.all([...expected].map(async([key,candidate])=>[await digest(key),candidate] as const));cancelled(signal);
      const result=await transaction(async tx=>{
        if(!await current(tx,source))return;
        const store=tx.objectStore('settings');
        for(const [hash,candidate] of hashes){
          const row=await request(store.get(AI_READING_CACHE_PREFIX+hash)) as Row|undefined,cached=row&&entry(row);
          if(!cached||cached.bookId!==source.bookId||cached.chapterId!==source.id)continue;
          if(!validReadingResult(cached.response,candidate))continue;
          cancelled(signal);await request(store.put({key:row!.key,value:{...cached,accessedAt:Date.now()}}));
          return cached.response;
        }
      },signal);cancelled(signal);return result;
    }
    const reuse=mayReuseCompletedAi(settings);
    const exactKeys=[...new Set([aiReadingKey(source,settings,names,false),legacyAiReadingKey(source,settings,names)])];
    const [exactHashes,contentDigest]=await Promise.all([
      Promise.all(exactKeys.map(key=>digest(key))),
      reuse?digest(completedAiIdentity(source,settings,names)):Promise.resolve(undefined),
    ]);cancelled(signal);
    const exactKeySet=new Set(exactHashes.map(hash=>AI_READING_CACHE_PREFIX+hash));
    const hintKey=contentDigest?contentKeyIndex.get(contentDigest):undefined;
    const candidateKeys=hintKey&&!exactKeySet.has(hintKey)?[...exactKeySet,hintKey]:[...exactKeySet];
    const formatMatches=(resp:AiTranslateClientResponse)=>format!=='epub'||isValidEpubJsonShape(resp.result);
    const fast=await transaction(async tx=>{
      if(!await current(tx,source))return {alive:false as const};
      const store=tx.objectStore('settings');
      for(const candidateKey of candidateKeys){
        const row=await request(store.get(candidateKey)) as Row|undefined,cached=row&&entry(row);
        if(!cached||cached.bookId!==source.bookId||cached.chapterId!==source.id)continue;
        const isExact=exactKeySet.has(candidateKey);
        const ok=isExact
          ?(validReadingResult(cached.response,settings)||reuse&&validCompletedAi(cached.response)&&formatMatches(cached.response))
          :(reuse&&!!contentDigest&&cached.contentDigest===contentDigest&&validCompletedAi(cached.response)&&formatMatches(cached.response));
        if(!ok)continue;
        return {alive:true as const,hit:cached.response,key:row!.key,contentDigest:cached.contentDigest??contentDigest};
      }
      return {alive:true as const};
    },signal,'readonly');cancelled(signal);
    if(!fast.alive)return undefined;
    if(fast.hit){
      rememberContentKey(fast.contentDigest,fast.key);
      return fast.hit;
    }
    if(hintKey&&contentDigest&&contentKeyIndex.get(contentDigest)===hintKey)contentKeyIndex.delete(contentDigest);
    // Cold-start scan in 'readonly' mode so read-only queries do not block concurrent writes.
    const chapterRows=await transaction(async tx=>{
      if(!await current(tx,source))return null;
      const v1Rows=await rows(tx,AI_READING_CACHE_PREFIX);
      const matches:{row:Row;cached:CacheEntry}[]=[];
      let bestHit:{row:Row;cached:CacheEntry}|undefined;
      for(const row of v1Rows){
        const cached=entry(row);
        if(!cached)continue;
        if(cached.contentDigest)rememberContentKey(cached.contentDigest,row.key);
        if(cached.bookId!==source.bookId||cached.chapterId!==source.id)continue;
        if(contentDigest&&cached.contentDigest===contentDigest){
          if(validCompletedAi(cached.response)&&formatMatches(cached.response)&&(!bestHit||cached.accessedAt>bestHit.cached.accessedAt)){
            bestHit={row,cached};
          }
        }
        matches.push({row,cached});
      }
      return {bestHit,all:matches};
    },signal,'readonly');cancelled(signal);
    if(!chapterRows)return undefined;
    if(chapterRows.bestHit){
      const hit=chapterRows.bestHit;
      rememberContentKey(contentDigest,hit.row.key);
      return hit.cached.response;
    }
    if(!chapterRows.all.length)return undefined;
    // Check exact candidate hashes first (handles revision > 1 across model changes).
    const candidates=completedAiCandidates(settings);
    const expected=new Map<string,ReadingAiSettings>();
    for(const candidate of candidates)for(const key of [aiReadingKey(source,candidate,names,false),legacyAiReadingKey(source,candidate,names)])if(!expected.has(key))expected.set(key,candidate);
    const hashes=await Promise.all([...expected].map(async([key,candidate])=>[await digest(key),candidate] as const));cancelled(signal);
    const candidateHit=await transaction(async tx=>{
      if(!await current(tx,source))return;
      const store=tx.objectStore('settings');
      for(const [hash,candidate] of hashes){
        const row=await request(store.get(AI_READING_CACHE_PREFIX+hash)) as Row|undefined,cached=row&&entry(row);
        if(!cached||cached.bookId!==source.bookId||cached.chapterId!==source.id)continue;
        const reusable=!!settings.autoModels&&mayReuseCompletedAi(candidate)&&validCompletedAi(cached.response);
        if(!reusable&&!validReadingResult(cached.response,candidate))continue;
        if(!formatMatches(cached.response))continue;
        return {row:row!,cached};
      }
    },signal,'readonly');cancelled(signal);
    if(candidateHit){
      if(contentDigest)rememberContentKey(contentDigest,candidateHit.row.key);
      return candidateHit.cached.response;
    }
    // Pre-upgrade compatibility: accept newest valid chapter row at revision 1 even if Prompt/Name changed.
    if(reuse&&source.revision===1){
      let newest:CacheEntry|undefined;
      for(const item of chapterRows.all){
        const cached=item.cached;
        if(!validCompletedAi(cached.response)||!formatMatches(cached.response))continue;
        if(cached.response.textMap&&cached.response.textMap.sourceLength!==source.text.length)continue;
        if(!newest||cached.accessedAt>newest.accessedAt)newest=cached;
      }
      if(newest)return newest.response;
    }
    return undefined;
  }catch{return undefined;}
}
export const readAiReadingCache=(source:AiReadingSource,settings:ReadingAiSettings,names:Names,signal?:AbortSignal)=>readCompletedCache(source,settings,names,signal,false);

/** Reader-only preference reuse. Reads durable DB -> offline DB -> legacy v1 (with lazy promotion). */
export async function readCompletedAiReadingCache(
  source:AiReadingSource,
  settings:ReadingAiSettings,
  names:Names,
  signal?:AbortSignal,
  options?:{format?:AiTranslationFormat},
){
  if(!mayReuseCompletedAi(settings))return readAiReadingCache(source,settings,names,signal);
  const format=options?.format??inferAiFormat(settings);
  const durable=await aiTranslationStore.inspectChapter(source,{format,signal});
  if(signal?.aborted)return undefined;
  if(durable.status==='hit')return durable.response;
  if(durable.status==='stale')return undefined;
  const offline=await offlinePreloadStore.getChapterForReader(source,signal);
  if(offline||signal?.aborted)return offline;
  const legacy=await readCompletedCache(source,settings,names,signal,true,format);
  if(legacy&&!signal?.aborted){
    void aiTranslationStore.putChapter(source,legacy,{format,notifyOnError:false}).catch(()=>{});
  }
  return legacy;
}

async function writeLegacyCacheRow(source:AiReadingSource,settings:ReadingAiSettings,names:Names,completed:AiTranslateClientResponse,signal?:AbortSignal):Promise<boolean>{
  const key=aiReadingKey(source,settings,names,false);
  cancelled(signal);
  const [hash,contentDigest]=await Promise.all([
    digest(key),
    mayReuseCompletedAi(settings)?digest(completedAiIdentity(source,settings,names)):Promise.resolve(undefined),
  ]);
  cancelled(signal);
  const cacheKey=AI_READING_CACHE_PREFIX+hash;
  const saved=await transaction(async tx=>{
    if(!await current(tx,source))return false;
    const all=await rows(tx);
    let newest=Date.now();
    if(contentDigest){
      for(const existingRow of all){
        const existing=entry(existingRow);
        if(existing&&existing.bookId===source.bookId&&existing.chapterId===source.id&&existing.accessedAt>=newest)newest=existing.accessedAt+1;
      }
    }
    const row:Row={key:cacheKey,value:{version:1,bookId:source.bookId,chapterId:source.id,digest:hash,...(contentDigest?{contentDigest}:{}),accessedAt:newest,response:completed} satisfies CacheEntry};
    const {saved:savedRow,removed}=await saveRow(tx,row,signal,all);
    if(savedRow){
      const store=tx.objectStore('settings');
      for(const partRow of all){
        if(removed.has(partRow.key))continue;
        const part=partEntry(partRow);
        if(part&&part.bookId===source.bookId&&part.chapterId===source.id){
          cancelled(signal);rowSizeCache.delete(partRow.key);await request(store.delete(partRow.key));
        }
      }
    }
    return savedRow;
  },signal);cancelled(signal);
  if(saved)rememberContentKey(contentDigest,cacheKey);
  return saved;
}

async function clearChapterPartCaches(bookId:string,chapterId:string):Promise<void>{
  try{
    await transaction(async tx=>{
      const partRows=await rows(tx,AI_PART_CACHE_PREFIX);
      const store=tx.objectStore('settings');
      for(const row of partRows){
        const part=partEntry(row);
        if(part&&part.bookId===bookId&&part.chapterId===chapterId){
          rowSizeCache.delete(row.key);
          await request(store.delete(row.key));
        }
      }
    });
  }catch{/* Best effort cleanup. */}
}

/**
 * Primary durable persistence for completed chapter translations (`thu-phong-ai-translations-v1`).
 * Never swallows durable write errors; mirrors best-effort into legacy LRU cache & offline preload DB.
 */
export async function writeCompletedAiTranslation(
  source:AiReadingSource,
  settings:ReadingAiSettings,
  names:Names,
  result:AiTranslateClientResponse,
  signal?:AbortSignal,
  options?:{format?:AiTranslationFormat},
):Promise<AiPersistResult>{
  if(signal?.aborted)return {ok:false,durableSaved:false,reason:'aborted'};
  const snapshotSource:AiReadingSource={bookId:source.bookId,id:source.id,revision:source.revision,text:source.text};
  const format=options?.format??inferAiFormat(settings,result);
  // Once translation completed validly, commit to durable IDB independently of navigation abort.
  const durable=await aiTranslationStore.putChapter(snapshotSource,result,{format,notifyOnError:true});
  const legacyCompliant=response(result);
  if(legacyCompliant){
    await writeLegacyCacheRow(snapshotSource,settings,names,legacyCompliant).catch(()=>false);
    if(mayReuseCompletedAi(settings)){
      await offlinePreloadStore.updateChapterIfPresent(snapshotSource,settings,names,legacyCompliant).catch(()=>false);
    }
  }else if(durable.ok){
    await clearChapterPartCaches(snapshotSource.bookId,snapshotSource.id);
  }
  return durable;
}

export async function writeAiReadingCache(source:AiReadingSource,settings:ReadingAiSettings,names:Names,result:AiTranslateClientResponse,signal?:AbortSignal):Promise<boolean>{
  try{
    source={...source};const completed=response(result);if(!completed||!(validReadingResult(completed,settings)||settings.modelMode==='auto'&&mayReuseCompletedAi(settings)&&validCompletedAi(completed)))return false;
    const saved=await writeLegacyCacheRow(source,settings,names,completed,signal);
    if(saved){
      if(mayReuseCompletedAi(settings)){
        await aiTranslationStore.putChapter(source,completed,{format:inferAiFormat(settings,completed),signal,notifyOnError:false}).catch(()=>{});
        await offlinePreloadStore.updateChapterIfPresent(source,settings,names,completed,signal).catch(()=>{});
      }
    }
    return saved;
  }catch{return false;}
}

let legacyMigrationPromise:Promise<number>|undefined;
export function resetLegacyMigrationForTests(){legacyMigrationPromise=undefined;}

export function migrateLegacyAiReadingCacheOnce():Promise<number>{
  return legacyMigrationPromise??=(async()=>{
    try{
      await db.open();
      if(await db.settings.get(MIGRATED_MARKER_KEY))return 0;
      const legacyRows=await transaction(tx=>rows(tx,AI_READING_CACHE_PREFIX),undefined,'readonly');
      const latestByChapter=new Map<string,CacheEntry>();
      for(const row of legacyRows){
        const cached=entry(row);
        if(!cached||!validCompletedAi(cached.response))continue;
        const k=`${cached.bookId}:${cached.chapterId}`;
        const prev=latestByChapter.get(k);
        if(!prev||cached.accessedAt>prev.accessedAt)latestByChapter.set(k,cached);
      }
      let migrated=0;
      for(const cached of latestByChapter.values()){
        if(await aiTranslationStore.hasChapter(cached.bookId,cached.chapterId))continue;
        const [book,chapter]=await Promise.all([db.books.get(cached.bookId),db.chapters.get(cached.chapterId)]);
        if(book?.status!=='ready'||book.hiddenChapterIds?.includes(cached.chapterId)||!chapter||chapter.bookId!==cached.bookId||chapter.revision!==1)continue;
        if(cached.response.textMap&&cached.response.textMap.sourceLength!==chapter.text.length)continue;
        const format:AiTranslationFormat=chapter.epub?'epub':'txt';
        if(format==='epub'&&!isValidEpubJsonShape(cached.response.result))continue;
        const res=await aiTranslationStore.putChapter({bookId:cached.bookId,id:cached.chapterId,revision:chapter.revision,text:chapter.text},cached.response,{format,notifyOnError:false});
        if(res.ok)migrated++;
      }
      await db.settings.put({key:MIGRATED_MARKER_KEY,value:{at:Date.now(),migrated}}).catch(()=>{});
      return migrated;
    }catch{
      return 0;
    }
  })();
}

export async function readAiParts(source:AiReadingSource,settings:ReadingAiSettings,names:Names,plan:string,signal?:AbortSignal,legacyIdentity=false):Promise<AiPartRecord[]>{
 try{
  source={...source};cancelled(signal);
  const key=legacyIdentity?JSON.stringify([source.bookId,source.id,source.revision,source.text,settings,settings.continuation||settings.hybrid?names:filterNamesForText(source.text,names)]):aiReadingKey(source,settings,names);
  const [hash,oldHash]=await Promise.all([digest(JSON.stringify([key,plan])),digest(JSON.stringify([legacyAiReadingKey(source,settings,names),plan]))]);cancelled(signal);
  const result=await transaction(async tx=>{
   if(!await current(tx,source))return [];
   const found=new Map<string,AiPartRecord>();
   for(const expected of [...new Set([hash,oldHash])]){
    const matched=await rows(tx,`${AI_PART_CACHE_PREFIX}${expected}:`);
    for(const row of matched){
     const part=partEntry(row);
     if(part&&part.digest===expected&&!found.has(part.partId)&&part.bookId===source.bookId&&part.chapterId===source.id&&!part.response.halves&&(readingPartModels(settings).includes(part.response.model)||settings.modelMode==='auto'&&isAiModelId(part.response.model)))found.set(part.partId,{id:part.partId,response:part.response});
    }
   }
   return [...found.values()];
  },signal,'readonly');cancelled(signal);return result;
 }catch{return [];}
}
export async function writeAiPart(source:AiReadingSource,settings:ReadingAiSettings,names:Names,plan:string,id:string,result:AiTranslateClientResponse,signal?:AbortSignal):Promise<boolean>{
 try{
  source={...source};const completed=response(result);if(!completed||completed.halves||!validAiPartId(id)||!(readingPartModels(settings).includes(completed.model)||settings.modelMode==='auto'&&isAiModelId(completed.model)))return false;
  cancelled(signal);const hash=await digest(JSON.stringify([aiReadingKey(source,settings,names),plan]));cancelled(signal);
  const row:Row={key:AI_PART_CACHE_PREFIX+hash+':'+id,value:{version:'parts-1',bookId:source.bookId,chapterId:source.id,digest:hash,partId:id,accessedAt:Date.now(),response:completed} satisfies PartEntry};
  const saved=await transaction(async tx=>{if(!await current(tx,source))return false;return (await saveRow(tx,row,signal)).saved;},signal);cancelled(signal);return saved;
 }catch{return false;}
}

/** Only known cache records for this book; unrelated settings and unknown formats survive. */
export async function clearBookAiReadingCache(bookId:string):Promise<void>{
  try{await transaction(async tx=>{const removed=new Set<string>();for(const row of await rows(tx)){const cached=knownEntry(row);if(cached?.bookId===bookId){removed.add(row.key);rowSizeCache.delete(row.key);await request(tx.objectStore('settings').delete(row.key));}}forgetContentKeys(removed);});}catch{/* Disposable legacy cache; durable store cleared below. */}
  await aiTranslationStore.clearBook(bookId);
}
