import {db} from '../../../core/db';
import type {AiReadingSource,ReadingAiSettings} from './ai-reading';
import type {AiTranslateClientResponse} from './ai-translate';
import {filterNamesForText} from './ai-translate';
import {validCompletedAi} from './ai-completed-reuse';

const OFFLINE_DB_NAME='thu-phong-offline-v1';
const MAX_CHAPTER_BYTES=1024*1024;
const MAX_AUDIO_BYTES=1024*1024;
const encoder=new TextEncoder();

export interface OfflineChapterRecord {
  key:string;
  bookId:string;
  chapterId:string;
  revision:number;
  sourceSha256:string;
  model:string;
  promptDigest:string;
  namesDigest:string;
  createdAt:number;
  bytes:number;
  response:AiTranslateClientResponse;
}

export interface OfflineAudioRecord {
  key:string;
  bookId:string;
  chapterId:string;
  chapterKey:string;
  cacheKey:string;
  voiceId:string;
  blob:Blob;
  bytes:number;
  digest:string;
  duration?:number;
  createdAt:number;
}

export interface BookOfflineSummary {
  chapterCount:number;
  chapterIds:string[];
  chapterBytes:number;
  audioChunkCount:number;
  audioChapterCount:number;
  audioBytes:number;
  models:string[];
}

export class OfflineQuotaError extends Error {
  constructor(message='Bộ nhớ thiết bị đã đầy; đã giữ các chương và audio đã tải xong.'){
    super(message);
    this.name='OfflineQuotaError';
  }
}

function isQuotaError(error:unknown):boolean{
  const err=error as {name?:string;message?:string}|undefined;
  return err?.name==='QuotaExceededError'||err?.name==='NS_ERROR_DOM_QUOTA_REACHED'||/quota/i.test(err?.message??'');
}

function isMp3(bytes:Uint8Array):boolean{
  return bytes.length>=10&&bytes[0]===73&&bytes[1]===68&&bytes[2]===51
    ||bytes.length>=4&&bytes[0]===255&&(bytes[1]&224)===224&&(bytes[1]&24)!==8&&(bytes[1]&6)!==0&&(bytes[2]&240)!==0&&(bytes[2]&240)!==240&&(bytes[2]&12)!==12;
}

async function sha256Buffer(buffer:ArrayBuffer):Promise<string>{
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer)),b=>b.toString(16).padStart(2,'0')).join('');
}

export async function sha256Text(text:string):Promise<string>{
  return sha256Buffer(encoder.encode(text).buffer);
}

/** Prompt identity independent of model, fallback order, splitParts, temperature, and Names. */
export async function offlinePromptDigest(settings:Pick<ReadingAiSettings,'systemPrompt'|'userPromptTemplate'|'addressingRules'>):Promise<string>{
  return sha256Text(JSON.stringify([settings.systemPrompt??'',settings.userPromptTemplate??'',settings.addressingRules??'']));
}

export async function offlineNamesDigest(sourceText:string,names:{key:string;value:string}[]):Promise<string>{
  const matched=filterNamesForText(sourceText,names);
  const entries=Object.entries(matched).sort(([a],[b])=>a.localeCompare(b));
  return sha256Text(JSON.stringify(entries));
}

export const offlineChapterKey=(bookId:string,chapterId:string)=>`${bookId}:${chapterId}`;
export const offlineAudioKey=(bookId:string,chapterId:string,cacheKey:string)=>`${bookId}:${chapterId}:${cacheKey}`;

function validChapterRecord(value:unknown):value is OfflineChapterRecord{
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const r=value as Partial<OfflineChapterRecord>;
  return typeof r.key==='string'&&typeof r.bookId==='string'&&typeof r.chapterId==='string'
    &&r.key===offlineChapterKey(r.bookId,r.chapterId)
    &&typeof r.revision==='number'&&Number.isSafeInteger(r.revision)&&r.revision>=1
    &&typeof r.sourceSha256==='string'&&/^[a-f0-9]{64}$/.test(r.sourceSha256)
    &&typeof r.model==='string'&&r.model.trim().length>0
    &&typeof r.promptDigest==='string'&&/^[a-f0-9]{64}$/.test(r.promptDigest)
    &&typeof r.namesDigest==='string'&&/^[a-f0-9]{64}$/.test(r.namesDigest)
    &&typeof r.createdAt==='number'&&Number.isFinite(r.createdAt)
    &&typeof r.bytes==='number'&&r.bytes>0&&r.bytes<=MAX_CHAPTER_BYTES
    &&!!r.response&&validCompletedAi(r.response);
}

function validAudioRecordMeta(value:unknown):value is OfflineAudioRecord{
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const r=value as Partial<OfflineAudioRecord>;
  return typeof r.key==='string'&&typeof r.bookId==='string'&&typeof r.chapterId==='string'
    &&typeof r.chapterKey==='string'&&typeof r.cacheKey==='string'&&typeof r.voiceId==='string'
    &&r.blob instanceof Blob&&r.blob.type==='audio/mpeg'
    &&typeof r.bytes==='number'&&r.bytes===r.blob.size&&r.bytes>0&&r.bytes<=MAX_AUDIO_BYTES
    &&typeof r.digest==='string'&&/^[a-f0-9]{64}$/.test(r.digest)
    &&typeof r.createdAt==='number'&&Number.isFinite(r.createdAt);
}

function checkAborted(signal?:AbortSignal){
  if(signal?.aborted)throw new DOMException('Đã hủy tải trước.','AbortError');
}

export class OfflinePreloadStore {
  private connection?:Promise<IDBDatabase|undefined>;
  constructor(private dbName=OFFLINE_DB_NAME,private factoryOverride?:IDBFactory|null){}

  private open(timeoutMs=300):Promise<IDBDatabase|undefined>{
    return this.connection??=new Promise<IDBDatabase|undefined>(resolve=>{
      let factory:IDBFactory|null|undefined;
      try{factory=this.factoryOverride===undefined?globalThis.indexedDB:this.factoryOverride;}catch{resolve(undefined);return;}
      if(!factory){resolve(undefined);return;}
      let done=false;
      const finish=(database?:IDBDatabase)=>{if(done){database?.close();return;}done=true;clearTimeout(timer);resolve(database);};
      const timer=setTimeout(()=>finish(),timeoutMs);
      try{
        const request=factory.open(this.dbName,1);
        request.onupgradeneeded=()=>{
          const database=request.result;
          if(!database.objectStoreNames.contains('chapters')){
            const store=database.createObjectStore('chapters',{keyPath:'key'});
            store.createIndex('bookId','bookId');
          }
          if(!database.objectStoreNames.contains('audio')){
            const store=database.createObjectStore('audio',{keyPath:'key'});
            store.createIndex('bookId','bookId');
            store.createIndex('chapterKey','chapterKey');
            store.createIndex('cacheKey','cacheKey');
          }
        };
        request.onerror=()=>finish();
        request.onblocked=()=>finish();
        request.onsuccess=()=>{
          request.result.onversionchange=()=>{request.result.close();this.connection=undefined;};
          finish(request.result);
        };
      }catch{finish();}
    });
  }

  private async runTx<R>(
    storeName:'chapters'|'audio',
    mode:IDBTransactionMode,
    action:(store:IDBObjectStore,done:(result:R)=>void)=>void,
    signal?:AbortSignal,
    timeoutMs=1000,
    rethrowQuota=false,
  ):Promise<R|undefined>{
    if(signal?.aborted)return undefined;
    const database=await this.open();
    if(!database||signal?.aborted)return undefined;
    return new Promise<R|undefined>((resolve,reject)=>{
      let tx:IDBTransaction|undefined,result:R|undefined,finished=false,txError:unknown;
      const finish=(value?:R,error?:unknown)=>{
        if(finished)return;
        finished=true;
        clearTimeout(timer);
        signal?.removeEventListener('abort',cancel);
        if(error&&rethrowQuota&&isQuotaError(error))reject(new OfflineQuotaError());
        else resolve(value);
      };
      const cancel=()=>{try{tx?.abort();}catch{}finish();};
      const timer=setTimeout(cancel,timeoutMs);
      signal?.addEventListener('abort',cancel,{once:true});
      if(signal?.aborted){cancel();return;}
      try{
        tx=database.transaction(storeName,mode);
        tx.oncomplete=()=>finish(result);
        tx.onerror=()=>{txError=tx?.error;finish(undefined,txError);};
        tx.onabort=()=>{finish(undefined,txError??tx?.error);};
        action(tx.objectStore(storeName),value=>{result=value;});
      }catch(error){
        txError=error;
        finish(undefined,error);
      }
    });
  }

  private async verifyLiveSource(source:AiReadingSource):Promise<boolean>{
    const [book,chapter]=await Promise.all([db.books.get(source.bookId),db.chapters.get(source.id)]);
    return book?.status==='ready'
      &&!book.hiddenChapterIds?.includes(source.id)
      &&chapter?.bookId===source.bookId
      &&chapter.revision===source.revision
      &&chapter.text===source.text;
  }

  async putChapter(
    source:AiReadingSource,
    settings:Pick<ReadingAiSettings,'systemPrompt'|'userPromptTemplate'|'addressingRules'>,
    names:{key:string;value:string}[],
    response:AiTranslateClientResponse,
    signal?:AbortSignal,
  ):Promise<boolean>{
    checkAborted(signal);
    if(!validCompletedAi(response))return false;
    const [sourceSha256,promptDigest,namesDigest]=await Promise.all([
      sha256Text(source.text),
      offlinePromptDigest(settings),
      offlineNamesDigest(source.text,names),
    ]);
    checkAborted(signal);
    if(!await this.verifyLiveSource(source))return false;
    checkAborted(signal);
    const key=offlineChapterKey(source.bookId,source.id);
    const serializedBytes=encoder.encode(JSON.stringify(response)).byteLength;
    if(serializedBytes<=0||serializedBytes>MAX_CHAPTER_BYTES)return false;
    const record:OfflineChapterRecord={
      key,
      bookId:source.bookId,
      chapterId:source.id,
      revision:source.revision,
      sourceSha256,
      model:response.model,
      promptDigest,
      namesDigest,
      createdAt:Date.now(),
      bytes:serializedBytes,
      response,
    };
    const saved=await this.runTx<boolean>('chapters','readwrite',(store,done)=>{
      const req=store.put(record);
      req.onsuccess=()=>done(true);
    },signal,5000,true);
    checkAborted(signal);
    return saved===true;
  }

  async getVisibleChapterFlags(bookId:string,chapterIds:string[],signal?:AbortSignal):Promise<Record<string,{ai:boolean;audio:boolean}>>{
    const out:Record<string,{ai:boolean;audio:boolean}>={};
    if(!bookId||!chapterIds.length)return out;
    try{
      const dbRef=await this.open();
      if(!dbRef||signal?.aborted)return out;
      await new Promise<void>(resolve=>{
        const tx=dbRef.transaction(['chapters','audio'],'readonly');
        const chStore=tx.objectStore('chapters');
        const auIndex=tx.objectStore('audio').index('chapterKey');
        for(const chapterId of chapterIds){
          const cKey=offlineChapterKey(bookId,chapterId);
          out[chapterId]={ai:false,audio:false};
          const cReq=chStore.getKey(cKey);
          cReq.onsuccess=()=>{if(cReq.result!==undefined)out[chapterId].ai=true;};
          const aReq=auIndex.getKey(cKey);
          aReq.onsuccess=()=>{if(aReq.result!==undefined)out[chapterId].audio=true;};
        }
        tx.oncomplete=()=>resolve();
        tx.onerror=()=>resolve();
        tx.onabort=()=>resolve();
      });
    }catch{/* Best-effort UI badge query */}
    return out;
  }

  async getChapterEntry(bookId:string,chapterId:string,signal?:AbortSignal):Promise<OfflineChapterRecord|undefined>{
    const key=offlineChapterKey(bookId,chapterId);
    const row=await this.runTx<unknown>('chapters','readonly',(store,done)=>{
      const req=store.get(key);
      req.onsuccess=()=>done(req.result);
    },signal,1000);
    return validChapterRecord(row)?row:undefined;
  }

  /** Reader lookup: verifies live source revision + SHA-256; intentionally survives offline Name edits. */
  async getChapterForReader(source:AiReadingSource,signal?:AbortSignal):Promise<AiTranslateClientResponse|undefined>{
    try{
      if(signal?.aborted)return undefined;
      const entry=await this.getChapterEntry(source.bookId,source.id,signal);
      if(!entry||signal?.aborted)return undefined;
      if(entry.revision!==source.revision)return undefined;
      const [sourceSha256,liveOk]=await Promise.all([sha256Text(source.text),this.verifyLiveSource(source)]);
      if(signal?.aborted||!liveOk||entry.sourceSha256!==sourceSha256)return undefined;
      return entry.response;
    }catch{
      return undefined;
    }
  }

  async updateChapterIfPresent(
    source:AiReadingSource,
    settings:Pick<ReadingAiSettings,'systemPrompt'|'userPromptTemplate'|'addressingRules'>,
    names:{key:string;value:string}[],
    response:AiTranslateClientResponse,
    signal?:AbortSignal,
  ):Promise<boolean>{
    try{
      const existing=await this.getChapterEntry(source.bookId,source.id,signal);
      if(!existing)return false;
      return await this.putChapter(source,settings,names,response,signal);
    }catch{
      return false;
    }
  }

  async putAudio(bookId:string,chapterId:string,cacheKey:string,voiceId:string,blob:Blob,signal?:AbortSignal):Promise<boolean>{
    checkAborted(signal);
    if(blob.type!=='audio/mpeg'||!blob.size||blob.size>MAX_AUDIO_BYTES)return false;
    const buffer=await blob.arrayBuffer();
    checkAborted(signal);
    if(!isMp3(new Uint8Array(buffer)))return false;
    const digest=await sha256Buffer(buffer);
    checkAborted(signal);
    const record:OfflineAudioRecord={
      key:offlineAudioKey(bookId,chapterId,cacheKey),
      bookId,
      chapterId,
      chapterKey:offlineChapterKey(bookId,chapterId),
      cacheKey,
      voiceId,
      blob,
      bytes:blob.size,
      digest,
      createdAt:Date.now(),
    };
    const saved=await this.runTx<boolean>('audio','readwrite',(store,done)=>{
      const req=store.put(record);
      req.onsuccess=()=>done(true);
    },signal,5000,true);
    checkAborted(signal);
    return saved===true;
  }

  async hasAudio(bookId:string,chapterId:string,cacheKey:string,signal?:AbortSignal):Promise<boolean>{
    const key=offlineAudioKey(bookId,chapterId,cacheKey);
    const row=await this.runTx<unknown>('audio','readonly',(store,done)=>{
      const req=store.get(key);
      req.onsuccess=()=>done(req.result);
    },signal,600);
    if(!validAudioRecordMeta(row))return false;
    try{
      const buffer=await row.blob.arrayBuffer();
      return !signal?.aborted&&isMp3(new Uint8Array(buffer))&&await sha256Buffer(buffer)===row.digest;
    }catch{
      return false;
    }
  }

  /** Player lookup by exact TTS cacheKey; verifies MP3 header and SHA-256. */
  async getAudioByCacheKey(cacheKey:string,signal?:AbortSignal):Promise<{blob:Blob;duration?:number}|undefined>{
    try{
      if(signal?.aborted)return undefined;
      const row=await this.runTx<unknown>('audio','readonly',(store,done)=>{
        const req=store.index('cacheKey').get(cacheKey);
        req.onsuccess=()=>done(req.result);
      },signal,300);
      if(!validAudioRecordMeta(row)||signal?.aborted)return undefined;
      const buffer=await row.blob.arrayBuffer();
      if(signal?.aborted)return undefined;
      if(!isMp3(new Uint8Array(buffer))||await sha256Buffer(buffer)!==row.digest){
        await this.deleteAudioByKey(row.key,row.digest);
        return undefined;
      }
      return {blob:row.blob,...(typeof row.duration==='number'&&Number.isFinite(row.duration)&&row.duration>0?{duration:row.duration}:{})};
    }catch{
      return undefined;
    }
  }

  private async deleteAudioByKey(key:string,expectedDigest:string):Promise<void>{
    await this.runTx<boolean>('audio','readwrite',(store,done)=>{
      const req=store.get(key);
      req.onsuccess=()=>{
        const row=req.result as OfflineAudioRecord|undefined;
        if(row?.digest===expectedDigest)store.delete(key);
        done(true);
      };
    },undefined,600);
  }

  async invalidateAudio(cacheKey:string,blob:Blob):Promise<void>{
    try{
      const expected=await sha256Buffer(await blob.arrayBuffer());
      await this.runTx<boolean>('audio','readwrite',(store,done)=>{
        const cursorReq=store.index('cacheKey').openCursor(IDBKeyRange.only(cacheKey));
        cursorReq.onsuccess=()=>{
          const cursor=cursorReq.result;
          if(!cursor){done(true);return;}
          const row=cursor.value as OfflineAudioRecord|undefined;
          if(row?.digest===expected)cursor.delete();
          cursor.continue();
        };
      },undefined,600);
    }catch{/* Best effort invalidation. */}
  }

  async getBookSummary(bookId:string):Promise<BookOfflineSummary>{
    const empty:BookOfflineSummary={chapterCount:0,chapterIds:[],chapterBytes:0,audioChunkCount:0,audioChapterCount:0,audioBytes:0,models:[]};
    try{
      const chapters=await this.runTx<unknown[]>('chapters','readonly',(store,done)=>{
        const req=store.index('bookId').getAll(IDBKeyRange.only(bookId));
        req.onsuccess=()=>done(req.result);
      },undefined,1500)??[];
      const audio=await this.runTx<unknown[]>('audio','readonly',(store,done)=>{
        const req=store.index('bookId').getAll(IDBKeyRange.only(bookId));
        req.onsuccess=()=>done(req.result);
      },undefined,2000)??[];
      const chapterIds:string[]=[];
      const models=new Set<string>();
      let chapterBytes=0;
      for(const row of chapters){
        if(!validChapterRecord(row))continue;
        chapterIds.push(row.chapterId);
        chapterBytes+=row.bytes;
        models.add(row.model);
      }
      const audioChapters=new Set<string>();
      let audioChunkCount=0,audioBytes=0;
      for(const row of audio){
        if(!validAudioRecordMeta(row))continue;
        audioChunkCount++;
        audioBytes+=row.bytes;
        audioChapters.add(row.chapterId);
      }
      return {chapterCount:chapterIds.length,chapterIds,chapterBytes,audioChunkCount,audioChapterCount:audioChapters.size,audioBytes,models:[...models]};
    }catch{
      return empty;
    }
  }

  async clearBookAudio(bookId:string):Promise<void>{
    try{
      await this.runTx<boolean>('audio','readwrite',(store,done)=>{
        const req=store.index('bookId').openKeyCursor(IDBKeyRange.only(bookId));
        req.onsuccess=()=>{
          const cursor=req.result;
          if(!cursor){done(true);return;}
          store.delete(cursor.primaryKey);
          cursor.continue();
        };
      },undefined,5000);
    }catch{/* Optional cleanup. */}
  }

  async clearBook(bookId:string):Promise<void>{
    try{
      await this.runTx<boolean>('chapters','readwrite',(store,done)=>{
        const req=store.index('bookId').openKeyCursor(IDBKeyRange.only(bookId));
        req.onsuccess=()=>{
          const cursor=req.result;
          if(!cursor){done(true);return;}
          store.delete(cursor.primaryKey);
          cursor.continue();
        };
      },undefined,5000);
    }catch{/* Optional cleanup. */}
    await this.clearBookAudio(bookId);
  }

  async deleteDatabase():Promise<void>{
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

export const offlinePreloadStore=new OfflinePreloadStore();

export async function estimateOfflineStorage():Promise<{usage:number;quota:number;available:number}|undefined>{
  try{
    if(typeof navigator==='undefined'||!navigator.storage?.estimate)return undefined;
    const est=await navigator.storage.estimate();
    const usage=typeof est.usage==='number'&&Number.isFinite(est.usage)?est.usage:0;
    const quota=typeof est.quota==='number'&&Number.isFinite(est.quota)?est.quota:0;
    if(quota<=0)return undefined;
    return {usage,quota,available:Math.max(0,quota-usage)};
  }catch{
    return undefined;
  }
}
