import {planEpubAnthology,planEpubBooks,type EpubImportSection} from './epub-anthology';
import {cleanImportedTitle} from './import-advertising';
import {MAX_EPUB_ORIGINAL_BYTES} from '../../sync-cloud/services/cloud-original-schema';
import {thumbnail,storeSharedImage} from '../../sync-cloud/services/shared-images';
import type {SharedImage} from '../../sync-cloud/services/shared-image-schema';
import {readEpubEntry,resolveEpubPath} from './epub-zip';
import {db,deleteBook} from '../../../core/db';
import Dexie from 'dexie';
import {hashBlob} from './backup';
import {uid,cleanTitle,type Book,type Chapter} from '../../../core/domain';
import {firstEpubImagePath,openEpubPackage,readEpubChapterParts,type EpubPackage} from './epub-package';
import {epubElements,epubXml} from './epub-model';
import type {EpubLayout} from './epub-layout-schema';
import {parseOriginalDescriptor} from '../../sync-cloud/services/cloud-original-schema';
import {assertStorageBudget} from '../../../core/storage';
import {throwIfImportAborted,reportImportProgress,type ImportStatus} from './importer';
import {hasUsableSourceData,sharedEpubBlob,storeSharedEpub} from './source-data';
export const MAX_EPUB_DERIVED_BYTES=128*1048576;
export const EPUB_IMPORT_BATCH_BYTES=1048576;
export const EPUB_IMPORT_BATCH_CHAPTERS=32;

function relativeEpubPath(base:string,target:string){
 const from=base.split('/').slice(0,-1),to=target.split('/');let common=0;while(common<from.length&&common<to.length&&from[common]===to[common])common++;
 return [...from.slice(common).map(()=> '..'),...to.slice(common)].join('/')||'./';
}
function rebaseEpubReference(value:string,from:string,to:string){
 if(!value||value.startsWith('#')||/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(value))return value;
 const cut=value.search(/[?#]/),path=cut<0?value:value.slice(0,cut),suffix=cut<0?'':value.slice(cut);if(!path)return value;
 try{return relativeEpubPath(to,resolveEpubPath(from,path))+suffix;}catch{return value;}
}
function rebaseInlineStyle(value:string,from:string,to:string){
 return value.replace(/url\(\s*(['"]?)([^)'"\s]+)\1\s*\)/gi,(_match,quote:string,href:string)=>`url(${quote}${rebaseEpubReference(href,from,to)}${quote})`);
}
function mergeEpubLayouts(first:EpubLayout,next:EpubLayout):EpubLayout{
 const document=epubXml(`<html xmlns="http://www.w3.org/1999/xhtml">${first.body}</html>`),body=epubElements(document,'body')[0];
 const following=epubXml(`<html xmlns="http://www.w3.org/1999/xhtml">${next.body}</html>`),followingBody=epubElements(following,'body')[0];
 if(!body||!followingBody)throw Error('Không ghép được trang tiêu đề vào chương đầu.');
 for(const element of [followingBody,...Array.from(followingBody.querySelectorAll('*'))]){
  for(const attribute of Array.from(element.attributes)){
   if(['data-epub-src','data-epub-href','data-epub-background'].includes(attribute.name))element.setAttribute(attribute.name,rebaseEpubReference(attribute.value,next.path,first.path));
   else if(attribute.name==='style')element.setAttribute(attribute.name,rebaseInlineStyle(attribute.value,next.path,first.path));
  }
 }
 for(const child of Array.from(followingBody.childNodes))body.append(document.importNode(child,true));
 const markup=new XMLSerializer().serializeToString(body),nodes=[...first.nodes,...next.nodes];
 if(markup.length>16777216||nodes.join('\n').length>128000||first.styles.length+next.styles.length>200)throw Error('Trang tiêu đề và chương đầu vượt giới hạn để ghép.');
 const styles=[...first.styles,...next.styles].filter((style,index,all)=>all.findIndex(other=>other.path===style.path&&other.text===style.text)===index);
 if(styles.length>100)throw Error('Trang tiêu đề và chương đầu có quá nhiều stylesheet để ghép.');
 return {path:first.path,body:markup,styles,nodes};
}

export class DuplicateEpubStagingError extends Error {
 readonly bookIds:string[];
 constructor(message:string,bookIds:string[]){
  super(message);
  this.name='DuplicateEpubStagingError';
  this.bookIds=bookIds;
 }
}

async function findDuplicateEpubError(sha256:string,bytes:number):Promise<Error|undefined>{
 const hasShared=!!(await sharedEpubBlob(sha256,bytes));
 const sources=await db.sources.where('sha256').equals(sha256).toArray();
 const matching=sources.filter(source=>hasUsableSourceData(source)||(hasShared&&source.sharedEpub===true));
 if(!hasShared&&!matching.length)return undefined;
 const bookIds=[...new Set(matching.map(source=>source.bookId))];
 const books=(await db.books.bulkGet(bookIds)).filter((book):book is Book=>!!book);
 const ready=books.filter(book=>book.status==='ready');
 const staging=books.filter(book=>book.status==='staging');
 const bookName=(book:Book)=>book.displayTitle||book.title;
 const bookLocation=(book:Book)=>book.album?`"${bookName(book)}" (Album: ${book.album})`:`"${bookName(book)}" (Tủ sách — ngoài Album)`;
 if(ready.length>0){
  const extra=ready.length>1?` và ${ready.length-1} truyện khác`:'';
  return Error(`EPUB này đã có trên thiết bị: ${bookLocation(ready[0])}${extra}.`);
 }
 if(staging.length>0){
  const extra=staging.length>1?` và ${staging.length-1} bản tạm khác`:'';
  return new DuplicateEpubStagingError(
   `EPUB này đã có trên thiết bị ở mục "Bản nhập chưa hoàn tất": "${bookName(staging[0])}"${extra}. Bấm "Xóa bản tạm này" bên dưới hoặc mở Cài đặt → Thông tin để xóa rồi nhập lại.`,
   staging.map(book=>book.id),
  );
 }
 return Error('EPUB này đã có trên thiết bị (dữ liệu tệp gốc còn lưu nhưng không gắn với truyện nào trong thư viện; kiểm tra Cài đặt → Thông tin).');
}

export async function importEpub(file:File,title:string,onProgress:(p:ImportStatus)=>void,signal:AbortSignal,options:{dedupe?:'none'}={}){
 throwIfImportAborted(signal);if(!/\.epub$/i.test(file.name)||!file.size||file.size>MAX_EPUB_ORIGINAL_BYTES)throw Error('Chọn EPUB dưới 4 GiB.');assertStorageBudget(await navigator.storage?.estimate?.(),file.size*2);const sha256=await hashBlob(file);throwIfImportAborted(signal);if(options.dedupe!=='none'){const duplicate=await findDuplicateEpubError(sha256,file.size);if(duplicate)throw duplicate;}const pkg=await openEpubPackage(file,signal);
 const plan=await planEpubBooks(pkg,signal,false),sections=plan.flatMap(book=>book.sections);
 return stageEpub(file,pkg,sha256,title,sections,onProgress,signal);
}

async function stageEpub(file:File,pkg:EpubPackage,sha256:string,title:string,sections:readonly EpubImportSection[],onProgress:(p:ImportStatus)=>void,signal:AbortSignal,anthology?:'first'|'next'){
 const id=uid(),sourceId=uid(),jobId=uid();
 const source=parseOriginalDescriptor({version:1,sourceId,name:file.name,relativePath:file.webkitRelativePath||file.name,encoding:'epub',sha256,bytes:file.size,...(anthology?{sharedEpub:true}:{})}),encoder=new TextEncoder();let owned=false,derivedBytes=0,written=0,chars=0,batchBytes=0;let batch:Chapter[]=[];const chapterSpine:string[]=[];
 const write=async(operation:()=>Promise<void>)=>db.transaction('rw',[db.books,db.chapters,db.sources,db.importJobs,...(anthology?[db.settings]:[])],async()=>{const transaction=Dexie.currentTransaction!,cancel=()=>transaction.abort();signal.addEventListener('abort',cancel,{once:true});const detach=()=>signal.removeEventListener('abort',cancel);transaction.on('complete',detach);transaction.on('abort',detach);throwIfImportAborted(signal);await operation();throwIfImportAborted(signal);});
 const flush=async()=>{if(!batch.length)return;throwIfImportAborted(signal);assertStorageBudget(await navigator.storage?.estimate?.(),batchBytes*3);throwIfImportAborted(signal);const nextCount=written+batch.length,nextChars=chars+batch.reduce((n,c)=>n+c.text.length,0);await write(async()=>{await db.chapters.bulkAdd(batch);await db.books.update(id,{chapterCount:nextCount,charCount:nextChars,updatedAt:Date.now()});await db.importJobs.update(jobId,{checkpoint:nextCount,updatedAt:Date.now()});});written=nextCount;chars=nextChars;batch=[];batchBytes=0;};
 const appendLayout=async(epub:EpubLayout,baseTitle:string,suffix='')=>{const layoutBytes=encoder.encode(JSON.stringify(epub)).length,text=epub.nodes.join('\n'),size=layoutBytes+encoder.encode(text).length;derivedBytes+=layoutBytes;if(derivedBytes>MAX_EPUB_DERIVED_BYTES)throw Error('Bố cục EPUB vượt 128 MiB; bản tạm sẽ được xóa.');if(chapterSpine.length>=10000)throw Error('EPUB vượt 10.000 chương sau khi chia; bản tạm sẽ được xóa.');if(batch.length&&batchBytes+size>EPUB_IMPORT_BATCH_BYTES)await flush();const chapterTitle=baseTitle.slice(0,1000-suffix.length)+suffix;batch.push({id:uid(),bookId:id,order:written+batch.length,title:chapterTitle,text,revision:1,sourceId,epub});chapterSpine.push(epub.path);batchBytes+=size;if(batchBytes>=EPUB_IMPORT_BATCH_BYTES||batch.length>=EPUB_IMPORT_BATCH_CHAPTERS)await flush();};
 try{
  const now=Date.now();
  await write(async()=>{
   if(anthology==='first'&&await sharedEpubBlob(sha256,file.size))throw Error('EPUB này đã có trên thiết bị hoặc đang được nhập.');
   await db.books.add({id,title:cleanImportedTitle(title.trim()||pkg.title||cleanTitle(file.name)),author:pkg.author,status:'staging',createdAt:now,updatedAt:now,chapterCount:0,charCount:0,epub:{source,spine:sections.map(section=>section.path),...(pkg.coverPath&&!anthology?{coverPath:pkg.coverPath}:{})}});
   const row={id:sourceId,bookId:id,name:source.name,relativePath:source.relativePath,encoding:source.encoding,sha256,bytes:file.size,blob:file,...(source.sharedEpub?{sharedEpub:source.sharedEpub}:{})};
   await db.sources.add(source.sharedEpub?await storeSharedEpub(row):row);
   await db.importJobs.add({jobId,bookId:id,phase:'processing',totalFiles:1,processedFiles:0,processedBytes:0,checkpoint:0,duplicateFiles:[],updatedAt:now});
  });
  owned=true;
  let titlePage:EpubLayout[]|undefined,coverPath:string|undefined;
  for(const [order,section] of sections.entries()){
    throwIfImportAborted(signal);reportImportProgress(onProgress,{message:`Giữ bố cục EPUB: ${order+1}/${sections.length}`,percent:Math.round(order/sections.length*95)});throwIfImportAborted(signal);let parts=await readEpubChapterParts(pkg,section.path,signal,true,section.range);throwIfImportAborted(signal);
    if(!coverPath)coverPath=firstEpubImagePath(pkg,parts);
    if(section.mergeWithNext){if(titlePage)throw Error('Mục lục EPUB yêu cầu ghép nhiều trang tiêu đề liên tiếp.');titlePage=parts;continue;}
    if(titlePage){if(titlePage.length!==1||!parts.length)throw Error('Trang tiêu đề vượt giới hạn để ghép vào chương đầu.');parts=[mergeEpubLayouts(titlePage[0],parts[0]),...parts.slice(1)];titlePage=undefined;}
    for(let part=0;part<parts.length;part++){const baseTitle=cleanImportedTitle(section.title),suffix=parts.length>1&&part>0?` · phần ${part+1}`:'';await appendLayout(parts[part],baseTitle,suffix);}
  }
  if(titlePage)throw Error('Trang tiêu đề không có chương để ghép.');
   await flush();throwIfImportAborted(signal);if(written!==chapterSpine.length)throw Error('EPUB chưa nhập đủ chương.');
   let cover:SharedImage|undefined;
   for(const path of new Set([coverPath,anthology?undefined:pkg.coverPath])){
     const entry=path?pkg.entries.get(path):undefined;
     if(!entry)continue;
     try{
       cover=await storeSharedImage(await thumbnail(new Blob([new Uint8Array(await readEpubEntry(file,entry,8*1048576,signal))])));
       coverPath=path;
       break;
     }catch{throwIfImportAborted(signal);}
   }
   throwIfImportAborted(signal);
   await write(async()=>{await db.books.update(id,{...(cover?{cover}:{}),epub:{source,spine:chapterSpine,...(coverPath?{coverPath}:{})}});await db.importJobs.update(jobId,{phase:'preview',processedFiles:1,processedBytes:file.size,checkpoint:written,updatedAt:Date.now()});});throwIfImportAborted(signal);
 }catch(error){if(owned){try{await deleteBook(id);}catch{throw Error(`${error instanceof Error?error.message:String(error)} Không xóa được bản tạm; bản chưa hoàn tất vẫn chưa được công nhận.`);}}throw error;}
 reportImportProgress(onProgress,{message:'EPUB giữ nguyên thứ tự, ảnh và kiểu trình bày.',percent:100});return {id,duplicates:[] as string[]};
}

export async function importEpubAnthology(file: File, onProgress: (status: ImportStatus) => void, signal: AbortSignal, depth?:number): Promise<string[]> {
 throwIfImportAborted(signal);
 if (!/\.epub$/i.test(file.name) || !file.size || file.size > MAX_EPUB_ORIGINAL_BYTES) throw Error('Chọn EPUB dưới 4 GiB.');
 const pkg = await openEpubPackage(file, signal);
 const books = await planEpubAnthology(pkg, signal, depth);
 if (!books.length) throw Error('EPUB này không có mục lục tuyển tập.');
 assertStorageBudget(await navigator.storage?.estimate?.(), file.size * 2);
 const sha256 = await hashBlob(file);
 throwIfImportAborted(signal);
 const duplicate = await findDuplicateEpubError(sha256, file.size);
 if (duplicate) throw duplicate;
 const ids: string[] = [];
 try {
  for (const [index, book] of books.entries()) {
   throwIfImportAborted(signal);
   const result = await stageEpub(file, pkg, sha256, book.title.slice(0, 300), book.sections, status => {
    reportImportProgress(onProgress, {
     message: `Truyện ${index + 1}/${books.length} · ${status.message}`,
     percent: Math.min(99, Math.round((index + status.percent / 100) / books.length * 100)),
    });
   }, signal, index===0?'first':'next');
   ids.push(result.id);
   throwIfImportAborted(signal);
  }
  return ids;
 } catch (error) {
  await db.transaction('rw', [db.books, db.chapters, db.sources, db.progress, db.names, db.importJobs,db.settings], async () => {
   for (const id of ids) await deleteBook(id);
  });
  throw error;
 }
}
