import type {EpubImportSection} from '../services/epub-anthology';
import {cleanImportedTitle} from '../services/import-advertising';
import {useEffect,useState} from 'react';
import {firstEpubImagePath,openEpubPackage,readEpubChapterParts,type EpubPackage} from '../services/epub-package';
import {readEpubEntry,resolveEpubPath} from '../services/epub-zip';
import {thumbnail} from '../../sync-cloud/services/shared-images';

export default function DocumentPreview({file,sections,epubPackage,coverSections}:{file:File;sections?:readonly EpubImportSection[];epubPackage?:EpubPackage;coverSections?:readonly EpubImportSection[]}){
 const [index,setIndex]=useState(0),[titles,setTitles]=useState<string[]>([]),[html,setHtml]=useState(''),[error,setError]=useState(''),[splitCount,setSplitCount]=useState(1),[omittedImages,setOmittedImages]=useState(0);
 const [cover,setCover]=useState<string>();
 useEffect(()=>{
  setCover(undefined);
  if(!epubPackage||!coverSections)return;
  const controller=new AbortController();
  const {signal}=controller;
  let url:string|undefined;
  void(async()=>{
   for(const section of coverSections){
    const layouts=await readEpubChapterParts(epubPackage,section.path,signal,true,section.range);
    const path=firstEpubImagePath(epubPackage,layouts);
    if(!path)continue;
    const bytes=await readEpubEntry(file,epubPackage.entries.get(path)!,8*1048576,signal);
    const image=await thumbnail(new Blob([new Uint8Array(bytes)]));
    signal.throwIfAborted();
    url=URL.createObjectURL(image);
    setCover(url);
    return;
   }
  })().catch(()=>{});
  return()=>{controller.abort();if(url)URL.revokeObjectURL(url);};
 },[file,epubPackage,coverSections]);
 useEffect(()=>{const controller=new AbortController(),urls:string[]=[];let alive=true;setHtml('');setError('');setSplitCount(1);setOmittedImages(0);void(async()=>{
 const pkg=epubPackage??await openEpubPackage(file,controller.signal);const list=sections??pkg.spine;if(!list.length)return;if(alive)setTitles(list.map(section=>cleanImportedTitle(section.title)));const section=list[Math.min(index,list.length-1)] as EpubImportSection,path=section.path,parts=await readEpubChapterParts(pkg,path,controller.signal,true,section.range),layout=parts[0],doc=new DOMParser().parseFromString(layout.body,'application/xhtml+xml');if(alive)setSplitCount(parts.length);
 const imageUrls=new Map<string,string>();
 const attemptedImages=new Set<string>();
 const maxImageBytes=8*1048576;
 let remainingImageBytes=pkg.documentArchive?Infinity:16*1048576,omitted=0;
 for(const img of Array.from(doc.getElementsByTagName('img'))){
  try{
   const name=resolveEpubPath(path,img.getAttribute('data-epub-src')||'');
   let url=imageUrls.get(name);
   if(!url){
    if(attemptedImages.has(name)){omitted++;continue;}
    attemptedImages.add(name);
    const entry=pkg.entries.get(name);
    if(!entry||entry.bytes>maxImageBytes||entry.bytes>remainingImageBytes){omitted++;continue;}
    remainingImageBytes-=entry.bytes;
    const bytes=await readEpubEntry(file,entry,maxImageBytes,controller.signal);
    controller.signal.throwIfAborted();
    url=URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
    urls.push(url);imageUrls.set(name,url);
   }
   img.setAttribute('src',url);
  }catch{controller.signal.throwIfAborted();omitted++;}
 }
 if(alive)setOmittedImages(omitted);
 if(alive)setHtml('<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; img-src blob:; style-src &#39;unsafe-inline&#39;"><style>body{font:18px/1.6 sans-serif}img{max-width:100%;height:auto;max-height:calc(100dvh - 16px);object-fit:contain;display:block;margin-inline:auto}</style>'+new XMLSerializer().serializeToString(doc.documentElement));
 })().catch(e=>{if(alive)setError(String(e));});return()=>{alive=false;controller.abort();urls.forEach(URL.revokeObjectURL);};},[file,index,sections,epubPackage]);
 return <section aria-label="Xem trước tài liệu">
  <div className="document-preview-controls">
   {cover&&<img className="document-preview-cover" src={cover} alt="Bìa lấy từ ảnh đầu truyện"/>}
   <label>Chương xem trước<select value={index} onChange={e=>setIndex(Number(e.target.value))}>{titles.map((title,i)=><option key={i} value={i}>{i+1} / {titles.length} · {title}</option>)}</select></label>
  </div>
  {error?<p role="alert">{error}</p>:<iframe title="Chữ và ảnh tài liệu" sandbox="allow-same-origin" srcDoc={html} style={{width:'100%',height:360,border:'1px solid #888',background:'#fff'}}/>}
  {omittedImages>0&&<p role="status">{omittedImages} ảnh không hiển thị trong bản xem trước.</p>}
  {splitCount>1&&<p>Chương dài này sẽ được chia thành {splitCount} phần khi nhập.</p>}
 </section>;
}
