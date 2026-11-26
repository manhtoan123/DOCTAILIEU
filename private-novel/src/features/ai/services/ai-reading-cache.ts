import {db} from '../../../core/db';
import {aiReadingKey,legacyAiReadingKey,type AiReadingSource,type ReadingAiSettings} from './ai-reading';
import {readAiExecution,readUsageToken} from './ai-execution';
import {readingPartModels,validReadingResult} from './ai-fallback';
import type {AiTranslateClientResponse} from './ai-translate';
import type {AiPartRecord} from './ai-parts';
import {filterNamesForText} from './ai-translate';
import {readAiDivision} from './ai-division';
import {validAiTextMap} from './ai-text-map';
import {readAiHanAudits} from './ai-han-audit';
import {completedAiCandidates,completedAiIdentity,mayReuseCompletedAi,validCompletedAi} from './ai-completed-reuse';
import {isAiModelId} from '../types/ai-models';
import {offlinePreloadStore} from './offline-preload-store';

export const AI_READING_CACHE_PREFIX='ai-reading-cache:v1:';
export const AI_PART_CACHE_PREFIX='ai-reading-cache:parts:v1:';
const CACHE_ROOT='ai-reading-cache:';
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
function response(value:unknown):AiTranslateClientResponse|undefined{
  if(!object(value)||value.finishReason!=='STOP'||typeof value.result!=='string'||!value.result.trim()||typeof value.model!=='string'||!value.model.trim())return;
  if(typeof value.inputTokens!=='number'||!Number.isSafeInteger(value.inputTokens)||value.inputTokens<0||typeof value.outputTokens!=='number'||!Number.isSafeInteger(value.outputTokens)||value.outputTokens<0)return;
  let halves:AiTranslateClientResponse['halves'];
  if(value.halves!==undefined){const h=value.halves;if(!object(h)||h.version!==1||!Array.isArray(h.models)||h.models.length!==2||h.models.some(m=>typeof m!=='string')||typeof h.sampleHash!=='string'||!/^[a-f0-9]{64}$/.test(h.sampleHash)||value.model!=='hybrid')return;halves={version:1,models:[h.models[0],h.models[1]],sampleHash:h.sampleHash};}
  if(value.model==='hybrid'&&!halves)return;
  let result:AiTranslateClientResponse={result:value.result,model:value.model,finishReason:'STOP',inputTokens:value.inputTokens,outputTokens:value.outputTokens,...(halves?{halves}:{})};
  const execution=readAiExecution(value.execution),thinkingTokens=readUsageToken(value.thinkingTokens),totalTokens=readUsageToken(value.totalTokens);
  if(execution)result.execution=execution;if(thinkingTokens!==undefined)result.thinkingTokens=thinkingTokens;if(totalTokens!==undefined)result.totalTokens=totalTokens;
  if(bytes(result)>MAX_RESPONSE_BYTES)return;
  const division=readAiDivision(value.division);if(division){const described={...result,division};if(bytes(described)<=MAX_RESPONSE_BYTES)result=described;}
  const audits=readAiHanAudits(value),audited={...result,...audits};if(bytes(audited)<=MAX_RESPONSE_BYTES)result=audited;
  else if(audits.hanRepairs?.length){const truncated={...result,hanRepairAuditTruncated:true};if(bytes(truncated)<=MAX_RESPONSE_BYTES)result=truncated;}
  if(validAiTextMap(value.textMap,value.result.length)){
    const textMap={version:1 as const,sourceLength:value.textMap.sourceLength,spans:value.textMap.spans.map(span=>({sourceStart:span.sourceStart,sourceEnd:span.sourceEnd,translatedStart:span.translatedStart,translatedEnd:span.translatedEnd}))};
    const mapped={...result,textMap};if(bytes(mapped)<=MAX_RESPONSE_BYTES)return mapped;
  }
  return result;
}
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
async function readCompletedCache(source:AiReadingSource,settings:ReadingAiSettings,names:Names,signal:AbortSignal|undefined,keepCompleted:boolean):Promise<AiTranslateClientResponse|undefined>{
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
    const fast=await transaction(async tx=>{
      if(!await current(tx,source))return {alive:false as const};
      const store=tx.objectStore('settings');
      for(const candidateKey of candidateKeys){
        const row=await request(store.get(candidateKey)) as Row|undefined,cached=row&&entry(row);
        if(!cached||cached.bookId!==source.bookId||cached.chapterId!==source.id)continue;
        const isExact=exactKeySet.has(candidateKey);
        const ok=isExact?(validReadingResult(cached.response,settings)||reuse&&validCompletedAi(cached.response)):(reuse&&!!contentDigest&&cached.contentDigest===contentDigest&&validCompletedAi(cached.response));
        if(!ok)continue;
        const nextRow:CacheEntry={...cached,...(reuse&&contentDigest&&!cached.contentDigest?{contentDigest}:{}),accessedAt:Math.max(Date.now(),cached.accessedAt)};
        cancelled(signal);await request(store.put({key:row!.key,value:nextRow}));
        return {alive:true as const,hit:cached.response,key:row!.key,contentDigest:nextRow.contentDigest};
      }
      return {alive:true as const};
    },signal);cancelled(signal);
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
          if(validCompletedAi(cached.response)&&(!bestHit||cached.accessedAt>bestHit.cached.accessedAt)){
            bestHit={row,cached};
          }
        }
        if(!cached.contentDigest)matches.push({row,cached});
      }
      return {bestHit,legacy:matches};
    },signal,'readonly');cancelled(signal);
    if(!chapterRows)return undefined;
    if(chapterRows.bestHit){
      const hit=chapterRows.bestHit;
      rememberContentKey(contentDigest,hit.row.key);
      await transaction(async tx=>{
        if(!await current(tx,source))return;
        const row=await request(tx.objectStore('settings').get(hit.row.key)) as Row|undefined,cached=row&&entry(row);
        if(!cached)return;
        cancelled(signal);await request(tx.objectStore('settings').put({key:row!.key,value:{...cached,accessedAt:Math.max(Date.now(),cached.accessedAt)}}));
      },signal).catch(()=>{});
      return hit.cached.response;
    }
    if(!chapterRows.legacy.length)return undefined;
    // Legacy fallback only when pre-existing entries for this chapter lack contentDigest.
    const candidates=completedAiCandidates(settings);
    const expected=new Map<string,ReadingAiSettings>();
    for(const candidate of candidates)for(const key of [aiReadingKey(source,candidate,names,false),legacyAiReadingKey(source,candidate,names)])if(!expected.has(key))expected.set(key,candidate);
    const hashes=await Promise.all([...expected].map(async([key,candidate])=>[await digest(key),candidate] as const));cancelled(signal);
    const result=await transaction(async tx=>{
      if(!await current(tx,source))return;
      const store=tx.objectStore('settings');
      for(const [hash,candidate] of hashes){
        const row=await request(store.get(AI_READING_CACHE_PREFIX+hash)) as Row|undefined,cached=row&&entry(row);
        if(!cached||cached.bookId!==source.bookId||cached.chapterId!==source.id)continue;
        const reusable=!!settings.autoModels&&mayReuseCompletedAi(candidate)&&validCompletedAi(cached.response);
        if(!reusable&&!validReadingResult(cached.response,candidate))continue;
        cancelled(signal);await request(store.put({key:row!.key,value:{...cached,...(contentDigest?{contentDigest}:{}),accessedAt:Date.now()}}));
        if(contentDigest)rememberContentKey(contentDigest,row!.key);
        return cached.response;
      }
    },signal);cancelled(signal);return result;
  }catch{return undefined;}
}
export const readAiReadingCache=(source:AiReadingSource,settings:ReadingAiSettings,names:Names,signal?:AbortSignal)=>readCompletedCache(source,settings,names,signal,false);
/** Reader-only preference reuse. Part caches and internal translation stages stay exact. */
export async function readCompletedAiReadingCache(source:AiReadingSource,settings:ReadingAiSettings,names:Names,signal?:AbortSignal){
  if(mayReuseCompletedAi(settings)){
    const reused=await readCompletedCache(source,settings,names,signal,true);
    if(reused||signal?.aborted)return reused;
    return offlinePreloadStore.getChapterForReader(source,signal);
  }
  return readAiReadingCache(source,settings,names,signal);
}

export async function writeAiReadingCache(source:AiReadingSource,settings:ReadingAiSettings,names:Names,result:AiTranslateClientResponse,signal?:AbortSignal):Promise<boolean>{
  try{
    source={...source};const key=aiReadingKey(source,settings,names,false),completed=response(result);if(!completed||!(validReadingResult(completed,settings)||settings.modelMode==='auto'&&mayReuseCompletedAi(settings)&&validCompletedAi(completed)))return false;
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
    if(saved){
      rememberContentKey(contentDigest,cacheKey);
      if(mayReuseCompletedAi(settings))void offlinePreloadStore.updateChapterIfPresent(source,settings,names,completed,signal).catch(()=>{});
    }
    return saved;
  }catch{return false;}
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
  try{await transaction(async tx=>{const removed=new Set<string>();for(const row of await rows(tx)){const cached=knownEntry(row);if(cached?.bookId===bookId){removed.add(row.key);rowSizeCache.delete(row.key);await request(tx.objectStore('settings').delete(row.key));}}forgetContentKeys(removed);});}catch{/* Disposable cache; source guard still prevents hits for deleted books. */}
}
