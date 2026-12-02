import {db} from '../../../core/db';
import type {Token,ConvertOptions} from './language';
import type {DictionaryStats} from './dictionary-reader';
import {readConvertNames} from './convert-names';
import {convertCache,convertCacheKey,effectiveConvertOptions} from './convert-cache';
import {chooseBackendMessage,convertBackend,convertAndLookupOnServer,convertOnServer,lookupOnServer} from './convert-server-client';
import {readLocalVietphrase} from './local-vietphrase';
import {isAndroidApp} from '../../../core/runtime-origin';
import {installBundledDictionaries} from '../../sync-cloud/services/install-bundled-dictionaries';

type Priority='high'|'low';
interface QueueItem {
  priority:Priority;
  signal?:AbortSignal;
  run:()=>Promise<unknown>;
  resolve:(value:unknown)=>void;
  reject:(reason:unknown)=>void;
}

let epoch=0;
let worker:Worker|undefined;
let baseSignature='';
let loadedOverridesKey='';
let sequence=0;
let onStatus:(message:string)=>void=()=>{};
let stats:DictionaryStats[]=[];
let bundledReady:Promise<number>|undefined;
const pending=new Map<number,(error:Error)=>void>();

// Two-lane priority queue so active Reader chapters always preempt title/prefetch jobs.
const highQueue:QueueItem[]=[];
const lowQueue:QueueItem[]=[];
let draining=false;

// In-memory LRU cache for sub-millisecond hits across chapter switches & N+1 prefetches.
const MAX_RAM_ENTRIES=32;
const ramCache=new Map<string,{text:string;tokens:Token[]}>();

// Smooth status reporting: never flash % for fast loads (<700ms) or silent background warm-ups.
const STATUS_DELAY_MS=700;
const STATUS_THROTTLE_MS=350;
let statusDelayTimer:ReturnType<typeof setTimeout>|undefined;
let statusVisible=false;
let statusLastEmit=0;
let statusLatest='';
let activeSilentRequests=0;

function clearStatusSmoothing(){
  if(statusDelayTimer!==undefined){clearTimeout(statusDelayTimer);statusDelayTimer=undefined;}
  statusVisible=false;
  statusLatest='';
  statusLastEmit=0;
  onStatus('');
}

function reportProgress(message:string,silent:boolean){
  if(silent)return;
  statusLatest=message;
  const now=Date.now();
  if(statusVisible){
    if(now-statusLastEmit>=STATUS_THROTTLE_MS){
      statusLastEmit=now;
      onStatus(statusLatest);
    }
    return;
  }
  if(statusDelayTimer===undefined){
    statusDelayTimer=setTimeout(()=>{
      statusDelayTimer=undefined;
      if(!statusLatest)return;
      statusVisible=true;
      statusLastEmit=Date.now();
      onStatus(statusLatest);
    },STATUS_DELAY_MS);
  }
}

function ramGet(key:string,text:string):Token[]|undefined{
  const entry=ramCache.get(key);
  if(!entry||entry.text!==text)return undefined;
  ramCache.delete(key);
  ramCache.set(key,entry);
  return entry.tokens;
}

function ramSet(key:string,text:string,tokens:Token[]){
  if(ramCache.has(key))ramCache.delete(key);
  ramCache.set(key,{text,tokens});
  while(ramCache.size>MAX_RAM_ENTRIES){
    const oldest=ramCache.keys().next().value;
    if(oldest===undefined)break;
    ramCache.delete(oldest);
  }
}

function abortError(){
  return new DOMException('Đã hủy tác vụ Convert.', 'AbortError');
}

function drainQueue(){
  if(draining)return;
  draining=true;
  const step=()=>{
    while(highQueue.length||lowQueue.length){
      const next=highQueue.length?highQueue.shift()!:lowQueue.shift()!;
      if(next.signal?.aborted){
        next.reject(abortError());
        continue;
      }
      void next.run().then(next.resolve,next.reject).finally(()=>{
        if(highQueue.length||lowQueue.length)step();
        else draining=false;
      });
      return;
    }
    draining=false;
  };
  step();
}

function enqueue<T>(priority:Priority,run:()=>Promise<T>,signal?:AbortSignal):Promise<T>{
  if(signal?.aborted)return Promise.reject(abortError());
  return new Promise<T>((resolve,reject)=>{
    const item:QueueItem={priority,signal,run,resolve:resolve as (value:unknown)=>void,reject};
    if(signal){
      const onAbort=()=>{
        const list=priority==='high'?highQueue:lowQueue;
        const idx=list.indexOf(item);
        if(idx>=0){
          list.splice(idx,1);
          reject(abortError());
        }
      };
      signal.addEventListener('abort',onAbort,{once:true});
    }
    (priority==='high'?highQueue:lowQueue).push(item);
    drainQueue();
  });
}

export function setLanguageStatus(fn:(message:string)=>void){onStatus=fn;}
export function resetLanguage(){
  epoch++;
  ramCache.clear();
  for(const cancel of [...pending.values()])cancel(new Error('Từ điển đã thay đổi. Hãy Convert lại.'));
  worker?.terminate();worker=undefined;baseSignature='';loadedOverridesKey='';bundledReady=undefined;stats=[];
  clearStatusSmoothing();
}
async function request(type:string,data:Record<string,unknown>,silent=false):Promise<unknown> {
  if(convertBackend()!=='local')throw new Error('Đích Convert đã thay đổi.');
  worker??=new Worker(new URL('../../../workers/language.worker.ts',import.meta.url),{type:'module'});const w=worker;const id=++sequence;
  if(silent)activeSilentRequests++;
  return new Promise((resolve,reject)=>{
    let timeout:ReturnType<typeof setTimeout>;
    const clean=()=>{
      clearTimeout(timeout);
      pending.delete(id);
      w.removeEventListener('message',message);
      w.removeEventListener('error',error);
      if(silent)activeSilentRequests=Math.max(0,activeSilentRequests-1);
    };
    const error=()=>{clean();resetLanguage();reject(new Error('Worker ngôn ngữ không phản hồi. Thử lại hoặc dùng từ điển nhỏ hơn.'));};
    const tick=()=>{clearTimeout(timeout);timeout=setTimeout(error,60000);};
    const message=(e:MessageEvent)=>{
      if(e.data.id!==id)return;
      tick();
      if(e.data.type==='progress'){
        reportProgress(`${e.data.message} · ${e.data.percent}%`,silent);
      }else{
        clean();
        if(!silent)clearStatusSmoothing();
        e.data.type==='error'?reject(new Error(e.data.message)):resolve(e.data.result);
      }
    };
    pending.set(id,e=>{clean();reject(e);});
    tick();w.addEventListener('message',message);w.addEventListener('error',error);
    try{w.postMessage({id,type,...data});}catch(e){clean();reject(e);}
  });
}
function checkEpoch(expected:number){if(expected!==epoch)throw new Error('Từ điển đã thay đổi. Hãy Convert lại.');}
async function localDictionarySnapshot(includeOverrides=true,silent=false){
  if(isAndroidApp)await (bundledReady??=installBundledDictionaries(msg=>reportProgress(msg,silent)).catch(error=>{bundledReady=undefined;throw error;}));
  const [files,overrides]=await Promise.all([db.dictionaries.toArray(),includeOverrides?readLocalVietphrase():undefined]);
  const baseIdentities:unknown[] = files.map(f=>[f.kind,f.sha256,f.updatedAt,f.blob.size]);
  const baseSig=JSON.stringify(baseIdentities);
  const overridesKey=overrides?.revision??'';
  const identities=overridesKey?[...baseIdentities,{localVietphrase:overridesKey}]:baseIdentities;
  return {files,overrides:overrides?.entries??[],baseSig,overridesKey,dictionarySignature:JSON.stringify(identities)};
}
export async function localDictionarySignature(){
  return (await localDictionarySnapshot()).dictionarySignature;
}
async function ensureLoaded(expected:number,includeOverrides=true,silent=false){
  checkEpoch(expected);
  const {files,overrides,baseSig,overridesKey,dictionarySignature}=await localDictionarySnapshot(includeOverrides,silent);
  checkEpoch(expected);
  if(baseSignature!==baseSig||!worker){
    try{
      stats=await request('load',{files,overrides},silent) as DictionaryStats[];
      checkEpoch(expected);
      baseSignature=baseSig;
      loadedOverridesKey=overridesKey;
    }catch(e){if(expected===epoch)resetLanguage();throw e;}
  }else if(loadedOverridesKey!==overridesKey){
    try{
      await request('setOverrides',{overrides},silent);
      checkEpoch(expected);
      loadedOverridesKey=overridesKey;
    }catch(e){if(expected===epoch)resetLanguage();throw e;}
  }
  return dictionarySignature;
}
export function loadDictionaries():Promise<DictionaryStats[]> {
  const expected=epoch;
  return enqueue('high',async()=>{await ensureLoaded(expected);checkEpoch(expected);return stats;});
}
/** Silently warm-load the local language worker during app idle so chapter opens hit hot RAM. */
export function warmupLanguageWorker():void {
  if(convertBackend()!=='local'||(worker&&baseSignature)||activeSilentRequests>0)return;
  const expected=epoch;
  void db.dictionaries.count().then(count=>{
    if(!count||expected!==epoch||convertBackend()!=='local'||(worker&&baseSignature))return;
    return enqueue('low',async()=>{
      if(expected!==epoch||convertBackend()!=='local'||(worker&&baseSignature))return;
      await ensureLoaded(expected,true,true);
    });
  }).catch(()=>{});
}
async function conversionSnapshot(expected:number,includeOverrides:boolean,silent=false){
  checkEpoch(expected);const [dictionarySignature,saved]=await Promise.all([localDictionarySnapshot(includeOverrides,silent).then(row=>row.dictionarySignature),readConvertNames()]);checkEpoch(expected);
  return {saved,dictionarySignature,identity:JSON.stringify([dictionarySignature,saved])};
}
async function serverConversion<T>(names:{key:string;value:string}[],run:(scoped:{key:string;value:string}[])=>Promise<T>,signal?:AbortSignal){
  const expected=epoch;
  const bookNames=names.map(({key,value})=>({key,value}));
  const saved=await readConvertNames();
  signal?.throwIfAborted();
  checkEpoch(expected);
  if(convertBackend()!=='server')throw new Error('Đích Convert đã thay đổi. Hãy thử lại.');
  const result=await run([...saved,...bookNames]);
  checkEpoch(expected);
  if(convertBackend()!=='server'||JSON.stringify(saved)!==JSON.stringify(await readConvertNames()))
    throw new Error('Đích Convert hoặc Name đã thay đổi. Hãy thử lại.');
  return result;
}
export async function convert(text:string,names:{key:string;value:string}[],options?:ConvertOptions,signal?:AbortSignal):Promise<Token[]> {
  const backend=convertBackend();
  if(backend==='local')return convertLocal(text,names,options,true,true,signal,'high');
  if(backend==='unset')throw new Error(chooseBackendMessage);
  return serverConversion(names,scoped=>convertOnServer(text,scoped,effectiveConvertOptions(options),signal),signal);
}
export async function convertAndLookup(source:string,names:{key:string;value:string}[],signal:AbortSignal):Promise<readonly [LanguageLookup,Token[]]>{
  const options={standardizePunctuation:true,capitalize:false};
  const backend=convertBackend();
  if(backend==='unset')throw new Error(chooseBackendMessage);
  if(backend==='server')
    return serverConversion(names,scoped=>convertAndLookupOnServer(source,scoped,effectiveConvertOptions(options),signal),signal);
  const expected=epoch;
  const initial=await localDictionarySignature();
  checkEpoch(expected);
  if(convertBackend()!=='local')throw new Error('Đích Convert đã thay đổi.');
  const result=await Promise.all([lookup(source),convertLocal(source,names,options,true,true,signal,'high')]);
  const current=await localDictionarySignature();
  checkEpoch(expected);
  if(initial!==current||convertBackend()!=='local')throw new Error('Từ điển đã thay đổi. Hãy thử lại.');
  return result;
}
export function convertTemporary(text:string,names:{key:string;value:string}[],options:ConvertOptions):Promise<Token[]> {
  const backend=convertBackend();
  if(backend==='server')return convertOnServer(text,names,effectiveConvertOptions(options));
  return convertLocal(text,names,options,true,false);
}
export function convertTitleLocal(text:string,names:{key:string;value:string}[],options?:ConvertOptions,signal?:AbortSignal):Promise<Token[]> {
  return convertLocal(text,names,options,true,true,signal,'low');
}
export function prefetchConvert(text:string,names:{key:string;value:string}[],options?:ConvertOptions,signal?:AbortSignal):Promise<Token[]> {
  return convertLocal(text,names,options,true,true,signal,'low',true);
}
export async function convertLocal(
  text:string,
  names:{key:string;value:string}[],
  options?:ConvertOptions,
  includeOverrides=true,
  persistCache=true,
  signal?:AbortSignal,
  priority:Priority='high',
  silent=false,
):Promise<Token[]> {
  if(convertBackend()!=='local')throw new Error('Đích Convert đã thay đổi.');
  signal?.throwIfAborted();
  const expected=epoch,bookNames=names.map(n=>({key:n.key,value:n.value})),effectiveOptions=effectiveConvertOptions(options);
  if(persistCache){
    const initial=await conversionSnapshot(expected,includeOverrides,silent);
    signal?.throwIfAborted();
    const initialKey=await convertCacheKey({text,options:effectiveOptions,globalNames:initial.saved,bookNames,dictionarySignature:initial.dictionarySignature});
    checkEpoch(expected);
    signal?.throwIfAborted();
    if(initialKey){
      const ramKey=`${expected}\0${initialKey}`;
      const ramHit=ramGet(ramKey,text);
      if(ramHit){
        const current=await conversionSnapshot(expected,includeOverrides,silent);
        if(current.identity===initial.identity)return ramHit;
      }
      const cached=await convertCache.get(initialKey,text);checkEpoch(expected);
      signal?.throwIfAborted();
      if(cached){
        const current=await conversionSnapshot(expected,includeOverrides,silent);
        if(current.identity===initial.identity){
          ramSet(ramKey,text,cached);
          return cached;
        }
      }
    }
  }
  // A hit returns before the startup warm-load queue. A miss retains the
  // serial worker protocol, including reset/cancellation checks.
  return enqueue(priority,async()=>{
    signal?.throwIfAborted();
    const snapshot=await conversionSnapshot(expected,includeOverrides,silent);
    signal?.throwIfAborted();
    const workerSignature=await ensureLoaded(expected,includeOverrides,silent);checkEpoch(expected);
    if(workerSignature!==snapshot.dictionarySignature)throw new Error('Từ điển hoặc Name đã thay đổi. Hãy Convert lại.');
    const loaded=await conversionSnapshot(expected,includeOverrides,silent);if(loaded.identity!==snapshot.identity)throw new Error('Từ điển hoặc Name đã thay đổi. Hãy Convert lại.');
    signal?.throwIfAborted();
    const tokens=await request('convert',{text,names:[...snapshot.saved,...bookNames],options:effectiveOptions},silent) as Token[];checkEpoch(expected);
    const current=await conversionSnapshot(expected,includeOverrides,silent);if(current.identity!==snapshot.identity)throw new Error('Từ điển hoặc Name đã thay đổi. Hãy Convert lại.');
    if(!persistCache)return tokens;
    const key=await convertCacheKey({text,options:effectiveOptions,globalNames:snapshot.saved,bookNames,dictionarySignature:snapshot.dictionarySignature});checkEpoch(expected);
    const beforeWrite=await conversionSnapshot(expected,includeOverrides,silent);if(beforeWrite.identity!==snapshot.identity)throw new Error('Từ điển hoặc Name đã thay đổi. Hãy Convert lại.');
    await convertCache.put(key,text,tokens);checkEpoch(expected);
    const afterWrite=await conversionSnapshot(expected,includeOverrides,silent);if(afterWrite.identity!==snapshot.identity)throw new Error('Từ điển hoặc Name đã thay đổi. Hãy Convert lại.');
    if(key)ramSet(`${expected}\0${key}`,text,tokens);
    return tokens;
  },signal);
}
export interface LanguageLookup {meanings:string[];hanviet:string;english?:string[];names?:string[];baseMeanings?:string[]}
export function lookup(source:string):Promise<LanguageLookup> {
  const backend=convertBackend();
  if(backend==='unset')return Promise.reject(new Error(chooseBackendMessage));
  if(backend==='server')return lookupOnServer(source);
  const expected=epoch;
  return enqueue('high',async()=>{
    const initial=await ensureLoaded(expected);
    const result=await request('lookup',{source}) as LanguageLookup;
    const current=await localDictionarySignature();
    checkEpoch(expected);
    if(initial!==current)throw new Error('Từ điển đã thay đổi. Hãy thử lại.');
    return result;
  });
}
