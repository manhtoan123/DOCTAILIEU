import {db} from '../../../core/db';
import {downloadOriginal} from '../../sync-cloud/services/cloud-original-client';
import {hashBlob} from './backup';
import {usableLocalOriginal} from './source-data';
import {createTxtWatchdog,type TxtWorkerProgress} from './txt-import-progress';

export const ORIGINAL_TXT_DRAG_TYPE='application/x-thu-phong-original-txt';

export async function readOriginalTxtForPreview(bookId:string,sourceId:string,signal:AbortSignal):Promise<File>{
  const book=await db.books.get(bookId);
  if(book?.status!=='ready'||book.epub)throw new Error('Chỉ xem trước chia chương cho truyện TXT đã lưu.');
  const source=await db.sources.get(sourceId);
  if(source&&source.bookId!==bookId)throw new Error('File gốc thuộc truyện khác.');
  if(source&&!/\.txt$/iu.test(source.name))throw new Error('Chỉ dùng file TXT gốc để xem trước.');
  signal.throwIfAborted();
  if(usableLocalOriginal(source)&&await hashBlob(source.blob)===source.sha256){
    signal.throwIfAborted();
    return new File([source.blob],source.name,{type:'text/plain'});
  }
  const original=await downloadOriginal(bookId,sourceId,signal);
  signal.throwIfAborted();
  if(!/\.txt$/iu.test(original.descriptor.name))throw new Error('Chỉ dùng file TXT gốc để xem trước.');
  return new File([original.blob],original.descriptor.name,{type:'text/plain'});
}

export function exportOriginalTxt(file:File,pattern:string,maxChars:number,signal:AbortSignal,onProgress:(event:TxtWorkerProgress)=>void):Promise<Blob>{
  return new Promise((resolve,reject)=>{
    signal.throwIfAborted();
    const worker=new Worker(new URL('../../../workers/import.worker.ts',import.meta.url),{type:'module'});
    const chunks:BlobPart[]=[];
    const cleanup=()=>{
      watchdog.clear();
      signal.removeEventListener('abort',cancel);
      worker.terminate();
    };
    const fail=(error:unknown)=>{cleanup();reject(error);};
    const cancel=()=>fail(signal.reason);
    const watchdog=createTxtWatchdog(()=>fail(new Error('Bộ xử lý TXT không phản hồi. Hãy kiểm tra regex.')),undefined,()=>worker.postMessage({type:'ping'}));
    signal.addEventListener('abort',cancel,{once:true});
    worker.onerror=()=>fail(new Error('Không tạo được tệp ZIP.'));
    worker.onmessage=({data})=>{
      if(data.type==='pong')watchdog.responsive();
      else if(data.type==='progress'){watchdog.advance(data);onProgress(data);}
      else if(data.type==='export_chunk')chunks.push(data.bytes);
      else if(data.type==='export_error')fail(new Error(data.message));
      else if(data.type==='export_done'){
        cleanup();
        resolve(new Blob(chunks,{type:'application/zip'}));
      }
    };
    watchdog.arm();
    try{worker.postMessage({type:'export',file,encoding:'auto',pattern,maxChars});}
    catch(error){fail(error);}
  });
}
