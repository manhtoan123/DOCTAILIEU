import {syncOrigin,apiUrl} from '../../../core/runtime-origin';
import {ORIGINAL_SINGLE_REQUEST_BYTES,ORIGINAL_PART_BYTES,originalPartCount,originalPartBytes,originalCompletionDeadlineMs,prefersOriginalMultipart} from '../../import-export/services/original-parts';
import Dexie from 'dexie';
import {db} from '../../../core/db';
import {createStreamingSha256,hashBlob} from '../../import-export/services/backup';
import {getCloudDeviceToken} from './cloud-device';
import {sanitizeSourceFilename} from '../../library/services/title-resolver';
import {InvalidOriginalDescriptor,isTxtOriginalEncoding,originalByteLimit,parseOriginalDescriptor,type OriginalDescriptor} from './cloud-original-schema';
import type {SourceFile} from '../../../core/domain';
import {originalRevisionKey,matchesOriginalRevision,pendingOriginalSources} from './original-sync-index';
import {resolveSourceData,sharedEpubBlob} from '../../import-export/services/source-data';

import {CloudRequestError,isTemporaryCloudStatus,retryAfterMs} from './cloud-sync-status';

export interface CloudOriginal {descriptor:OriginalDescriptor;state:'pending'|'ready';updatedAt:number}
export interface DownloadedOriginal {blob:Blob;descriptor:OriginalDescriptor}
export type CloudTransferStatus=(message:string,progress?:{confirmedBytes:number;totalBytes:number})=>void;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const JSON_LIMIT=2*1024*1024;
type Context={token:string|undefined;origin:string};
let queue:Promise<unknown>=Promise.resolve();
const responseSignals=new WeakMap<Response,AbortSignal>();
const responseCancellation=new WeakMap<Response,AbortSignal>();
class OriginalTimeoutError extends CloudRequestError {constructor(){super('Tải file gốc quá thời gian. Hãy thử lại.','temporary');}}
const error=()=>new Error('Dữ liệu file gốc cloud không hợp lệ.');
function validateId(id:string){if(!UUID.test(id))throw error();}
function rootPath(bookId:string){validateId(bookId);return `/api/cloud/books/${bookId}/originals`;}
function sourcePath(bookId:string,sourceId:string){validateId(sourceId);return `${rootPath(bookId)}/${sourceId}`;}
function deletedKey(context:Context,bookId:string){return `cloud-deleted:${context.origin}:${bookId}`;}
function ackKey(context:Context,bookId:string,descriptor:OriginalDescriptor){return `cloud-original-uploaded:${context.origin}:${bookId}:${descriptor.sourceId}:${descriptor.sha256}`;}
async function context():Promise<Context>{return {token:await getCloudDeviceToken(),origin:syncOrigin()};}
async function checkContext(captured:Context){if(syncOrigin()!==captured.origin||await getCloudDeviceToken()!==captured.token)throw new Error('Kết nối kho đã thay đổi. Hãy thử lại.');}
function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))throw error();return value as Record<string,unknown>;}
function exact(row:Record<string,unknown>,keys:string[]){if(Object.keys(row).length!==keys.length||Object.keys(row).some(key=>!keys.includes(key)))throw error();}
function state(value:unknown):'pending'|'ready'{if(value!=='pending'&&value!=='ready')throw error();return value;}
function same(a:OriginalDescriptor,b:OriginalDescriptor){return JSON.stringify(a)===JSON.stringify(b);}
function descriptor(source:SourceFile){
  // Use the available Blob's length on the wire. Upload and ACK independently
  // verify the stored SHA before accepting that Blob as this source.
  const bytes=source.dataStatus==='missing'||!source.blob.size?source.bytes:source.blob.size;
  const original={version:1,sourceId:source.id,name:source.name,relativePath:source.relativePath,encoding:source.encoding,sha256:source.sha256,bytes,...(source.sharedEpub?{sharedEpub:true}:{})};
  try{return parseOriginalDescriptor(original);}
  catch(error){
    if(!(error instanceof InvalidOriginalDescriptor)||!['name','relativePath'].includes(error.field))throw error;
    const legacyName=typeof original.name==='string'?original.name:'';
    const name=sanitizeSourceFilename(legacyName.replace(/[\u0080-\u009f\uD800-\uDFFF]/gu,'_'),original.encoding);
    return parseOriginalDescriptor({...original,name,relativePath:name});
  }
}

async function request(path:string,init:RequestInit|undefined,captured:Context,deadlineMs=120_000){
  await checkContext(captured);const headers=new Headers(init?.headers);if(captured.token)headers.set('Authorization',`Bearer ${captured.token}`);
  let response:Response;const timeout=AbortSignal.timeout(deadlineMs),signal=init?.signal?AbortSignal.any([init.signal,timeout]):timeout;
  try{response=await fetch(apiUrl(path),{...init,headers,credentials:'same-origin',redirect:'error',signal});}catch{init?.signal?.throwIfAborted();if(signal.aborted)throw new OriginalTimeoutError();throw new CloudRequestError('Không tải được file gốc. Hãy thử lại.','temporary');}
  responseSignals.set(response,signal);if(init?.signal)responseCancellation.set(response,init.signal);
  try{
    await checkContext(captured);
    if(!response.ok){
      const status=response.status,delay=retryAfterMs(response.headers.get('Retry-After'));
      if(status===401||status===403)throw new CloudRequestError('Kết nối kho đã hết hiệu lực.','access');
      if(status===409){
        const value=await json(response,captured).catch(()=>undefined);
        const code=(value as {error?:unknown}|undefined)?.error;
        if(code==='original_completing'||code==='original_already_ready'||code==='original_part_changed'){
          const wait=delay>0?` Thử lại sau khoảng ${Math.ceil(delay/1000)} giây.`:'';
          throw new CloudRequestError(`Kho đang hoàn tất tệp gốc.${wait}`,'temporary',delay);
        }
        if(code==='original_count_exceeded')throw new CloudRequestError('Truyện đã đạt giới hạn tệp gốc trên Kho chung.','blocked');
        throw new CloudRequestError('File gốc cloud khác bản trên thiết bị.','conflict');
      }
      if(status===410)throw new CloudRequestError('Truyện đã bị xóa khỏi kho.','blocked');
      if(status===507)throw new CloudRequestError('Kho đã đạt giới hạn lưu trữ.','blocked');
      if(status===503){
        const value=await json(response,captured).catch(()=>undefined);
        const code=(value as {error?:unknown}|undefined)?.error;
        if(code==='cloud_read_limit'||code==='storage_migration_required'||code==='parts_migration_required'||code==='cloud_not_configured'||code==='cloud_auth_unavailable'){
          throw new CloudRequestError('Kho file gốc chưa sẵn sàng.','blocked');
        }
      }
      throw new CloudRequestError(`Kho báo lỗi ${status} khi đồng bộ file gốc.`,isTemporaryCloudStatus(status)?'temporary':'blocked',delay);
    }
  }
  catch(cause){await response.body?.cancel().catch(()=>{});throw cause;}return response;
}
function read(response:Response,reader:ReadableStreamDefaultReader<Uint8Array>):Promise<ReadableStreamReadResult<Uint8Array>>{
  const signal=responseSignals.get(response)!,external=responseCancellation.get(response);if(signal.aborted)return Promise.reject(external?.aborted?external.reason:new OriginalTimeoutError());
  return new Promise((resolve,reject)=>{
    const abort=()=>{signal.removeEventListener('abort',abort);reject(external?.aborted?external.reason:new OriginalTimeoutError());};
    signal.addEventListener('abort',abort,{once:true});
    reader.read().then(value=>{signal.removeEventListener('abort',abort);resolve(value);},()=>{
      signal.removeEventListener('abort',abort);
      reject(new CloudRequestError('Mất kết nối khi đọc xác nhận tệp gốc.','temporary'));
    });
  });
}
async function json(response:Response,captured:Context):Promise<unknown>{
  const length=response.headers.get('Content-Length');
  if(response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!=='application/json'||(length!==null&&(!/^\d+$/.test(length)||Number(length)>JSON_LIMIT))){await response.body?.cancel().catch(()=>{});throw error();}
  if(!response.body)throw error();const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let bytes=0,result='';
  try{while(true){const next=await read(response,reader);if(next.done)break;bytes+=next.value.length;if(bytes>JSON_LIMIT)throw error();result+=decoder.decode(next.value,{stream:true});}result+=decoder.decode();if(length!==null&&bytes!==Number(length))throw error();await checkContext(captured);return JSON.parse(result);}
  catch(cause){responseCancellation.get(response)?.throwIfAborted();if(cause instanceof CloudRequestError)throw cause;throw error();}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
function parseList(value:unknown):CloudOriginal[]{const row=object(value);exact(row,['originals']);if(!Array.isArray(row.originals)||row.originals.length>100)throw error();const seen=new Set<string>();return row.originals.map(value=>{const item=object(value);exact(item,['descriptor','state','updatedAt']);const original=parseOriginalDescriptor(item.descriptor);if(seen.has(original.sourceId)||!Number.isSafeInteger(item.updatedAt)||Number(item.updatedAt)<0)throw error();seen.add(original.sourceId);return {descriptor:original,state:state(item.state),updatedAt:Number(item.updatedAt)};});}
async function list(bookId:string,captured:Context,signal?:AbortSignal){return parseList(await json(await request(rootPath(bookId),signal?{signal}:undefined,captured),captured));}
export async function listBookOriginals(bookId:string):Promise<CloudOriginal[]>{return list(bookId,await context());}

async function checkLocal(bookId:string,expected:OriginalDescriptor,captured:Context){
  await checkContext(captured);const book=await db.books.get(bookId),source=await db.sources.get(expected.sourceId);
  const bytes=source?.sharedEpub?(await sharedEpubBlob(source.sha256,source.bytes))?.size:source?.blob.size;
  if(!book||book.status!=='ready'||!source||source.bookId!==bookId||source.dataStatus==='missing'||bytes!==expected.bytes||!same(descriptor(source),expected)||await db.settings.get(deletedKey(captured,bookId)))throw new Error('File gốc trên thiết bị đã thay đổi hoặc bị xóa.');
}
async function acknowledge(bookId:string,expected:OriginalDescriptor,captured:Context){
  // Metadata alone cannot identify a same-size Blob replacement. Keep native
  // source/settings locks through a fresh byte digest and the final ACK write.
  // Native abort can settle rollback while waitFor still awaits an external
  // promise: race the transaction's abort event so callers/queue never hang.
  let rejectAbort!:(cause:Error)=>void;
  const aborted=new Promise<never>((_,reject)=>{rejectAbort=reject;});
  const publication=db.transaction('rw',[db.books,db.sources,db.settings],async()=>{
    const transaction=Dexie.currentTransaction!;
    transaction.on('abort',()=>rejectAbort(new Error('Đã hủy lưu trạng thái file gốc.')));
    await checkLocal(bookId,expected,captured);
    if(!(await db.sources.get(expected.sourceId))?.syncRevision)await db.sources.update(expected.sourceId,{syncRevision:crypto.randomUUID()});
    const current=await db.sources.get(expected.sourceId);
    // Equivalent to waitFor(function): installed runtime supports that form,
    // but its typings only declare PromiseLike/value. Explicit ignoreTransaction
    // keeps hash promises outside Dexie's zone while waitFor retains the locks.
    if(!current||!current.sharedEpub&&await Dexie.waitFor(Dexie.ignoreTransaction(()=>hashBlob(current.blob)))!==expected.sha256)throw new Error('File gốc trên thiết bị đã thay đổi.');
    await checkLocal(bookId,expected,captured);
    await db.settings.put({key:ackKey(captured,bookId,expected),value:{descriptor:expected,uploadedAt:Date.now()}});
    if(current.syncRevision)await db.settings.put({key:originalRevisionKey(captured.origin,expected.sourceId),value:{bookId,revision:current.syncRevision}});
  });
  await Promise.race([publication,aborted]);
}
/** Sequential original upload; large EPUB retries resume verified parts. Sources remain immutable. */
export function syncBookOriginals(bookId:string,onStatus:CloudTransferStatus=()=>{},pendingOnly=false,onSaved:()=>void=()=>{},expectedContext?:{token:string|undefined;multipart?:boolean}):Promise<number>{
  const operation=async()=>{
    validateId(bookId);const captured=await context();
    if(expectedContext&&captured.token!==expectedContext.token)throw new CloudRequestError('Kết nối kho cloud đã thay đổi.','access');
    const book=await db.books.get(bookId);if(!book||book.status!=='ready'||await db.settings.get(deletedKey(captured,bookId)))throw new Error('Truyện chưa sẵn sàng lưu file gốc.');
    const sourceIds=pendingOnly?(await pendingOriginalSources(new Set([bookId]),captured.origin)).get(bookId)||[]:undefined;
    let sources=sourceIds?(await db.sources.bulkGet(sourceIds)).filter((source):source is SourceFile=>!!source):await db.sources.where('bookId').equals(bookId).toArray();
    if(pendingOnly){
      const receipts=await db.settings.bulkGet(sources.map(source=>originalRevisionKey(captured.origin,source.id)));
      sources=sources.filter((source,index)=>source.dataStatus!=='missing'&&(source.sharedEpub||source.blob.size>0)&&!matchesOriginalRevision(receipts[index]?.value,bookId,source.syncRevision));
      if(!sources.length){await checkContext(captured);return 0;}
    }
    const remote=await list(bookId,captured);let completed=0;
    for(const candidate of sources){
      const source=await resolveSourceData(candidate);
      if(source.dataStatus==='missing'||source.blob.size===0)continue;
      let expected:OriginalDescriptor;
      try{expected=descriptor(source);}catch(error){
        if(!(error instanceof InvalidOriginalDescriptor))throw error;
        if(error.field==='bytes'&&source.blob.size>originalByteLimit(source.encoding)){
          const limit=isTxtOriginalEncoding(source.encoding)?'dung lượng lưu tạm tối đa của Kho chung':`giới hạn của định dạng ${source.encoding}`;
          throw new Error(`Tệp gốc có ${source.blob.size.toLocaleString('vi')} byte, vượt ${limit} (${originalByteLimit(source.encoding).toLocaleString('vi')} byte). File trên thiết bị vẫn được giữ.`);
        }
        const reasons={structure:'Cấu trúc thông tin file',sourceId:'ID file',name:'Tên file',relativePath:'Đường dẫn tương đối',encoding:'Định dạng file',sha256:'Mã SHA-256',bytes:'Kích thước khai báo'};
        throw new Error(`${reasons[error.field]} gốc không hợp lệ. File trên thiết bị vẫn được giữ.`);
      }
      if(!source.sharedEpub&&await hashBlob(source.blob)!==expected.sha256)throw new Error('Mã kiểm tra SHA-256 (checksum) của file gốc trên thiết bị không khớp.');
      await checkLocal(bookId,expected,captured);
      const found=remote.find(item=>item.descriptor.sourceId===expected.sourceId);if(found&&!same(found.descriptor,expected))throw new CloudRequestError('File gốc cloud khác bản trên thiết bị.','conflict');
      if(found?.state!=='ready'){
        onStatus(`Lưu file gốc: ${expected.name}`);
        const reservation=object(await json(await request(sourcePath(bookId,source.id),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(expected)},captured),captured));exact(reservation,['descriptor','state']);if(!same(parseOriginalDescriptor(reservation.descriptor),expected))throw error();
        if(state(reservation.state)!=='ready'){
          if(source.sharedEpub&&await hashBlob(source.blob)!==expected.sha256)throw new Error('Mã kiểm tra SHA-256 của EPUB dùng chung không khớp.');
          await checkLocal(bookId,expected,captured);
          let result:Record<string,unknown>;
          const useMultipart=expectedContext?.multipart===true&&prefersOriginalMultipart(expected.bytes,expected.encoding);
          if(useMultipart||expected.bytes>ORIGINAL_SINGLE_REQUEST_BYTES){
            const root=sourcePath(bookId,source.id);
            let multipart=false;
            if(useMultipart){
              const session=object(await json(await request(`${root}/multipart`,{method:'POST'},captured),captured));
              if(session.legacy===true)exact(session,['legacy']);
              else{
                exact(session,['expiresAt']);
                if(!Number.isSafeInteger(session.expiresAt))throw error();
                multipart=true;
              }
            }
            const partsPath=`${root}/${multipart?'multipart':'parts'}`;
            const manifest=object(await json(await request(partsPath,undefined,captured),captured));
            exact(manifest,multipart?['expiresAt','parts']:['parts']);
            if(!Array.isArray(manifest.parts)||manifest.parts.length>originalPartCount(expected.bytes))throw error();
            const parts=new Map<number,Record<string,unknown>>();
            for(const value of manifest.parts){
              const row=object(value);
              exact(row,multipart?['part','sha256','bytes','etag']:['part','sha256','bytes','state']);
              if(typeof row.part!=='number'||parts.has(row.part)||row.bytes!==originalPartBytes(expected.bytes,row.part)||typeof row.sha256!=='string'||!/^[a-f0-9]{64}$/.test(row.sha256))throw error();
              if(multipart){
                if(typeof row.etag!=='string'||!row.etag||row.etag.length>200)throw error();
                row.state='ready';
              }else state(row.state);
              parts.set(row.part,row);
            }
            const partCount=originalPartCount(expected.bytes);
            let confirmedParts=0,confirmedBytes=0;
            for(const row of parts.values())if(row.state==='ready'){confirmedParts++;confirmedBytes+=Number(row.bytes);}
            const reportParts=(sending?:number)=>onStatus(
              `${sending===undefined?'Đang kiểm tra các phần · ':`Đang gửi phần ${sending}/${partCount} · `}Kho đã nhận ${confirmedParts}/${partCount} phần · ${expected.name}`,
              {confirmedBytes,totalBytes:expected.bytes},
            );
            reportParts();
            let prefetched:{part:number;blob:Blob;shaPromise:Promise<string>}|undefined;
            const partSlice=(part:number)=>source.blob.slice((part-1)*ORIGINAL_PART_BYTES,part*ORIGINAL_PART_BYTES);
            for(let part=1;part<=partCount;part++){
              await checkLocal(bookId,expected,captured);
              const blob=prefetched?.part===part?prefetched.blob:partSlice(part);
              const sha=prefetched?.part===part?await prefetched.shaPromise:await hashBlob(blob);
              prefetched=undefined;
              const old=parts.get(part);
              if(old&&old.sha256!==sha)throw error();
              if(old?.state==='ready')continue;
              reportParts(part);
              // Pipeline SHA-256 of the next part while the current part uploads over the network.
              if(part<partCount){
                const nextBlob=partSlice(part+1);
                const nextShaPromise=hashBlob(nextBlob);
                nextShaPromise.catch(()=>{});
                prefetched={part:part+1,blob:nextBlob,shaPromise:nextShaPromise};
              }
              const receipt=object(await json(await request(`${partsPath}/${part}`,{method:'PUT',headers:{'Content-Type':'application/octet-stream','X-Part-SHA256':sha},body:blob},captured),captured));
              exact(receipt,multipart?['part','sha256','bytes','etag']:['part','sha256','bytes','state']);
              const ready=multipart?typeof receipt.etag==='string'&&!!receipt.etag&&receipt.etag.length<=200:receipt.state==='ready';
              if(receipt.part!==part||receipt.sha256!==sha||receipt.bytes!==blob.size||!ready)throw error();
              confirmedParts++;confirmedBytes+=blob.size;
              reportParts();
            }
            onStatus(`Đang ghép và kiểm tra tệp gốc: ${expected.name}`);
            const completionPath=multipart?`${partsPath}/complete`:`${root}/complete`;
            let verifiedBytes=0,stepRetries=0;
            for(;;){
              await checkLocal(bookId,expected,captured);
              let response:Response;
              try{
                response=await request(completionPath,{method:'POST'},captured,originalCompletionDeadlineMs(expected.bytes)+5000);
              }catch(cause){
                if(!multipart||!(cause instanceof CloudRequestError)||cause.kind!=='temporary'||cause.retryAfterMs>30_000||stepRetries>=4)throw cause;
                const waitMs=Math.max(1_000*2**stepRetries,cause.retryAfterMs);
                stepRetries++;
                onStatus(`Đang chờ Kho chung xác minh tiếp (${Math.ceil(waitMs/1000)}s): ${expected.name}`,{confirmedBytes:verifiedBytes,totalBytes:expected.bytes});
                await new Promise(resolve=>setTimeout(resolve,waitMs));
                continue;
              }
              stepRetries=0;
              result=object(await json(response,captured));
              if(!multipart||response.status!==202)break;
              exact(result,['verifiedBytes','totalBytes']);
              const next=result.verifiedBytes;
              if(typeof next!=='number'||!Number.isSafeInteger(next)||next<=verifiedBytes||next>=expected.bytes||result.totalBytes!==expected.bytes)throw error();
              verifiedBytes=next;
              onStatus(`Đang xác minh SHA-256: ${expected.name}`,{confirmedBytes:verifiedBytes,totalBytes:expected.bytes});
            }
          }else result=object(await json(await request(`${sourcePath(bookId,source.id)}/data`,{method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:source.blob},captured),captured));exact(result,['sourceId','sha256','state']);if(result.sourceId!==expected.sourceId||result.sha256!==expected.sha256||result.state!=='ready')throw error();
        }
      }
      await acknowledge(bookId,expected,captured);completed++;onSaved();
    }return completed;
  };
  const result=queue.then(operation,operation);queue=result.catch(()=>{});return result;
}

/** Verified bytes only. Caller decides whether to download or explicitly persist. */
export async function downloadOriginal(bookId:string,sourceId:string,signal?:AbortSignal):Promise<DownloadedOriginal>{
  sourcePath(bookId,sourceId);const captured=await context();const localBook=await db.books.get(bookId),localSource=await db.sources.get(sourceId);
  const guard=async()=>{signal?.throwIfAborted();await checkContext(captured);if(await db.settings.get(deletedKey(captured,bookId))||(localBook&&(!(await db.books.get(bookId))||((await db.books.get(bookId))?.status!=='ready'))))throw new Error('Truyện đã thay đổi hoặc bị xóa.');if(localSource){const current=await db.sources.get(sourceId);if(!current||current.bookId!==localSource.bookId||current.bytes!==localSource.bytes||current.name!==localSource.name||current.relativePath!==localSource.relativePath||!same(descriptor(current),descriptor(localSource))||current.dataStatus!==localSource.dataStatus)throw new Error('File gốc đã thay đổi.');}};
  await guard();const found=(await list(bookId,captured,signal)).find(item=>item.descriptor.sourceId===sourceId&&item.state==='ready');if(!found)throw new Error('File gốc chưa có trên kho.');const expected=found.descriptor;
  if(localSource&&!same(expected,descriptor(localSource)))throw new Error('File gốc cloud khác bản trên thiết bị.');
  const response=await request(`${sourcePath(bookId,sourceId)}/data`,signal?{signal}:undefined,captured,expected.bytes>256*1048576?1_800_000:120_000);
  if(response.headers.get('Content-Length')!==String(expected.bytes)||response.headers.get('X-Content-SHA256')!==expected.sha256||response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!=='application/octet-stream'||!response.body){await response.body?.cancel().catch(()=>{});throw error();}
  const hash=await createStreamingSha256();hash.init();const parts:Uint8Array<ArrayBuffer>[]=[],reader=response.body.getReader();let bytes=0;
  try{while(true){const next=await read(response,reader);if(next.done)break;bytes+=next.value.length;if(bytes>expected.bytes||bytes>originalByteLimit(expected.encoding))throw error();hash.update(next.value);parts.push(new Uint8Array(next.value));}if(bytes!==expected.bytes||hash.digest('hex')!==expected.sha256)throw error();await guard();return {blob:new Blob(parts,{type:'application/octet-stream'}),descriptor:expected};}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
