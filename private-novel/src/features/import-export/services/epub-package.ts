import {readEpubNavigation,type EpubNavigationEntry} from './epub-navigation';
import type {EpubBodyRange} from './epub-model';
import {openEpubZip,readEpubEntry,epubPath,resolveEpubPath,type EpubZipEntry} from './epub-zip';
import {epubXml,epubDoc,epubElements,sanitizeEpubChapterParts,type EpubLayout} from './epub-model';
const decode=(bytes:Uint8Array)=>new TextDecoder(bytes[0]===255&&bytes[1]===254?'utf-16le':bytes[0]===254&&bytes[1]===255?'utf-16be':'utf-8',{fatal:true}).decode(bytes);
export interface EpubPackage {blob:Blob;entries:Map<string,EpubZipEntry>;title:string;author:string;spine:{path:string;title:string}[];navigation?:EpubNavigationEntry[];coverPath?:string;documentArchive?:boolean}
export async function epubText(pkg:Pick<EpubPackage,'blob'|'entries'>,path:string,limit=1048576,signal?:AbortSignal){const entry=pkg.entries.get(path);if(!entry)throw Error('EPUB thiếu tài nguyên: '+path);return decode(await readEpubEntry(pkg.blob,entry,limit,signal));}
function optionalEpubNavigation(doc:Document,path:string,format:'ncx'|'nav'){
 try{return readEpubNavigation(doc,path,format);}catch{return [];}
}
export async function openEpubPackage(blob:Blob,signal?:AbortSignal):Promise<EpubPackage>{
 const entries=await openEpubZip(blob,signal),base={blob,entries};if(entries.has('META-INF/encryption.xml')){const encryption=epubXml(await epubText(base,'META-INF/encryption.xml',65536,signal));for(const data of epubElements(encryption,'EncryptedData')){const refs=epubElements(data,'CipherReference');if(!refs.length||refs.some(ref=>entries.has(resolveEpubPath('epub-root.xml',ref.getAttribute('URI')??''))))throw Error('EPUB có tài nguyên mã hóa; chưa được hỗ trợ.');}}if((await epubText(base,'mimetype',64,signal)).trim()!=='application/epub+zip')throw Error('File không phải EPUB.');const container=epubXml(await epubText(base,'META-INF/container.xml',65536,signal)),opfPath=epubPath(epubElements(container,'rootfile')[0]?.getAttribute('full-path')??''),opf=epubXml(await epubText(base,opfPath,2*1048576,signal));
 const manifest=new Map<string,{path:string;type:string;properties:string}>(),manifestIds=new Set<string>();for(const item of epubElements(opf,'item')){const id=item.getAttribute('id')??'',path=resolveEpubPath(opfPath,item.getAttribute('href')??'');if(!id||manifestIds.has(id))throw Error('Manifest EPUB không hợp lệ.');manifestIds.add(id);if(!entries.has(path))continue;manifest.set(id,{path,type:item.getAttribute('media-type')??'',properties:item.getAttribute('properties')??''});}
 const spine=epubElements(opf,'itemref').map((ref,i)=>{const item=manifest.get(ref.getAttribute('idref')??'');if(!item||!['application/xhtml+xml','text/html'].includes(item.type))throw Error('Mục lục EPUB không hợp lệ.');return {path:item.path,title:'Mục '+(i+1)};});if(!spine.length||spine.length>10000||new Set(spine.map(s=>s.path)).size!==spine.length)throw Error('EPUB thiếu hoặc trùng chương.');
 const spineByPath=new Map(spine.map(s=>[s.path,s]));
 let navigation:EpubNavigationEntry[]=[];
 const ncxId=epubElements(opf,'spine')[0]?.getAttribute('toc'),ncx=ncxId?manifest.get(ncxId):undefined;if(ncx){const doc=epubXml(await epubText(base,ncx.path,524288,signal));navigation=optionalEpubNavigation(doc,ncx.path,'ncx');for(const point of epubElements(doc,'navPoint')){const href=epubElements(point,'content')[0]?.getAttribute('src'),label=epubElements(epubElements(point,'navLabel')[0]??point,'text')[0]?.textContent?.trim();if(!href||!label)continue;const path=resolveEpubPath(ncx.path,href),target=spineByPath.get(path);if(target)target.title=label.slice(0,1000);}}
 const nav=Array.from(manifest.values()).find(item=>item.properties.split(/\s+/).includes('nav'));if(nav){const doc=epubDoc(await epubText(base,nav.path,524288,signal));const toc=optionalEpubNavigation(doc,nav.path,'nav');if(toc.length)navigation=toc;for(const a of epubElements(doc,'a')){const href=a.getAttribute('href');if(!href)continue;try{const target=spineByPath.get(resolveEpubPath(nav.path,href));if(target&&a.textContent?.trim())target.title=a.textContent.trim().slice(0,1000);}catch{}}}
 const coverId=epubElements(opf,'meta').find(m=>m.getAttribute('name')==='cover')?.getAttribute('content'),cover=coverId?manifest.get(coverId):Array.from(manifest.values()).find(item=>item.properties.split(/\s+/).includes('cover-image'));
 const documentArchive=blob.size<=129*1048576&&Array.from(entries.values()).every(entry=>entry.method===0)&&epubElements(opf,'meta').some(meta=>meta.getAttribute('name')==='private-novel-document'&&meta.getAttribute('content')==='1');
 return {...base,...(documentArchive?{documentArchive}:{}),title:(epubElements(opf,'title')[0]?.textContent?.trim()??'').slice(0,300),author:(epubElements(opf,'creator')[0]?.textContent?.trim()??'').slice(0,300),spine,...(navigation.length?{navigation}:{}),...(cover?{coverPath:cover.path}:{})};
}
const MAX_LINKED_CSS_CACHE_BYTES=4*1048576;
const linkedCssCache=new WeakMap<EpubPackage,{bytes:number;entries:Map<string,string>}>();
export async function readEpubChapterParts(pkg:EpubPackage,path:string,signal?:AbortSignal,removeAdvertising=false,section?:EpubBodyRange):Promise<EpubLayout[]>{
 const text=await epubText(pkg,path,16*1048576,signal),doc=epubDoc(text),layouts=sanitizeEpubChapterParts(text,path,removeAdvertising,section),links=epubElements(doc,'link').filter(link=>link.getAttribute('rel')?.split(/\s+/).includes('stylesheet'));
 const linkedStyles:EpubLayout['styles']=[];
 const seen=new Set<string>();
 let cssCache=linkedCssCache.get(pkg);
 if(!cssCache){cssCache={bytes:0,entries:new Map()};linkedCssCache.set(pkg,cssCache);}
 for(const link of links){
  const href=link.getAttribute('href')??'';
  if(/^[a-z][a-z\d+.-]*:/i.test(href))continue;
  const cssPath=resolveEpubPath(path,href);
  if(!pkg.entries.has(cssPath)||seen.has(cssPath))continue;
  if(layouts[0].styles.length+linkedStyles.length>=100)throw Error('EPUB có quá nhiều stylesheet.');
  seen.add(cssPath);
  let cssText=cssCache.entries.get(cssPath);
  if(cssText===undefined){
   cssText=await epubText(pkg,cssPath,2097152,signal);
   if(cssCache.bytes+cssText.length<=MAX_LINKED_CSS_CACHE_BYTES){cssCache.entries.set(cssPath,cssText);cssCache.bytes+=cssText.length;}
  }
  linkedStyles.push({path:cssPath,text:cssText});
 }
 return layouts.map(layout=>({...layout,styles:[...layout.styles,...linkedStyles]}));
}
export async function readEpubChapter(pkg:EpubPackage,path:string,signal?:AbortSignal,removeAdvertising=false):Promise<EpubLayout>{const layouts=await readEpubChapterParts(pkg,path,signal,removeAdvertising);if(layouts.length!==1)throw Error('Chương EPUB đã được chia thành nhiều phần.');return layouts[0];}

export function firstEpubImagePath(pkg:EpubPackage,layouts:readonly EpubLayout[]):string|undefined {
 for(const layout of layouts){
  const doc=epubXml(layout.body);
  for(const image of epubElements(doc,'img')){
   const href=image.getAttribute('data-epub-src');
   if(!href)continue;
   try{
    const path=resolveEpubPath(layout.path,href);
    if(pkg.entries.has(path))return path;
   }catch{continue;}
  }
 }
}
