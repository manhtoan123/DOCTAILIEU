import {syncOrigin,apiUrl} from '../../../core/runtime-origin';
import {BOOK_METADATA_MAX_CHARS} from '../../../shared/constants/book-metadata';
import {publishSharedImages} from './shared-images';
import {validateSharedImage,type SharedImage} from './shared-image-schema';
import {db} from '../../../core/db';
import {createCloudSnapshotWithMetadata,normalizeCloudAlbum,restoreCloudSnapshot,contentHash,MAX_CLOUD_BYTES,UUID} from './cloud-snapshot';
import {catalogCacheKey,getCloudDeviceToken} from './cloud-device';
import {syncBookOriginals,type CloudTransferStatus} from './cloud-original-client';
import {pendingOriginalBooks} from './original-sync-index';
import {CloudRequestError,isTemporaryCloudStatus,retryAfterMs,retryCloudTransfer,type CloudSyncIssue,type CloudSyncReport} from './cloud-sync-status';

export interface CloudBook {cover?:SharedImage;id:string;title:string;author?:string;album?:string;displayTitle?:string;sha256:string;bytes:number;updatedAt:number;metadataRevision?:number|null;format?:'txt'|'epub'|null}
const ACK='cloud-uploaded:';
const DELETED='cloud-deleted:';
let queue:Promise<unknown>=Promise.resolve();
let publicLibrary=false;
export function isPublicCloudLibrary(){return publicLibrary;}
class CloudDeletedError extends Error {}
function exclusive<T>(task:()=>Promise<T>):Promise<T>{const result=queue.then(task,task);queue=result.catch(()=>{});return result;}
type DeviceContext={token:string|undefined};
async function checkDevice(context:DeviceContext){if(await getCloudDeviceToken()!==context.token)throw new CloudRequestError('Kết nối kho cloud đã thay đổi. Hãy thử lại thao tác.','access');}
async function acknowledge(key:string,value:unknown,context:DeviceContext,bookId?:string){await db.transaction('rw',db.settings,async()=>{await checkDevice(context);if(bookId&&await db.settings.get(`${DELETED}${syncOrigin()}:${bookId}`))throw new CloudDeletedError('Truyện đã bị xóa khỏi kho chung.');await db.settings.put({key,value});});}
async function request(path:string,init:RequestInit|undefined,context:DeviceContext):Promise<Response>{
  await checkDevice(context);const {token}=context;
  const headers=new Headers(init?.headers);if(token)headers.set('Authorization',`Bearer ${token}`);
  let response:Response;
  try{response=await fetch(apiUrl(`/api/cloud/${path}`),{...init,headers,credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(120000)});}
  catch{await checkDevice(context);throw new CloudRequestError('Không kết nối được Kho chung.','temporary');}
  await checkDevice(context);
  publicLibrary=response.headers.get('X-Library-Access')==='public';
  if(response.status===401||response.status===403)throw new CloudRequestError('Kết nối thiết bị với kho cloud để tiếp tục.','access');
  if(response.status===503){
    const payload=await response.json().catch(()=>null);
    const code=payload?.error;
    if(code==='cloud_not_configured')throw new Error('Kho cloud chưa được cấu hình: cần hoàn tất thiết lập R2.');
    if(code==='cloud_read_limit')throw new Error('Kho cloud đã hết hạn mức đọc D1 hôm nay. Hãy thử lại sau khi hạn mức được đặt lại. Bản trên thiết bị vẫn được giữ.');
    if(code==='cloud_auth_unavailable')throw new Error('Kết nối kho cloud chưa sẵn sàng. Hãy thử lại sau.');
    if(code==='storage_migration_required'||code==='parts_migration_required')throw new Error('Kho cloud cần cập nhật cấu trúc lưu trữ. Bản trên thiết bị vẫn được giữ.');
    throw new CloudRequestError('Kho cloud tạm thời không khả dụng. Hãy thử lại. Bản trên thiết bị vẫn được giữ.','temporary',retryAfterMs(response.headers.get('Retry-After')));
  }
  if(response.status===409)throw new CloudRequestError('Truyện đã có bản cloud khác. Không ghi đè; bản local vẫn được giữ.','conflict');
  if(response.status===410)throw new CloudDeletedError('Truyện đã bị xóa khỏi kho chung. Bản trên thiết bị vẫn được giữ.');
  if(response.status===507)throw new Error('Kho cloud đã đạt giới hạn an toàn. Bản local vẫn được giữ.');
  if(!response.ok)throw new CloudRequestError(`Kho cloud báo lỗi ${response.status}. Bản local vẫn được giữ.`,isTemporaryCloudStatus(response.status)?'temporary':'blocked',retryAfterMs(response.headers.get('Retry-After')));
  if(!response.headers.get('Content-Type')?.includes('application/json'))throw new Error('Kho cloud chưa hoạt động trên địa chỉ này.');
  return response;
}
function cloudBook(value:unknown):CloudBook{
  const book=value as Partial<CloudBook>|null;
  if(!book||typeof book.id!=='string'||!UUID.test(book.id)||typeof book.title!=='string'||book.title.length>BOOK_METADATA_MAX_CHARS||typeof book.sha256!=='string'||!/^[a-f0-9]{64}$/.test(book.sha256)||!Number.isSafeInteger(book.bytes)||book.bytes!<=0||book.bytes!>MAX_CLOUD_BYTES||!Number.isSafeInteger(book.updatedAt))throw new Error('Danh sách cloud không hợp lệ.');
  if(book.author!==undefined&&(typeof book.author!=='string'||book.author.length>BOOK_METADATA_MAX_CHARS))throw Error('Tác giả trên kho không hợp lệ.');
  if(book.displayTitle!==undefined&&(typeof book.displayTitle!=='string'||book.displayTitle.length>BOOK_METADATA_MAX_CHARS))throw Error('Tiêu đề hiển thị trên kho không hợp lệ.');
  if(book.format!=null&&book.format!=='txt'&&book.format!=='epub')throw Error('Định dạng truyện trên kho không hợp lệ.');
  if(book.metadataRevision!==undefined&&book.metadataRevision!==null&&(!Number.isSafeInteger(book.metadataRevision)||book.metadataRevision<0))throw Error('Phiên bản thông tin trên kho không hợp lệ.');
  const album=normalizeCloudAlbum(book.album);
  return {...book,...(book.displayTitle?{displayTitle:book.displayTitle}:{}),...(book.cover===undefined?{}:{cover:validateSharedImage(book.cover)}),...(album?{album}:{album:undefined})} as CloudBook;
}
async function readCloudCatalog(context:DeviceContext,cachedRevision?:number,formatMode?:'1'|'refresh'):Promise<{books:CloudBook[];publicAccess:boolean;revision?:number;unchanged?:boolean}>{
  let publicAccess=true;
  let firstRevision:number|undefined;
  const books:CloudBook[]=[],seen=new Set<string>();let cursor:string|null=null;
  do{
    const query=cursor?`?cursor=${encodeURIComponent(cursor)}`:(cachedRevision!==undefined?`?rev=${cachedRevision}`:'');
    const headers:Record<string,string>={'X-Catalog-Bulk':'1',...(formatMode?{'X-Catalog-Format':formatMode}:{})};
    const response=await request(`books${query}`,{headers},context);
    publicAccess&&=response.headers.get('X-Library-Access')==='public';
    const result=await response.json();
    if(cursor===null){
      if(result.unchanged===true&&Number.isSafeInteger(result.revision)){
        return {books:[],publicAccess,revision:result.revision,unchanged:true};
      }
      if(Number.isSafeInteger(result.revision)){
        firstRevision=result.revision;
      }
    }
    if(!Array.isArray(result.books)||result.books.length>500||!(result.cursor===null||typeof result.cursor==='string'))throw new Error('Danh sách cloud không hợp lệ.');
    for(const value of result.books){const book=cloudBook(value);if(seen.has(book.id))throw new Error('Danh sách cloud trùng truyện.');seen.add(book.id);books.push(book);}
    const next=result.cursor;if(next!==null&&(!UUID.test(next)||next===cursor||!result.books.length||books.length>100000))throw new Error('Phân trang cloud không hợp lệ.');
    cursor=next;
  }while(cursor);await checkDevice(context);return {books,publicAccess,...(firstRevision!==undefined?{revision:firstRevision}:{})};
}

export async function listCloudBooks():Promise<CloudBook[]>{
  const context={token:await getCloudDeviceToken()};
  const cached=await readCachedCatalogEntry();
  const catalog=await readCloudCatalog(context,cached?.revision,'1');
  if(catalog.unchanged&&cached){
    if(catalog.publicAccess===cached.publicAccess){
      const deleted=await db.settings.bulkGet(cached.books.map(book=>`${DELETED}${syncOrigin()}:${book.id}`));
      return cached.books.filter((_,index)=>!deleted[index]);
    }
    return (await readCloudCatalog(context,undefined,'1')).books;
  }
  if(catalog.publicAccess&&catalog.revision!==undefined&&!catalog.books.some(book=>book.format===undefined)){
    const encoded=new TextEncoder().encode(JSON.stringify(catalog.books)).byteLength;
    if(encoded<=8*1024*1024){
      await db.settings.put({key:catalogCacheKey(),value:{books:catalog.books,publicAccess:catalog.publicAccess,revision:catalog.revision}}).catch(()=>{});
    }
  }
  return catalog.books;
}

interface CachedCatalogRecord {books:CloudBook[];publicAccess:boolean;revision?:number}

export async function clearCachedCloudCatalog():Promise<void>{
  try{await db.settings.delete(catalogCacheKey());}catch{}
}

async function readCachedCatalogEntry():Promise<{books:CloudBook[];publicAccess:boolean;revision:number}|undefined>{
  try{
    const cached=(await db.settings.get(catalogCacheKey()))?.value as Partial<CachedCatalogRecord>|undefined;
    if(!cached||Array.isArray(cached)||typeof cached.publicAccess!=='boolean'||typeof cached.revision!=='number'||!Number.isSafeInteger(cached.revision)||!Array.isArray(cached.books)||cached.books.length>100000)return undefined;
    const revision=cached.revision;
    const books=cached.books.map(cloudBook);
    if(new Set(books.map(b=>b.id)).size!==books.length)return undefined;
    return {books,publicAccess:cached.publicAccess,revision};
  }catch{return undefined;}
}

export async function readCachedCloudCatalog():Promise<CloudBook[]|undefined>{
  try{
    const cached=(await db.settings.get(catalogCacheKey()))?.value;
    const raw=Array.isArray(cached)?cached:Array.isArray((cached as CachedCatalogRecord)?.books)?(cached as CachedCatalogRecord).books:undefined;
    if(!raw||raw.length>100000)return undefined;
    const books=raw.map(cloudBook);
    if(new Set(books.map(book=>book.id)).size!==books.length)return undefined;
    const deleted=await db.settings.bulkGet(books.map(book=>`${DELETED}${syncOrigin()}:${book.id}`));
    return books.filter((_,index)=>!deleted[index]);
  }catch{return undefined;}
}

export async function refreshCloudCatalog(onAccessLoss?:()=>void,onDeletionsError?:(visibleIds:ReadonlySet<string>)=>void):Promise<{books:CloudBook[];publicAccess:boolean}>{
  const context={token:await getCloudDeviceToken()};
  function observe<T>(task:Promise<T>):Promise<T>{
    return task.catch(error=>{
      if(error instanceof CloudRequestError&&error.kind==='access')onAccessLoss?.();
      throw error;
    });
  }
  try{
    const cached=await readCachedCatalogEntry();
    const formatMode=cached?.books.some(book=>book.format===undefined)?'refresh':'1';
    let catalog=await observe(readCloudCatalog(context,cached?.revision,formatMode));
    await checkDevice(context);

    if(cached&&catalog.publicAccess!==cached.publicAccess){
      await db.transaction('rw',db.settings,async()=>{
        await checkDevice(context);
        await db.settings.delete(catalogCacheKey());
      });
      if(!catalog.publicAccess)onAccessLoss?.();
      catalog=await observe(readCloudCatalog(context,undefined,'1'));
      await checkDevice(context);
    }

    if(catalog.unchanged&&cached){
      return {books:cached.books,publicAccess:catalog.publicAccess};
    }

    const deletions=await observe(readDeletedCloudBooks(context)).catch(async error=>{
      if(!(error instanceof CloudRequestError&&error.kind==='access')){
        await checkDevice(context);
        onDeletionsError?.(new Set(catalog.books.map(book=>book.id)));
      }
      throw error;
    });
    await checkDevice(context);

    const books=catalog.books.filter(book=>!deletions.has(book.id));
    try{
      await db.transaction('rw',db.settings,async()=>{
        await checkDevice(context);
        const encoded=new TextEncoder().encode(JSON.stringify(books)).byteLength;
        if(catalog.publicAccess&&encoded<=8*1024*1024){
          await db.settings.put({
            key:catalogCacheKey(),
            value:{
              books,
              publicAccess:catalog.publicAccess,
              ...(catalog.revision!==undefined?{revision:catalog.revision}:{})
            }
          });
        }else await db.settings.delete(catalogCacheKey());
      });
    }catch(error){if(error instanceof CloudRequestError)throw error;}
    await checkDevice(context);
    return {books,publicAccess:catalog.publicAccess};
  }catch(error){
    if(error instanceof CloudRequestError&&error.kind==='access')await db.transaction('rw',db.settings,async()=>{
      await checkDevice(context);
      await db.settings.delete(catalogCacheKey());
    }).catch(()=>{});
    throw error;
  }
}
export async function syncLocalBooksReport(
  onStatus:CloudTransferStatus=()=>{},
  options:{retry?:boolean;skip?:ReadonlySet<string>;only?:ReadonlySet<string>;onBatchProgress?:(processed:number,total:number)=>void}={},
):Promise<CloudSyncReport>{
  const context={token:await getCloudDeviceToken()};
  return exclusive(async()=>{
  await checkDevice(context);
  // Probe before allocating snapshots or sending any local content.
  const run=<T>(operation:()=>Promise<T>)=>options.retry?retryCloudTransfer(operation):operation();
  const probeResponse=await run(()=>request('books?limit=1&features=1',undefined,context));
  const capabilities=await probeResponse.json().catch(()=>null);
  const books=await db.books.where('status').equals('ready').toArray();
  const report:CloudSyncReport={snapshots:0,originals:0,issues:[]};
  let originalsSupported=false;
  if(books.length&&await db.sources.count()){
    originalsSupported=capabilities?.features?.originalsV1===true;
  }
  const pendingOriginals=originalsSupported?await pendingOriginalBooks(new Set(books.map(book=>book.id)),syncOrigin()):new Set<string>();
  const receipts=await db.settings.bulkGet(books.flatMap(book=>[`${ACK}${syncOrigin()}:${book.id}`,`${DELETED}${syncOrigin()}:${book.id}`]));
  const pending=books.flatMap((book,index)=>{
    const alreadyUploaded=!!receipts[index*2];
    if(options.skip?.has(book.id)||(options.only&&!options.only.has(book.id))||receipts[index*2+1]||alreadyUploaded&&!pendingOriginals.has(book.id))return [];
    return [{book,alreadyUploaded}];
  });
  if(pending.length)options.onBatchProgress?.(0,pending.length);
  for(const [index,{book,alreadyUploaded}] of pending.entries()){
    const key=`${ACK}${syncOrigin()}:${book.id}`;
    await checkDevice(context);
    if(await db.settings.get(`${DELETED}${syncOrigin()}:${book.id}`)){
      options.onBatchProgress?.(index+1,pending.length);
      continue;
    }
    let stage:CloudSyncIssue['stage']='snapshot';
    let local:CloudSyncIssue['local'];
    try{
    if(!alreadyUploaded){
    onStatus(`Đang gửi truyện: ${book.title}`);
    const {bytes,book:snapshotBook}=await createCloudSnapshotWithMetadata(book.id);const [,hash]=await Promise.all([publishSharedImages({kind:'book',bookId:book.id,key:'',value:snapshotBook}),contentHash(bytes)]);
    local={sha256:hash,bytes:bytes.byteLength};
    const headers:Record<string,string>={'Content-Type':'application/json','X-Book-Title':encodeURIComponent(snapshotBook.title),'X-Content-SHA256':hash};
    if(snapshotBook.displayTitle)headers['X-Book-Display-Title']=encodeURIComponent(snapshotBook.displayTitle);
    if(snapshotBook.album)headers['X-Book-Album']=encodeURIComponent(snapshotBook.album);
    const body=new Blob([new Uint8Array(bytes)],{type:'application/json'});
    const result=await run(async()=>{
      await checkDevice(context);
      if(await db.settings.get(`${DELETED}${syncOrigin()}:${book.id}`))throw new CloudDeletedError('Truyện đã bị xóa khỏi kho chung.');
      const response=await request(`books/${book.id}`,{method:'PUT',headers,body},context);
      try{return await response.json();}catch(error){
        if(error instanceof SyntaxError)throw new Error('Xác nhận upload cloud không hợp lệ.');
        throw new CloudRequestError('Mất kết nối khi chờ Kho chung xác nhận.', 'temporary');
      }
    });if(result.id!==book.id||result.sha256!==hash)throw new Error('Xác nhận upload cloud không khớp; chưa đánh dấu đồng bộ.');
    await acknowledge(key,{sha256:hash,uploadedAt:Date.now()},context,book.id);report.snapshots++;
    }
    stage='original';
    if(pendingOriginals.has(book.id)){
      onStatus(`Đang kiểm tra tệp gốc: ${book.displayTitle||book.title}`);
      await run(()=>syncBookOriginals(book.id,onStatus,true,()=>{report.originals++;},{...context,multipart:capabilities?.features?.originalsMultipart===true}));
    }
    }catch(error){
      if(error instanceof CloudDeletedError){await acknowledge(`${DELETED}${syncOrigin()}:${book.id}`,true,context);continue;}
      const known=error instanceof CloudRequestError?error:undefined;
      report.issues.push({bookId:book.id,title:book.title,stage,kind:known?.kind??'blocked',retryAfterMs:known?.retryAfterMs??0,message:error instanceof Error?error.message:String(error),...(stage==='snapshot'&&known?.kind==='conflict'&&local?{local}:{})});
    }finally{options.onBatchProgress?.(index+1,pending.length);}
  }
  await checkDevice(context);return report;
  });
}

export async function syncLocalBooks(onStatus:(message:string)=>void=()=>{}):Promise<number>{
  const report=await syncLocalBooksReport(onStatus);
  if(report.issues.length)throw new Error(`Đã đồng bộ ${report.snapshots} truyện; ${report.issues.length} truyện cần thử lại. ${report.issues.slice(0,3).map(issue=>`${issue.title}: ${issue.message}`).join(' · ')}`);
  return report.snapshots;
}

export async function listDeletedCloudBooks():Promise<string[]>{
  return [...await readDeletedCloudBooks({token:await getCloudDeviceToken()})];
}
async function readDeletedCloudBooks(context:DeviceContext):Promise<Set<string>>{const ids:string[]=[],seen=new Set<string>();let cursor:string|null=null;
  do{
    const response=await request(`deletions${cursor?`?cursor=${encodeURIComponent(cursor)}`:''}`,{headers:{'X-Catalog-Bulk':'1'}},context);
    const result=await response.json();
    if(!Array.isArray(result.ids)||result.ids.length>1000||!(result.cursor===null||typeof result.cursor==='string'))throw new Error('Danh sách xóa trên kho không hợp lệ.');
    for(const id of result.ids){if(typeof id!=='string'||!UUID.test(id)||seen.has(id))throw new Error('Danh sách xóa trên kho không hợp lệ.');seen.add(id);ids.push(id);}
    const next=result.cursor;
    if(next&&(!UUID.test(next)||next===cursor||!result.ids.length||ids.length>100000))throw new Error('Phân trang xóa trên kho không hợp lệ.');
    cursor=next;
  }while(cursor);
  await db.transaction('rw',db.settings,async()=>{await checkDevice(context);if(ids.length){const prefix=`${DELETED}${syncOrigin()}:`;await db.settings.bulkPut(ids.map(id=>({key:`${prefix}${id}`,value:true})));}});
  return seen;
}

export async function deleteCloudBook(id:string,expected?:CloudBook|null):Promise<void>{
  if(!UUID.test(id))throw new Error('ID truyện không hợp lệ.');
  const context={token:await getCloudDeviceToken()};
  // Keep a durable local copy if the reviewed deletion cannot finish locally.
  // The manager clears this after guarded local deletion; background purge skips it.
  if(expected!==undefined)await db.settings.put({key:`cloud-delete-review:${syncOrigin()}:${id}`,value:true});
  const result=await (await request(`books/${id}`,{method:'DELETE',...(expected===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify({expected:expected===null?null:{title:expected.title,album:expected.album,sha256:expected.sha256,bytes:expected.bytes,updatedAt:expected.updatedAt,metadataRevision:expected.metadataRevision}})})},context)).json();
  if(result.id!==id||result.deleted!==true)throw new Error('Chưa xác nhận xóa truyện khỏi kho.');
  try{await db.transaction('rw',db.settings,async()=>{await checkDevice(context);await db.settings.put({key:`${DELETED}${syncOrigin()}:${id}`,value:true});await db.settings.delete(`${ACK}${syncOrigin()}:${id}`);});}
  catch(error){throw Object.assign(new Error(`Kho đã xác nhận xóa nhưng chưa lưu được trạng thái thiết bị: ${error instanceof Error?error.message:String(error)}`),{cloudDeleted:true,bookId:id,cause:error});}
}
export function downloadCloudBook(book:CloudBook):Promise<'added'|'existing'>{return exclusive(async()=>{
  book=cloudBook(book);
  const context={token:await getCloudDeviceToken()};
  if(await db.books.get(book.id))return 'existing';
  const response=await request(`books/${book.id}`,undefined,context);
  if(!response.body)throw new Error('Bản cloud thiếu nội dung.');
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];
  let size=0;
  try{
    while(true){
      const part=await reader.read();
      if(part.done)break;
      size+=part.value.length;
      if(size>MAX_CLOUD_BYTES||size>book.bytes)throw new Error('Bản cloud vượt kích thước khai báo.');
      chunks.push(part.value);
    }
  }finally{await reader.cancel();reader.releaseLock();}
  if(size!==book.bytes)throw new Error('Bản cloud thiếu dữ liệu.');
  const bytes=new Uint8Array(size);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  await checkDevice(context);
  const result=await restoreCloudSnapshot(bytes,book.id,book.sha256,async()=>{
    await checkDevice(context);
    if(await db.settings.get(`${DELETED}${syncOrigin()}:${book.id}`))throw new CloudDeletedError('Truyện đã bị xóa khỏi kho chung.');
  });
  if(result==='added')await acknowledge(`${ACK}${syncOrigin()}:${book.id}`,{sha256:book.sha256,uploadedAt:Date.now()},context,book.id);
  return result;
});}
