import {db} from '../../../core/db';
import {validCompletedAi} from './ai-completed-reuse';
import {readAiDivision} from './ai-division';
import {readAiExecution,readUsageToken} from './ai-execution';
import {readAiHanAudits} from './ai-han-audit';
import type {AiReadingSource} from './ai-reading';
import {validAiTextMap} from './ai-text-map';
import type {AiTranslateClientResponse} from './ai-translate';
import {normalizeSummaryText,synthesizeLocalChapterSummary,validContextSummary} from './ai-chapter-context';

export const AI_TRANSLATION_DB_NAME='thu-phong-ai-translations-v1';
export const MAX_DURABLE_RESPONSE_BYTES=2*1024*1024;
export type AiTranslationFormat='txt'|'epub';
export type AiPersistErrorReason='invalid'|'stale_source'|'aborted'|'quota'|'storage_error';
export type AiPersistResult=
  | {ok:true;durableSaved:true}
  | {ok:false;durableSaved:false;reason:AiPersistErrorReason;error?:unknown};

export interface DurableAiContextSummary {
  version:1;
  summary:string;
  translationSha256:string;
  source:'model'|'local';
  savedAt:number;
}

export interface DurableAiTranslationRecord {
  version:1;
  key:string;
  bookId:string;
  chapterId:string;
  format:AiTranslationFormat;
  revision:number;
  sourceSha256:string;
  model:string;
  savedAt:number;
  bytes:number;
  response:AiTranslateClientResponse;
  /** Local-only cross-chapter context summary. Never synced to cloud or shared exports. */
  contextSummary?:DurableAiContextSummary;
}

export interface AiPersistErrorEvent {
  bookId:string;
  chapterId:string;
  reason:'quota'|'storage_error';
  message:string;
  error?:unknown;
}

type PersistErrorListener=(event:AiPersistErrorEvent)=>void;
const persistErrorListeners=new Set<PersistErrorListener>();
const encoder=new TextEncoder();

export function subscribeAiPersistError(listener:PersistErrorListener):()=>void{
  persistErrorListeners.add(listener);
  return()=>{persistErrorListeners.delete(listener);};
}

function notifyPersistError(event:AiPersistErrorEvent){
  console.warn('[ai-translation-store]',event.reason,event.bookId,event.chapterId,event.error??event.message);
  for(const listener of persistErrorListeners){
    try{listener(event);}catch{/* Ignore UI listener errors. */}
  }
}

function isObject(value:unknown):value is Record<string,unknown>{
  return !!value&&typeof value==='object'&&!Array.isArray(value);
}

function jsonBytes(value:unknown):number{
  try{return encoder.encode(JSON.stringify(value)).byteLength;}catch{return Infinity;}
}

function isQuotaError(error:unknown):boolean{
  const err=error as {name?:string;message?:string}|undefined;
  return err?.name==='QuotaExceededError'||err?.name==='NS_ERROR_DOM_QUOTA_REACHED'||/quota/i.test(err?.message??'');
}

function isInvalidStateError(error:unknown):boolean{
  const err=error as {name?:string}|undefined;
  return err?.name==='InvalidStateError';
}

async function sha256Text(text:string):Promise<string>{
  const buf=await crypto.subtle.digest('SHA-256',encoder.encode(text));
  return Array.from(new Uint8Array(buf),b=>b.toString(16).padStart(2,'0')).join('');
}

export function sanitizeAiResponse(value:unknown,maxBytes=MAX_DURABLE_RESPONSE_BYTES):AiTranslateClientResponse|undefined{
  if(!isObject(value)||value.finishReason!=='STOP'||typeof value.result!=='string'||!value.result.trim()||typeof value.model!=='string'||!value.model.trim())return;
  if(typeof value.inputTokens!=='number'||!Number.isSafeInteger(value.inputTokens)||value.inputTokens<0||typeof value.outputTokens!=='number'||!Number.isSafeInteger(value.outputTokens)||value.outputTokens<0)return;
  let halves:AiTranslateClientResponse['halves'];
  if(value.halves!==undefined){
    const h=value.halves;
    if(!isObject(h)||h.version!==1||!Array.isArray(h.models)||h.models.length!==2||h.models.some(m=>typeof m!=='string')||typeof h.sampleHash!=='string'||!/^[a-f0-9]{64}$/.test(h.sampleHash)||value.model!=='hybrid')return;
    halves={version:1,models:[h.models[0],h.models[1]],sampleHash:h.sampleHash};
  }
  if(value.model==='hybrid'&&!halves)return;
  let result:AiTranslateClientResponse={result:value.result,model:value.model,finishReason:'STOP',inputTokens:value.inputTokens,outputTokens:value.outputTokens,...(halves?{halves}:{})};
  const execution=readAiExecution(value.execution),thinkingTokens=readUsageToken(value.thinkingTokens),totalTokens=readUsageToken(value.totalTokens);
  if(execution)result.execution=execution;
  if(thinkingTokens!==undefined)result.thinkingTokens=thinkingTokens;
  if(totalTokens!==undefined)result.totalTokens=totalTokens;
  if(jsonBytes(result)>maxBytes)return;
  const division=readAiDivision(value.division);
  if(division){
    const described={...result,division};
    if(jsonBytes(described)<=maxBytes)result=described;
  }
  const audits=readAiHanAudits(value),audited={...result,...audits};
  if(jsonBytes(audited)<=maxBytes)result=audited;
  else if(audits.hanRepairs?.length){
    const truncated={...result,hanRepairAuditTruncated:true};
    if(jsonBytes(truncated)<=maxBytes)result=truncated;
  }
  if(validAiTextMap(value.textMap,value.result.length)){
    const textMap={version:1 as const,sourceLength:value.textMap.sourceLength,spans:value.textMap.spans.map(span=>({sourceStart:span.sourceStart,sourceEnd:span.sourceEnd,translatedStart:span.translatedStart,translatedEnd:span.translatedEnd}))};
    const mapped={...result,textMap};
    if(jsonBytes(mapped)<=maxBytes)return mapped;
  }
  return result;
}

export const durableAiKey=(bookId:string,chapterId:string)=>`${bookId}:${chapterId}`;

function validDurableRecord(value:unknown):value is DurableAiTranslationRecord{
  if(!isObject(value))return false;
  const r=value as Partial<DurableAiTranslationRecord>;
  return r.version===1
    &&typeof r.key==='string'
    &&typeof r.bookId==='string'
    &&typeof r.chapterId==='string'
    &&r.key===durableAiKey(r.bookId,r.chapterId)
    &&(r.format==='txt'||r.format==='epub')
    &&typeof r.revision==='number'&&Number.isSafeInteger(r.revision)&&r.revision>=1
    &&typeof r.sourceSha256==='string'&&/^[a-f0-9]{64}$/.test(r.sourceSha256)
    &&typeof r.model==='string'&&r.model.trim().length>0
    &&typeof r.savedAt==='number'&&Number.isFinite(r.savedAt)&&r.savedAt>=0
    &&typeof r.bytes==='number'&&r.bytes>0&&r.bytes<=MAX_DURABLE_RESPONSE_BYTES
    &&!!r.response&&validCompletedAi(r.response)
    &&(r.contextSummary===undefined||validContextSummary(r.contextSummary));
}

/**
 * Dedicated durable IndexedDB store (`thu-phong-ai-translations-v1`) for completed
 * AI chapter translations. Unbounded by temporary LRU caps; keyed only by chapter
 * identity so Model / Prompt / Name edits never discard finished translations.
 */
export class AiTranslationStore {
  private connection?:Promise<IDBDatabase|undefined>;
  private pendingWrites=new Set<Promise<unknown>>();

  constructor(private dbName=AI_TRANSLATION_DB_NAME,private factoryOverride?:IDBFactory|null){}

  private open(timeoutMs=5000):Promise<IDBDatabase|undefined>{
    if(this.connection)return this.connection;
    let settledFailure=false;
    const clearIfCurrent=(promise?:Promise<IDBDatabase|undefined>)=>{
      if(promise&&this.connection===promise)this.connection=undefined;
      else if(!promise)settledFailure=true;
    };
    const pending=new Promise<IDBDatabase|undefined>(resolve=>{
      let factory:IDBFactory|null|undefined;
      try{factory=this.factoryOverride===undefined?globalThis.indexedDB:this.factoryOverride;}catch{factory=undefined;}
      if(!factory){
        settledFailure=true;
        resolve(undefined);
        return;
      }
      let done=false;
      const finish=(database?:IDBDatabase)=>{
        if(done){
          if(database)try{database.close();}catch{}
          return;
        }
        done=true;
        clearTimeout(timer);
        if(!database)clearIfCurrent(settledFailure?undefined:pendingRef);
        resolve(database);
      };
      let pendingRef:Promise<IDBDatabase|undefined>|undefined;
      const timer=setTimeout(()=>{pendingRef=pending;finish();},timeoutMs);
      try{
        const request=factory.open(this.dbName,1);
        request.onupgradeneeded=()=>{
          const database=request.result;
          if(!database.objectStoreNames.contains('translations')){
            const store=database.createObjectStore('translations',{keyPath:'key'});
            store.createIndex('bookId','bookId');
            store.createIndex('savedAt','savedAt');
          }
        };
        request.onerror=()=>{pendingRef=pending;finish();};
        request.onblocked=()=>{pendingRef=pending;finish();};
        request.onsuccess=()=>{
          const database=request.result;
          database.onversionchange=()=>{
            try{database.close();}catch{}
            if(this.connection===pending)this.connection=undefined;
          };
          database.onclose=()=>{
            if(this.connection===pending)this.connection=undefined;
          };
          finish(database);
        };
      }catch{
        finish();
      }
    });
    if(!settledFailure)this.connection=pending;
    return pending;
  }

  private openTx(database:IDBDatabase,mode:IDBTransactionMode):IDBTransaction{
    if(mode==='readwrite'){
      try{
        return database.transaction('translations','readwrite',{durability:'strict'});
      }catch(error){
        if(error instanceof TypeError)return database.transaction('translations','readwrite');
        throw error;
      }
    }
    return database.transaction('translations',mode);
  }

  private async runTxOnce<R>(
    mode:IDBTransactionMode,
    action:(store:IDBObjectStore,done:(result:R)=>void)=>void,
    signal?:AbortSignal,
    timeoutMs=5000,
  ):Promise<{ok:true;value:R|undefined}|{ok:false;error:unknown}>{
    if(signal?.aborted)return {ok:false,error:new DOMException('Cancelled','AbortError')};
    const database=await this.open(timeoutMs);
    if(!database)return {ok:false,error:new Error('Không mở được kho lưu trữ bản dịch AI trên thiết bị.')};
    if(signal?.aborted)return {ok:false,error:new DOMException('Cancelled','AbortError')};
    return new Promise(resolve=>{
      let tx:IDBTransaction|undefined,result:R|undefined,finished=false,txError:unknown;
      const finish=(outcome:{ok:true;value:R|undefined}|{ok:false;error:unknown})=>{
        if(finished)return;
        finished=true;
        clearTimeout(timer);
        signal?.removeEventListener('abort',cancel);
        resolve(outcome);
      };
      const cancel=()=>{
        try{tx?.abort();}catch{}
        finish({ok:false,error:txError??new DOMException('Cancelled','AbortError')});
      };
      const timer=setTimeout(()=>{
        txError=new Error('Thao tác lưu trữ bản dịch AI quá thời gian chờ.');
        cancel();
      },timeoutMs);
      signal?.addEventListener('abort',cancel,{once:true});
      if(signal?.aborted){cancel();return;}
      try{
        tx=this.openTx(database,mode);
        tx.oncomplete=()=>finish({ok:true,value:result});
        tx.onerror=()=>{txError=txError??tx?.error;finish({ok:false,error:txError??new Error('Lỗi giao dịch IndexedDB.')});};
        tx.onabort=()=>{finish({ok:false,error:txError??tx?.error??new DOMException('Cancelled','AbortError')});};
        action(tx.objectStore('translations'),value=>{result=value;});
      }catch(error){
        txError=error;
        finish({ok:false,error});
      }
    });
  }

  private async runTx<R>(
    mode:IDBTransactionMode,
    action:(store:IDBObjectStore,done:(result:R)=>void)=>void,
    signal?:AbortSignal,
    timeoutMs=5000,
  ):Promise<{ok:true;value:R|undefined}|{ok:false;error:unknown}>{
    const first=await this.runTxOnce(mode,action,signal,timeoutMs);
    if(!first.ok&&!signal?.aborted&&isInvalidStateError(first.error)){
      this.connection=undefined;
      return this.runTxOnce(mode,action,signal,timeoutMs);
    }
    return first;
  }

  private trackWrite<T>(promise:Promise<T>):Promise<T>{
    this.pendingWrites.add(promise);
    void promise.finally(()=>{this.pendingWrites.delete(promise);});
    return promise;
  }

  async flushPendingWrites():Promise<void>{
    while(this.pendingWrites.size>0){
      await Promise.allSettled([...this.pendingWrites]);
    }
  }

  async verifyLiveSource(source:AiReadingSource):Promise<boolean>{
    try{
      const [book,chapter]=await Promise.all([db.books.get(source.bookId),db.chapters.get(source.id)]);
      return book?.status==='ready'
        &&!book.hiddenChapterIds?.includes(source.id)
        &&chapter?.bookId===source.bookId
        &&chapter.revision===source.revision
        &&chapter.text===source.text;
    }catch{
      return false;
    }
  }

  async putChapter(
    source:AiReadingSource,
    rawResponse:AiTranslateClientResponse,
    options?:{format?:AiTranslationFormat;signal?:AbortSignal;notifyOnError?:boolean;summary?:string;summarySource?:'model'|'local'},
  ):Promise<AiPersistResult>{
    const format=options?.format??'txt';
    const signal=options?.signal;
    const notifyOnError=options?.notifyOnError!==false;
    const snapshotSource:AiReadingSource={bookId:source.bookId,id:source.id,revision:source.revision,text:source.text};

    const run=async():Promise<AiPersistResult>=>{
      if(signal?.aborted)return {ok:false,durableSaved:false,reason:'aborted'};
      const cleaned=sanitizeAiResponse(rawResponse,MAX_DURABLE_RESPONSE_BYTES);
      if(!cleaned||!validCompletedAi(cleaned)){
        return {ok:false,durableSaved:false,reason:'invalid'};
      }
      const serializedBytes=jsonBytes(cleaned);
      if(!Number.isFinite(serializedBytes)||serializedBytes<=0||serializedBytes>MAX_DURABLE_RESPONSE_BYTES){
        return {ok:false,durableSaved:false,reason:'invalid'};
      }
      const [sourceSha256,translationSha256,liveOk,chapterMeta]=await Promise.all([
        sha256Text(snapshotSource.text),
        sha256Text(cleaned.result),
        this.verifyLiveSource(snapshotSource),
        db.chapters.get(snapshotSource.id).catch(()=>undefined),
      ]);
      if(signal?.aborted)return {ok:false,durableSaved:false,reason:'aborted'};
      if(!liveOk)return {ok:false,durableSaved:false,reason:'stale_source'};

      const savedAt=Date.now();
      const explicitSummary=options?.summary?normalizeSummaryText(options.summary):'';
      const summaryText=explicitSummary||synthesizeLocalChapterSummary(cleaned.result,{
        title:chapterMeta?.displayTitle||chapterMeta?.title,
        format,
      });
      const contextSummary:DurableAiContextSummary|undefined=summaryText
        ?{version:1,summary:summaryText,translationSha256,source:explicitSummary?(options?.summarySource??'model'):'local',savedAt}
        :undefined;

      const record:DurableAiTranslationRecord={
        version:1,
        key:durableAiKey(snapshotSource.bookId,snapshotSource.id),
        bookId:snapshotSource.bookId,
        chapterId:snapshotSource.id,
        format,
        revision:snapshotSource.revision,
        sourceSha256,
        model:cleaned.model,
        savedAt,
        bytes:serializedBytes,
        response:cleaned,
        ...(contextSummary?{contextSummary}:{}),
      };

      const txResult=await this.runTx<boolean>('readwrite',(store,done)=>{
        const req=store.put(record);
        req.onsuccess=()=>done(true);
      },signal,15000);

      if(txResult.ok&&txResult.value===true){
        return {ok:true,durableSaved:true};
      }
      const err=(txResult as {ok:false;error:unknown}).error;
      if(signal?.aborted||(err as {name?:string}|undefined)?.name==='AbortError'){
        return {ok:false,durableSaved:false,reason:'aborted',error:err};
      }
      const reason=isQuotaError(err)?'quota':'storage_error';
      if(notifyOnError){
        notifyPersistError({
          bookId:snapshotSource.bookId,
          chapterId:snapshotSource.id,
          reason,
          message:reason==='quota'
            ?'Bộ nhớ thiết bị đã đầy, chưa lưu bền vững được bản dịch AI vừa xong.'
            :'Không lưu bền vững được bản dịch AI vào bộ nhớ thiết bị.',
          error:err,
        });
      }
      return {ok:false,durableSaved:false,reason,error:err};
    };

    return this.trackWrite(run());
  }

  async getEntry(bookId:string,chapterId:string,signal?:AbortSignal):Promise<DurableAiTranslationRecord|undefined>{
    try{
      const key=durableAiKey(bookId,chapterId);
      const txResult=await this.runTx<unknown>('readonly',(store,done)=>{
        const req=store.get(key);
        req.onsuccess=()=>done(req.result);
      },signal,5000);
      if(!txResult.ok)return undefined;
      return validDurableRecord(txResult.value)?txResult.value:undefined;
    }catch{
      return undefined;
    }
  }

  async hasChapter(bookId:string,chapterId:string,signal?:AbortSignal):Promise<boolean>{
    try{
      const key=durableAiKey(bookId,chapterId);
      const txResult=await this.runTx<unknown>('readonly',(store,done)=>{
        const req=store.getKey(key);
        req.onsuccess=()=>done(req.result);
      },signal,3000);
      return txResult.ok&&txResult.value!==undefined;
    }catch{
      return false;
    }
  }

  /** Lists all chapter IDs with a saved durable AI translation for a book without loading payloads. */
  async listBookChapterIds(bookId:string,signal?:AbortSignal):Promise<string[]>{
    try{
      await this.flushPendingWrites();
      if(signal?.aborted)return [];
      const txResult=await this.runTx<IDBValidKey[]>('readonly',(store,done)=>{
        const req=store.index('bookId').getAllKeys(IDBKeyRange.only(bookId));
        req.onsuccess=()=>done(req.result);
      },signal,3000);
      if(!txResult.ok||!Array.isArray(txResult.value))return [];
      const prefix=`${bookId}:`;
      const ids:string[]=[];
      for(const key of txResult.value){
        if(typeof key==='string'&&key.startsWith(prefix)){
          const chapterId=key.slice(prefix.length);
          if(chapterId)ids.push(chapterId);
        }
      }
      return ids;
    }catch{
      return [];
    }
  }

  /**
   * Returns `{ status, entry? }` so callers know if a durable translation exists
   * for `(bookId, id)` but belongs to an older source revision/hash (meaning source changed
   * and older fallback stores must NOT resurrect stale output).
   */
  async inspectChapter(
    source:AiReadingSource,
    options?:{format?:AiTranslationFormat;signal?:AbortSignal},
  ):Promise<{status:'miss'|'stale'|'hit';response?:AiTranslateClientResponse}>{
    try{
      if(options?.signal?.aborted)return {status:'miss'};
      const entry=await this.getEntry(source.bookId,source.id,options?.signal);
      if(!entry||options?.signal?.aborted)return {status:'miss'};
      if(entry.revision!==source.revision)return {status:'stale'};
      if(options?.format&&entry.format!==options.format)return {status:'miss'};
      const [sourceSha256,liveOk]=await Promise.all([
        sha256Text(source.text),
        this.verifyLiveSource(source),
      ]);
      if(options?.signal?.aborted)return {status:'miss'};
      if(!liveOk||entry.sourceSha256!==sourceSha256)return {status:'stale'};
      return {status:'hit',response:entry.response};
    }catch{
      return {status:'miss'};
    }
  }

  async getChapter(
    source:AiReadingSource,
    options?:{format?:AiTranslationFormat;signal?:AbortSignal},
  ):Promise<AiTranslateClientResponse|undefined>{
    const inspected=await this.inspectChapter(source,options);
    return inspected.status==='hit'?inspected.response:undefined;
  }

  async deleteChapter(bookId:string,chapterId:string):Promise<void>{
    try{
      const key=durableAiKey(bookId,chapterId);
      await this.runTx<boolean>('readwrite',(store,done)=>{
        const req=store.delete(key);
        req.onsuccess=()=>done(true);
      },undefined,5000);
    }catch{/* Best effort delete. */}
  }

  async clearBook(bookId:string):Promise<void>{
    try{
      await this.runTx<boolean>('readwrite',(store,done)=>{
        const req=store.index('bookId').openKeyCursor(IDBKeyRange.only(bookId));
        req.onsuccess=()=>{
          const cursor=req.result;
          if(!cursor){done(true);return;}
          store.delete(cursor.primaryKey);
          cursor.continue();
        };
      },undefined,10000);
    }catch(error){
      console.warn('[ai-translation-store] clearBook failed',bookId,error);
    }
  }

  async count():Promise<number>{
    const txResult=await this.runTx<number>('readonly',(store,done)=>{
      const req=store.count();
      req.onsuccess=()=>done(req.result);
    },undefined,5000);
    return txResult.ok&&typeof txResult.value==='number'?txResult.value:0;
  }

  async deleteDatabase():Promise<void>{
    await this.flushPendingWrites();
    const existing=await this.connection;
    existing?.close();
    this.connection=undefined;
    const factory=this.factoryOverride===undefined?globalThis.indexedDB:this.factoryOverride;
    if(!factory)return;
    await new Promise<void>(resolve=>{
      const req=factory.deleteDatabase(this.dbName);
      req.onsuccess=()=>resolve();
      req.onerror=()=>resolve();
      req.onblocked=()=>resolve();
    });
  }
}

export const aiTranslationStore=new AiTranslationStore();
