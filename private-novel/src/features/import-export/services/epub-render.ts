import {syncOrigin} from '../../../core/runtime-origin';
import {db} from '../../../core/db';
import {hashBlob} from './backup';
import {downloadOriginal} from '../../sync-cloud/services/cloud-original-client';
import {openEpubPackage,epubText,type EpubPackage} from './epub-package';
import {EPUB_FONT_BYTES,isEpubFontPath,readEpubEntry,resolveEpubPath} from './epub-zip';
import {sanitizeStoredEpubBody,epubElements} from './epub-model';
import {rasterBlob} from '../../sync-cloud/services/shared-images';
import {EPUB_MAX_RENDERED_CHARS,validateEpubLayout,type EpubLayout} from './epub-layout-schema';
import type {Token} from '../../names-convert/services/language';
import {findNameImages,NAME_IMAGE_LIMIT,type NameImage} from '../../names-convert/services/name-images';
import {resolveSourceData,sharedEpubBlob,storeSharedEpub} from './source-data';
import bridgeSource from '../../../../public/epub-bridge-v2.js?raw';
const trustedBridge=bridgeSource.replace(/<\/script/gi,'<\\/script');
const RECENT_ARCHIVE_LIMIT=4;
const MAX_PKG_RESOURCE_CACHE_BYTES=16*1048576;
const MAX_PKG_RESOURCE_ENTRY_BYTES=8*1048576;
const MAX_PKG_CSS_CACHE_BYTES=512*1024;
const MAX_PKG_COMPILED_CSS_BYTES=2*1048576;
const recentArchives=new Map<string,EpubPackage>();
const inFlightArchives=new Map<string,{promise:Promise<EpubPackage>;controller:AbortController;waiters:number}>();
const pkgResourceCache=new WeakMap<EpubPackage,{bytes:number;entries:Map<string,{mime:string;bytes:Uint8Array}>}>();
const pkgCssTextCache=new WeakMap<EpubPackage,{bytes:number;entries:Map<string,string>}>();
interface CompiledCssTemplate{parts:string[];refs:{base:string;href:string}[];cssBytes:number}
const pkgCompiledCssCache=new WeakMap<EpubPackage,{bytes:number;entries:Map<string,CompiledCssTemplate>}>();
export interface PrebuiltEpubFrame{key:string;nonce:string;html:string;resources:{id:string;mime:string;bytes:ArrayBuffer}[];dispose:()=>void}
let prebuiltFrame:PrebuiltEpubFrame|undefined;
let prebuildInFlight:{key:string;controller:AbortController}|undefined;
export function clearPrebuiltEpubFrame(){
 prebuildInFlight?.controller.abort();prebuildInFlight=undefined;
 if(prebuiltFrame){prebuiltFrame.dispose();prebuiltFrame=undefined;}
}
export function consumePrebuiltEpubFrame(key:string):PrebuiltEpubFrame|undefined{
 if(!prebuiltFrame||prebuiltFrame.key!==key)return undefined;
 const hit=prebuiltFrame;prebuiltFrame=undefined;return hit;
}
export function epubContentFingerprint(nodes:readonly string[],words:readonly EpubWordRange[]=[],nameImages:readonly NameImage[]=[]):string{
 let h1=0x811c9dc5>>>0,h2=0x9e3779b9>>>0;
 const mixNum=(n:number)=>{h1=Math.imul(h1^(n&0xffff),0x01000193)>>>0;h2=Math.imul(h2^((n>>>16)&0xffff),0x01000193)>>>0;};
 const mixStr=(s:string)=>{
  mixNum(s.length);
  for(let i=0;i<s.length;i++){
   const c=s.charCodeAt(i);
   h1=Math.imul(h1^c,0x01000193)>>>0;
   h2=Math.imul(h2^(c+i),0x01000193)>>>0;
  }
 };
 mixNum(nodes.length);
 for(let i=0;i<nodes.length;i++)mixStr(nodes[i]);
 mixNum(words.length);
 for(let i=0;i<words.length;i++){
  const w=words[i];
  mixNum(w.node);mixNum(w.start);mixNum(w.end);mixNum(w.sourceStart);mixNum(w.sourceEnd);
 }
 mixNum(nameImages.length);
 for(let i=0;i<nameImages.length;i++){
  const img=nameImages[i];
  mixStr(img.label);mixStr(img.url);
 }
 return `${nodes.length}:${words.length}:${nameImages.length}:${h1.toString(36)}:${h2.toString(36)}`;
}
export function prebuildEpubFrame(key:string,bookId:string,layout:EpubLayout,nodes:string[],words:EpubWordRange[]=[],nameImages:NameImage[]=[]):()=>void{
 if(prebuiltFrame?.key===key||prebuildInFlight?.key===key)return()=>{};
 clearPrebuiltEpubFrame();
 const controller=new AbortController(),nonce=btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
 prebuildInFlight={key,controller};
 void loadEpubArchive(bookId,controller.signal)
  .then(pkg=>buildEpubFrame(pkg,layout,nodes,nonce,controller.signal,words,nameImages))
  .then(result=>{
   if(controller.signal.aborted||prebuildInFlight?.controller!==controller){result.dispose();return;}
   prebuildInFlight=undefined;
   if(prebuiltFrame)prebuiltFrame.dispose();
   prebuiltFrame={key,nonce,html:result.html,resources:result.resources,dispose:result.dispose};
  })
  .catch(()=>{if(prebuildInFlight?.controller===controller)prebuildInFlight=undefined;});
 return()=>{if(prebuildInFlight?.controller===controller){controller.abort();prebuildInFlight=undefined;}};
}
function getCachedArchive(key:string):EpubPackage|undefined{
 const hit=recentArchives.get(key);
 if(!hit)return undefined;
 recentArchives.delete(key);
 recentArchives.set(key,hit);
 return hit;
}
function setCachedArchive(key:string,pkg:EpubPackage){
 if(recentArchives.has(key))recentArchives.delete(key);
 recentArchives.set(key,pkg);
 while(recentArchives.size>RECENT_ARCHIVE_LIMIT){
  const oldest=recentArchives.keys().next().value;
  if(oldest===undefined)break;
  recentArchives.delete(oldest);
 }
}
function evictSourceArchive(sourceId:string){
 clearPrebuiltEpubFrame();
 const marker=`:${sourceId}:`;
 for(const key of Array.from(recentArchives.keys())){
  if(key.startsWith('source:')&&key.includes(marker))recentArchives.delete(key);
 }
}
const sourceMatches=(source:import('../../../core/domain').SourceFile,expected:import('../../sync-cloud/services/cloud-original-schema').OriginalDescriptor)=>source.id===expected.sourceId&&source.name===expected.name&&source.relativePath===expected.relativePath&&source.encoding===expected.encoding&&source.sha256===expected.sha256&&source.bytes===expected.bytes;
async function saveEpubOriginal(bookId:string,expected:NonNullable<import('../../../core/domain').Book['epub']>['source'],blob:Blob,signal?:AbortSignal){
 evictSourceArchive(expected.sourceId);
 await db.transaction('rw',[db.books,db.sources,db.settings],async()=>{
  const current=await db.books.get(bookId),old=await db.sources.get(expected.sourceId);
  if(current?.status!=='ready'||JSON.stringify(current.epub?.source)!==JSON.stringify(expected)||await db.settings.get(`cloud-deleted:${syncOrigin()}:${bookId}`)||old&&(old.bookId!==bookId||!sourceMatches(old,expected)||signal&&!expected.sharedEpub&&old.blob.size>0))throw Error('EPUB đã thay đổi.');
  signal?.throwIfAborted();
  const row={...expected,id:expected.sourceId,bookId,blob};
  await db.sources.put(expected.sharedEpub?await storeSharedEpub(row):row);
  signal?.throwIfAborted();
 });
}
export async function attachEpubOriginal(bookId:string,file:File){const book=await db.books.get(bookId),expected=book?.epub?.source;if(book?.status!=='ready'||!expected||file.size!==expected.bytes||await hashBlob(file)!==expected.sha256)throw Error('Chọn đúng tệp EPUB gốc; kích thước và SHA phải khớp.');await saveEpubOriginal(bookId,expected,file);}
export async function loadEpubArchive(bookId:string,signal:AbortSignal):Promise<EpubPackage>{
 signal.throwIfAborted();
 const existing=inFlightArchives.get(bookId);
 if(existing){
  existing.waiters++;
  return await new Promise<EpubPackage>((resolve,reject)=>{
   const onAbort=()=>{
    existing.waiters--;
    if(existing.waiters<=0)existing.controller.abort(signal.reason);
    reject(signal.reason??new DOMException('Aborted','AbortError'));
   };
   if(signal.aborted){onAbort();return;}
   signal.addEventListener('abort',onAbort,{once:true});
   existing.promise.then(
    pkg=>{signal.removeEventListener('abort',onAbort);if(signal.aborted)reject(signal.reason??new DOMException('Aborted','AbortError'));else resolve(pkg);},
    err=>{signal.removeEventListener('abort',onAbort);reject(err);},
   );
  });
 }
 const sharedController=new AbortController();
 const task=loadEpubArchiveUncached(bookId,sharedController.signal).finally(()=>{
  if(inFlightArchives.get(bookId)?.promise===task)inFlightArchives.delete(bookId);
 });
 const entry={promise:task,controller:sharedController,waiters:1};
 inFlightArchives.set(bookId,entry);
 return await new Promise<EpubPackage>((resolve,reject)=>{
  const onAbort=()=>{
   entry.waiters--;
   if(entry.waiters<=0)sharedController.abort(signal.reason);
   reject(signal.reason??new DOMException('Aborted','AbortError'));
  };
  if(signal.aborted){onAbort();return;}
  signal.addEventListener('abort',onAbort,{once:true});
  task.then(
   pkg=>{signal.removeEventListener('abort',onAbort);if(signal.aborted)reject(signal.reason??new DOMException('Aborted','AbortError'));else resolve(pkg);},
   err=>{signal.removeEventListener('abort',onAbort);reject(err);},
  );
 });
}
async function loadEpubArchiveUncached(bookId:string,signal:AbortSignal):Promise<EpubPackage>{
 const book=await db.books.get(bookId),expected=book?.epub?.source;if(book?.status!=='ready'||!expected)throw Error('EPUB chưa sẵn sàng.');signal.throwIfAborted();
 const source=await db.sources.get(expected.sourceId);
 if(source&&(source.bookId!==bookId||!sourceMatches(source,expected)))throw Error('Metadata tệp EPUB không khớp bản gốc.');
 const localBlob=source?(await resolveSourceData(source)).blob:undefined;
 let blob=localBlob;
 if(!blob?.size&&expected.sharedEpub)blob=await sharedEpubBlob(expected.sha256,expected.bytes);
 const sharedKey=expected.sharedEpub?`shared:${expected.sha256}:${expected.bytes}`:'';
 const regularKey=!expected.sharedEpub&&source?.syncRevision&&source.dataStatus!=='missing'&&localBlob?.size===expected.bytes?`source:${bookId}:${expected.sourceId}:${expected.sha256}:${expected.bytes}:${source.syncRevision}`:'';
 const cached=sharedKey&&blob?.size===expected.bytes?getCachedArchive(sharedKey):regularKey?getCachedArchive(regularKey):undefined;
 if(cached){
  if(!source||source.dataStatus==='missing')await saveEpubOriginal(bookId,expected,cached.blob,signal);
  signal.throwIfAborted();
  if(JSON.stringify((await db.books.get(bookId))?.epub?.source)!==JSON.stringify(expected))throw Error('EPUB đã thay đổi.');
  return cached;
 }
 if(!blob?.size){
  const downloaded=await downloadOriginal(bookId,expected.sourceId,signal);
  if(JSON.stringify(downloaded.descriptor)!==JSON.stringify(expected))throw Error('Tệp EPUB cloud khác bản gốc.');
  blob=downloaded.blob;
 }
 if(blob.size!==expected.bytes||await hashBlob(blob)!==expected.sha256)throw Error('Tệp EPUB không khớp checksum.');
 signal.throwIfAborted();
 let savedSyncRevision=source?.syncRevision;
 if(!localBlob?.size||source?.dataStatus==='missing'){
  await saveEpubOriginal(bookId,expected,blob,signal);
  if(!expected.sharedEpub)savedSyncRevision=(await db.sources.get(expected.sourceId))?.syncRevision;
 }
 if(JSON.stringify((await db.books.get(bookId))?.epub?.source)!==JSON.stringify(expected))throw Error('EPUB đã thay đổi.');
 const pkg=await openEpubPackage(blob,signal);
 signal.throwIfAborted();
 if(sharedKey)setCachedArchive(sharedKey,pkg);
 else if(!expected.sharedEpub&&savedSyncRevision)setCachedArchive(`source:${bookId}:${expected.sourceId}:${expected.sha256}:${expected.bytes}:${savedSyncRevision}`,pkg);
 return pkg;
}
function epubNodeTokens(layout:EpubLayout,tokens:Token[]){let at=0,cursor=0;return layout.nodes.map(node=>{const start=at,end=start+node.length;at=end+1;while(cursor<tokens.length&&tokens[cursor].sourceEnd<=start)cursor++;const matches:Token[]=[];for(let index=cursor;index<tokens.length&&tokens[index].sourceStart<end;index++)if(tokens[index].sourceEnd>start)matches.push(tokens[index]);return {start,end,matches};});}
function epubTokenText(token:Token,start:number,end:number,preserveUnknown=false){
 if(token.type==='untranslated'&&!token.targetText.trim())return preserveUnknown?token.source.slice(Math.max(0,start-token.sourceStart),Math.min(token.source.length,end-token.sourceStart)):'';
 if(token.targetText==='')return '';
 return token.sourceStart>=start&&token.sourceEnd<=end?token.targetText:token.source.slice(Math.max(0,start-token.sourceStart),Math.min(token.source.length,end-token.sourceStart));
}
export function convertedEpubData(layout:EpubLayout,tokens:Token[],preserveUnknown=false):{nodes:string[];words:EpubWordRange[]}{
 const groups=epubNodeTokens(layout,tokens),nodes:string[]=new Array(groups.length),words:EpubWordRange[]=[];
 for(let node=0;node<groups.length;node++){
  const {start,end,matches}=groups[node];
  let joined='',target=0;
  for(const token of matches){
   const text=epubTokenText(token,start,end,preserveUnknown);
   joined+=text;
   if(text.trim())words.push({node,start:target,end:target+text.length,sourceStart:token.sourceStart,sourceEnd:token.sourceEnd});
   target+=text.length;
  }
  nodes[node]=joined;
 }
 return {nodes,words};
}
export function convertedEpubNodes(layout:EpubLayout,tokens:Token[],preserveUnknown=false){return epubNodeTokens(layout,tokens).map(({start,end,matches})=>matches.map(token=>epubTokenText(token,start,end,preserveUnknown)).join(''));}
export interface EpubWordRange {node:number;start:number;end:number;sourceStart:number;sourceEnd:number}
export interface EpubAppearance {paperGrain?:boolean;paper:string;ink:string;font:string;fontSize:number;lineHeight:number;align:string;textShadow:boolean}
export function convertedEpubWords(layout:EpubLayout,tokens:Token[],preserveUnknown=false):EpubWordRange[]{return convertedEpubData(layout,tokens,preserveUnknown).words;}
const cssUnescape=(s:string)=>s.replace(/\\([a-f\d]{1,6})\s?|\\([^\r\n])/gi,(_,hex,char)=>hex?String.fromCodePoint(Math.min(parseInt(hex,16),0x10ffff)):char);
/** Display-only update; archive/layout resources remain owned by the mounted frame. */
export function epubFrameContent(layout:EpubLayout,nodes:string[],words:EpubWordRange[]=[],nameImages:NameImage[]=[]){
 if(nodes.length!==layout.nodes.length||nodes.some(node=>typeof node!=='string')||nodes.join('\n').length>EPUB_MAX_RENDERED_CHARS||words.length>128000)throw Error('Nội dung hiển thị EPUB không hợp lệ.');
 const groups=new Map<number,EpubWordRange[]>(),sourceLength=layout.nodes.join('\n').length;
 for(const word of words){if(!Number.isSafeInteger(word.node)||word.node<0||word.node>=nodes.length)throw Error('Vùng chọn Convert EPUB không hợp lệ.');const group=groups.get(word.node)||[];group.push(word);groups.set(word.node,group);}
 let offset=0,imageCount=0;
 return nodes.map((text,index)=>{const ranges=groups.get(index)||[];let at=0;for(const word of ranges){if(!Number.isSafeInteger(word.start)||!Number.isSafeInteger(word.end)||word.start<at||word.end>text.length||word.end<=word.start||!Number.isSafeInteger(word.sourceStart)||!Number.isSafeInteger(word.sourceEnd)||word.sourceStart<0||word.sourceEnd<=word.sourceStart||word.sourceEnd>sourceLength)throw Error('Vùng chọn Convert EPUB không hợp lệ.');at=word.end;}
  const images=findNameImages(text,nameImages,NAME_IMAGE_LIMIT-imageCount),start=offset;imageCount+=images.length;offset+=text.length+1;
  return {text,start,words:ranges,images};
 });
}
/** Archive URLs/CSS stay local; validated Name images are added only after sanitization. */
export async function buildEpubFrame(pkg:EpubPackage,value:EpubLayout,nodes:string[],nonce:string,signal:AbortSignal,words:EpubWordRange[]=[],nameImages:NameImage[]=[]){
 const layout=validateEpubLayout(value),body=sanitizeStoredEpubBody(layout.body),doc=body.ownerDocument,urls:string[]=[],resources=new Map<string,string>(),assets:{id:string;mime:string;bytes:ArrayBuffer}[]=[];let resourceBytes=0,cssBytes=0;
 const dispose=()=>{assets.length=0;urls.forEach(url=>URL.revokeObjectURL(url));};
 try{const walker=doc.createTreeWalker(body,4),texts:Text[]=[];while(walker.nextNode()){const text=walker.currentNode as Text;if(text.data.trim())texts.push(text);}if(nodes.length!==texts.length||nodes.length!==layout.nodes.length)throw Error('Số đoạn dịch không khớp bố cục EPUB.');if(nodes.some(node=>typeof node!=='string')||nodes.join('\n').length>EPUB_MAX_RENDERED_CHARS)throw Error('Nội dung hiển thị EPUB vượt 512.000 ký tự.');texts.forEach((text,i)=>{text.data=nodes[i];});
 let resCache=pkgResourceCache.get(pkg);
 if(!resCache){resCache={bytes:0,entries:new Map()};pkgResourceCache.set(pkg,resCache);}
 let cssCache=pkgCssTextCache.get(pkg);
 if(!cssCache){cssCache={bytes:0,entries:new Map()};pkgCssTextCache.set(pkg,cssCache);}
 let compiledCssCache=pkgCompiledCssCache.get(pkg);
 if(!compiledCssCache){compiledCssCache={bytes:0,entries:new Map()};pkgCompiledCssCache.set(pkg,compiledCssCache);}
 const decodeResource=async(path:string,entry:NonNullable<ReturnType<typeof pkg.entries.get>>):Promise<{mime:string;bytes:ArrayBuffer}|null>=>{
  signal.throwIfAborted();
  const cached=resCache!.entries.get(path);
  if(cached)return {mime:cached.mime,bytes:cached.bytes.slice().buffer};
  const bytes=await readEpubEntry(pkg.blob,entry,isEpubFontPath(path)?EPUB_FONT_BYTES:8*1048576,signal);
  let blob:Blob;
  if(/\.(png|jpe?g|webp)$/i.test(path))blob=await rasterBlob(new Blob([new Uint8Array(bytes)]));
  else{const magic=String.fromCharCode(...bytes.slice(0,4));if(magic==='wOFF'||magic==='wOF2')blob=new Blob([new Uint8Array(bytes)],{type:magic==='wOFF'?'font/woff':'font/woff2'});else if(magic==='OTTO'||bytes[0]===0&&bytes[1]===1&&bytes[2]===0&&bytes[3]===0)blob=new Blob([new Uint8Array(bytes)],{type:'font/ttf'});else return null;}
  const buffer=await blob.arrayBuffer();
  if(buffer.byteLength<=MAX_PKG_RESOURCE_ENTRY_BYTES&&resCache!.bytes+buffer.byteLength<=MAX_PKG_RESOURCE_CACHE_BYTES){
   resCache!.entries.set(path,{mime:blob.type,bytes:new Uint8Array(buffer.slice(0))});
   resCache!.bytes+=buffer.byteLength;
  }
  return {mime:blob.type,bytes:buffer};
 };
 const resource=async(base:string,href:string):Promise<string>=>{signal.throwIfAborted();try{const path=resolveEpubPath(base,cssUnescape(href));if(resources.has(path))return resources.get(path)!;const entry=pkg.entries.get(path);if(!entry||!pkg.documentArchive&&resourceBytes+entry.bytes>32*1048576)return '';resourceBytes+=entry.bytes;const decoded=await decodeResource(path,entry);if(!decoded)return '';const id=String(assets.length),url='urn:epub:'+id;assets.push({id,mime:decoded.mime,bytes:decoded.bytes});resources.set(path,url);return url;}catch(error){signal.throwIfAborted();return '';}};
 const rewrite=async(text:string,base:string)=>{const input=cssUnescape(text).replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,quoted=>/^(?:https?:|[\/\\]{2})/i.test(quoted.slice(1,-1).replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g,'').replace(/[\t\r\n]/g,''))?'""':quoted);let result='',at=0;for(const m of input.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi)){result+=input.slice(at,m.index);const url=await resource(base,m[1]??m[2]??m[3]??'');result+=url?`url("${url}")`:'none';at=m.index!+m[0].length;}return result+input.slice(at);};
 const readCssText=async(path:string):Promise<string>=>{
  signal.throwIfAborted();
  const hit=cssCache!.entries.get(path);
  if(hit!==undefined)return hit;
  const loaded=await epubText(pkg,path,262144,signal);
  if(cssCache!.bytes+loaded.length<=MAX_PKG_CSS_CACHE_BYTES){cssCache!.entries.set(path,loaded);cssCache!.bytes+=loaded.length;}
  return loaded;
 };
 const compileRewrite=(text:string,base:string):{parts:string[];refs:{base:string;href:string}[]}=>{
  const input=cssUnescape(text).replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,quoted=>/^(?:https?:|[\/\\]{2})/i.test(quoted.slice(1,-1).replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g,'').replace(/[\t\r\n]/g,''))?'""':quoted);
  const parts:string[]=[],refs:{base:string;href:string}[]=[];
  let at=0;
  for(const m of input.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi)){
   parts.push(input.slice(at,m.index));
   refs.push({base,href:m[1]??m[2]??m[3]??''});
   at=m.index!+m[0].length;
  }
  parts.push(input.slice(at));
  return {parts,refs};
 };
 const materializeTemplate=async(tpl:CompiledCssTemplate)=>{
  let out=tpl.parts[0]??'';
  for(let i=0;i<tpl.refs.length;i++){
   const url=await resource(tpl.refs[i].base,tpl.refs[i].href);
   out+=(url?`url("${url}")`:'none')+(tpl.parts[i+1]??'');
  }
  return out;
 };
 const compileCss=async(text:string,path:string,visited:Set<string>,depth=0):Promise<CompiledCssTemplate>=>{
  const localBytes=text.length;
  if(cssBytes+localBytes>524288||depth>4)throw Error('CSS EPUB vượt giới hạn trang.');
  cssBytes+=localBytes;
  const parts:string[]=[],refs:{base:string;href:string}[]=[];
  let totalCssBytes=localBytes;
  const appendCompiled=(sub:CompiledCssTemplate,prefix='',suffix='')=>{
   if(!parts.length){
    parts.push(prefix+(sub.parts[0]??''));
   }else{
    parts[parts.length-1]+=prefix+(sub.parts[0]??'');
   }
   for(let i=0;i<sub.refs.length;i++){
    refs.push(sub.refs[i]);
    parts.push(sub.parts[i+1]??'');
   }
   if(suffix)parts[parts.length-1]+=suffix;
  };
  const pending:{path:string;media:string}[]=[];
  const decoded=cssUnescape(text),without=decoded.replace(/@import\s+(?:url\(\s*)?(?:"([^"]*)"|'([^']*)'|([^\s;)]+))\s*\)?\s*([^;]*);/gi,(raw,a,b,c,media)=>{const href=a??b??c;try{const resolved=resolveEpubPath(path,href);if(!visited.has(resolved)&&pkg.entries.has(resolved)){visited.add(resolved);pending.push({path:resolved,media:media.trim()});}}catch{}return '';});
  // Constructable sheets do not fetch @import or URLs. The final frame has a restrictive CSP.
  const sheet=new CSSStyleSheet();sheet.replaceSync(without);
  for(const next of pending){
   const imported=await compileCss(await readCssText(next.path),next.path,visited,depth+1);
   totalCssBytes+=imported.cssBytes;
   appendCompiled(imported,next.media?`@media ${next.media}{`:'',next.media?'}':'');
  }
  const own=compileRewrite(Array.from(sheet.cssRules).map(r=>r.cssText).join('\n'),path);
  appendCompiled({parts:own.parts,refs:own.refs,cssBytes:0});
  return {parts,refs,cssBytes:totalCssBytes};
 };
 const css=async(text:string,path:string,cacheable:boolean):Promise<string>=>{
  if(cacheable){
   const key=`${path}\0${text.length}\0${text}`;
   const cached=compiledCssCache!.entries.get(key);
   if(cached){
    cssBytes+=cached.cssBytes;
    if(cssBytes>524288)throw Error('CSS EPUB vượt giới hạn trang.');
    return await materializeTemplate(cached);
   }
   const compiled=await compileCss(text,path,new Set([path]));
   const estBytes=compiled.parts.reduce((sum,p)=>sum+p.length,0)+key.length;
   if(compiledCssCache!.bytes+estBytes<=MAX_PKG_COMPILED_CSS_BYTES){
    compiledCssCache!.entries.set(key,compiled);
    compiledCssCache!.bytes+=estBytes;
   }
   return await materializeTemplate(compiled);
  }
  const compiled=await compileCss(text,path,new Set([path]));
  return await materializeTemplate(compiled);
 };
 // XML attribute names are case-sensitive; srcdoc HTML later lowercases them.
 const allElements=[body,...Array.from(body.querySelectorAll('*'))];
 for(const element of allElements)for(const attr of Array.from(element.attributes)){
  const key=attr.name.toLowerCase();
  if(key.startsWith('data-epub-resource-')||key==='data-epub-style'||key.startsWith('data-epub-word-')||key==='data-epub-node-start'||key==='data-epub-node-index'||key.startsWith('data-name-image'))element.removeAttribute(attr.name);
  else if(attr.name!==key&&(key==='style'||key.startsWith('data-epub-'))){element.removeAttribute(attr.name);if(!element.hasAttribute(key))element.setAttribute(key,attr.value);}
 }
 const sheets:string[]=[];
 const linkedStyles=new Map<string,Set<string>>();
 // Older split imports could store the same linked CSS more than once.
 for(const style of layout.styles){
  if(style.path!==layout.path){
   const texts=linkedStyles.get(style.path)??new Set<string>();
   if(texts.has(style.text))continue;
   texts.add(style.text);
   linkedStyles.set(style.path,texts);
  }
  sheets.push(await css(style.text,style.path,style.path!==layout.path));
 }
 // Pre-warm multi-image chapters in parallel while keeping resourceBytes budget & deterministic DOM order.
 const prewarmPaths:string[]=[];
 const prewarmSeen=new Set<string>();
 let projectedBytes=resourceBytes;
 for(const element of allElements){
  for(const attribute of Array.from(element.attributes)){
   if(attribute.name.startsWith('data-epub-word-')||!attribute.name.startsWith('data-epub-')||attribute.name==='data-epub-style'||attribute.name.startsWith('data-epub-resource-'))continue;
   const name=attribute.name.slice(10);
   if(name!=='src'&&!(name==='href'&&element.localName==='image')&&name!=='background')continue;
   try{
    const path=resolveEpubPath(layout.path,cssUnescape(attribute.value));
    if(resources.has(path)||resCache.entries.has(path)||prewarmSeen.has(path))continue;
    const entry=pkg.entries.get(path);
    if(!entry||!pkg.documentArchive&&projectedBytes+entry.bytes>32*1048576)continue;
    projectedBytes+=entry.bytes;
    prewarmSeen.add(path);
    prewarmPaths.push(path);
   }catch{}
  }
 }
 if(prewarmPaths.length>=2){
  let nextIdx=0;
  const workerCount=Math.min(4,prewarmPaths.length);
  await Promise.all(Array.from({length:workerCount},async()=>{
   while(nextIdx<prewarmPaths.length){
    signal.throwIfAborted();
    const path=prewarmPaths[nextIdx++];
    const entry=pkg.entries.get(path);
    if(!entry)continue;
    try{await decodeResource(path,entry);}catch{signal.throwIfAborted();}
   }
  }));
 }
 const inlineSheet=new CSSStyleSheet();
 for(const element of allElements){if(element.hasAttribute('style')){inlineSheet.replaceSync(`x{${element.getAttribute('style')}}`);const rule=inlineSheet.cssRules[0] as CSSStyleRule|undefined;element.setAttribute('data-epub-style',await rewrite(rule?.style?.cssText??'',layout.path));element.removeAttribute('style');}for(const attribute of Array.from(element.attributes)){if(attribute.name.startsWith('data-epub-word-')||!attribute.name.startsWith('data-epub-')||attribute.name==='data-epub-style'||attribute.name.startsWith('data-epub-resource-'))continue;const name=attribute.name.slice(10);element.removeAttribute(attribute.name);if(name==='src'||name==='href'&&element.localName==='image'){const url=await resource(layout.path,attribute.value);if(url)element.setAttribute('data-epub-resource-'+name,url.slice(9));}else if(name==='background'){const url=await resource(layout.path,attribute.value);if(url)element.setAttribute('data-epub-resource-background',url.slice(9));}}}
 const content=epubFrameContent(layout,nodes,words,nameImages);
 for(const [index,text] of texts.entries()){
  const {words:ranges,images:plannedImages,start:offset}=content[index],svg=text.parentElement?.namespaceURI==='http://www.w3.org/2000/svg',matches=svg?[]:plannedImages,namespace=svg?'http://www.w3.org/2000/svg':'http://www.w3.org/1999/xhtml',tag=svg?'tspan':'epub-text';
  const fragment=doc.createElementNS(namespace,tag);fragment.setAttribute('data-epub-node-index',String(index));fragment.setAttribute('data-epub-node-start',String(offset));
  const append=(parent:Element,start:number,end:number)=>{let at=start;for(const match of matches){if(match.start<start||match.end>end)continue;parent.append(doc.createTextNode(text.data.slice(at,match.start)));const img=doc.createElementNS('http://www.w3.org/1999/xhtml','img');img.setAttribute('data-name-image','');img.setAttribute('data-name-image-src',match.image.url);img.setAttribute('alt','');img.setAttribute('loading','lazy');img.setAttribute('decoding','async');img.setAttribute('referrerpolicy','no-referrer');parent.append(img,doc.createTextNode(text.data.slice(match.start,match.end)));at=match.end;}parent.append(doc.createTextNode(text.data.slice(at,end)));};
  let at=0;for(const word of ranges){append(fragment,at,word.start);const span=doc.createElementNS(namespace,svg?'tspan':'span');span.setAttribute('data-epub-word-start',String(word.sourceStart));span.setAttribute('data-epub-word-end',String(word.sourceEnd));span.setAttribute('role','button');span.setAttribute('tabindex','0');append(span,word.start,word.end);fragment.append(span);at=word.end;}append(fragment,at,text.length);text.replaceWith(fragment);
 }
 signal.throwIfAborted();const configuration=JSON.stringify({token:nonce,templates:sheets,content,sourceLength:layout.nodes.join('\n').length}).replace(/</g,'\\u003c');
 const csp=`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src blob: https://archives.bulbagarden.net; font-src blob:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`;
 return {html:`<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{box-sizing:border-box;max-width:100%;margin:0;overflow-wrap:break-word}img,svg{max-width:100%;height:auto}${pkg.documentArchive?"img:not([data-name-image]){max-height:var(--document-image-height);object-fit:contain;display:block;margin-inline:auto}":""}table{max-width:100%}[data-name-image]{display:inline-block!important;width:1.6em!important;height:1.6em!important;max-width:1.6em!important;object-fit:contain;vertical-align:middle;margin:0 .15em 0 0}[data-epub-word-start]{cursor:pointer}[data-epub-word-start]:focus-visible{outline:1px solid currentColor}.epub-word-selected{background:#e9bc4d88;box-shadow:inset 0 -2px #a56e00}::highlight(epub-speaking){background:color-mix(in srgb,var(--epub-highlight,#c6a452) 26%,transparent);color:inherit}</style></head>${new XMLSerializer().serializeToString(body)}<script type="application/json">${configuration}</script><script nonce="${nonce}">${trustedBridge}</script></html>`,dispose,resources:assets};
 }catch(error){dispose();throw error;}
}
