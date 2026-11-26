import {db,deleteBook} from '../../../core/db';
import {BOOK_METADATA_MAX_CHARS} from '../../../shared/constants/book-metadata';
import {assertStorageBudget} from '../../../core/storage';
import {uid,type Chapter,type ImportJob} from '../../../core/domain';
import {createAlbum,getAlbumRegistry} from '../../library/services/album-registry';
import {commitAlbumImports,normalizeAlbum} from '../../library/services/albums';
import {hasChinese,sanitizeDownloadFilename} from '../../library/services/title-resolver';
import {convertBatchTitles,convertSingleTitle} from '../../names-convert/services/title-converter';
import {
  IMAGE_MARKER_LINE_RE,
  resolveTemporaryImageSrc,
  stripImageMarkers,
  TEMPORARY_IMAGE_MAX_BYTES,
  type TemporaryImage,
} from '../../names-convert/services/temporary-images';
import {hashBlob} from './backup';
import {packageDocument,xmlEscape} from './document-convert';
import {importEpub} from './epub-import';
import {cleanImportedTitle} from './import-advertising';
import {StreamingSplitter,type Part} from './splitter';
import {normalizeWebSourceUrl,saveBookSource} from './web-story-source';

export const DEFAULT_PIXIV_ALBUM='PIXIV';

export interface SaveTemporaryBookInput {
  text:string;
  title?:string;
  author?:string;
  album?:string;
  sourceUrl?:string;
  images?:readonly TemporaryImage[];
  onProgress?:(status:{message:string;percent:number})=>void;
  signal?:AbortSignal;
}

export interface SaveTemporaryBookResult {
  bookId:string;
  title:string;
  album:string;
  format:'txt'|'epub';
  chapterCount:number;
  imageCount:number;
  failedImageCount:number;
}

function clipBookMeta(value:string):string{
  let clipped=value.slice(0,BOOK_METADATA_MAX_CHARS).trim();
  if(/[\uD800-\uDBFF]$/.test(clipped))clipped=clipped.slice(0,-1);
  return clipped;
}

function stripXmlInvalidChars(text:string):string{
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\uFFFE\uFFFF]/g,'');
}

export function inferTemporaryBookTitle(text:string,explicitTitle?:string):string{
  const explicit=String(explicitTitle||'').trim();
  if(explicit)return clipBookMeta(cleanImportedTitle(explicit));
  const clean=stripImageMarkers(text);
  for(const rawLine of clean.split(/\r?\n/)){
    const trimmed=rawLine.trim();
    if(!trimmed)continue;
    const bracketed=/^【(.+?)】$/.exec(trimmed);
    const candidate=(bracketed?.[1]??trimmed).slice(0,120).trim();
    if(candidate)return clipBookMeta(cleanImportedTitle(candidate));
  }
  return `Pixiv ${new Date().toISOString().slice(0,10)}`;
}

async function ensureAlbumExists(albumName:string):Promise<string>{
  const normalized=normalizeAlbum(albumName)??DEFAULT_PIXIV_ALBUM;
  const registry=await getAlbumRegistry();
  if(!registry.albums.some(a=>a.name===normalized)){
    try{
      await createAlbum(normalized);
    }catch(cause){
      if(!(cause instanceof Error&&cause.message.includes('đã tồn tại'))){
        throw cause;
      }
    }
  }
  return normalized;
}

function sniffRasterExtension(bytes:Uint8Array):'png'|'jpg'|'webp'|null{
  if(
    bytes.length>=24&&
    bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71&&
    bytes[4]===13&&bytes[5]===10&&bytes[6]===26&&bytes[7]===10
  ){
    return 'png';
  }
  if(bytes.length>=4&&bytes[0]===255&&bytes[1]===216){
    return 'jpg';
  }
  if(
    bytes.length>=12&&
    bytes[0]===82&&bytes[1]===73&&bytes[2]===70&&bytes[3]===70&&
    bytes[8]===87&&bytes[9]===69&&bytes[10]===66&&bytes[11]===80
  ){
    return 'webp';
  }
  return null;
}

function decodeBase64DataUrl(dataUrl:string):Uint8Array|null{
  const match=/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl.trim());
  if(!match)return null;
  const b64=match[1];
  if(typeof Buffer!=='undefined'){
    return new Uint8Array(Buffer.from(b64,'base64'));
  }
  const bin=atob(b64);
  const bytes=new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
  return bytes;
}

async function rasterizeToPng(bytes:Uint8Array):Promise<Uint8Array|null>{
  if(typeof createImageBitmap!=='function'||typeof document==='undefined')return null;
  const copy=new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const bitmap=await createImageBitmap(new Blob([copy]));
  try{
    if(!bitmap.width||!bitmap.height||bitmap.width*bitmap.height>16_000_000)return null;
    const canvas=document.createElement('canvas');
    canvas.width=bitmap.width;
    canvas.height=bitmap.height;
    const ctx=canvas.getContext('2d');
    if(!ctx)return null;
    ctx.drawImage(bitmap,0,0);
    const pngBlob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/png'));
    if(!pngBlob||!pngBlob.size||pngBlob.size>TEMPORARY_IMAGE_MAX_BYTES)return null;
    return new Uint8Array(await pngBlob.arrayBuffer());
  }catch{
    return null;
  }finally{
    bitmap.close();
  }
}

async function fetchImageBytes(
  image:TemporaryImage,
  signal?:AbortSignal,
):Promise<{ext:'png'|'jpg'|'webp';data:Uint8Array}|null>{
  signal?.throwIfAborted();
  let bytes:Uint8Array|null=null;
  if(image.dataUrl){
    bytes=decodeBase64DataUrl(image.dataUrl);
  }
  if(!bytes){
    const src=resolveTemporaryImageSrc(image);
    if(!src)return null;
    const timeoutController=new AbortController();
    const timer=setTimeout(()=>timeoutController.abort(),15000);
    const onAbort=()=>timeoutController.abort();
    signal?.addEventListener('abort',onAbort,{once:true});
    try{
      const response=await fetch(src,{credentials:'same-origin',signal:timeoutController.signal});
      if(!response.ok){
        await response.body?.cancel().catch(()=>{});
        return null;
      }
      const buf=await response.arrayBuffer();
      bytes=new Uint8Array(buf);
    }catch{
      signal?.throwIfAborted();
      return null;
    }finally{
      clearTimeout(timer);
      signal?.removeEventListener('abort',onAbort);
    }
  }

  if(!bytes||!bytes.byteLength||bytes.byteLength>TEMPORARY_IMAGE_MAX_BYTES)return null;
  const ext=sniffRasterExtension(bytes);
  if(ext)return {ext,data:bytes};
  const converted=await rasterizeToPng(bytes);
  return converted?{ext:'png',data:converted}:null;
}

export async function saveTemporaryBookToAlbum(input:SaveTemporaryBookInput):Promise<SaveTemporaryBookResult>{
  const signal=input.signal??new AbortController().signal;
  signal.throwIfAborted();

  const rawText=String(input.text||'').replace(/\r\n?/g,'\n').trim();
  const inputImages=input.images??[];
  if(!rawText&&!inputImages.length){
    throw new Error('Chưa có văn bản hoặc ảnh để lưu.');
  }

  const title=inferTemporaryBookTitle(rawText,input.title);
  const author=clipBookMeta(String(input.author||'').trim());
  const album=await ensureAlbumExists(input.album?.trim()||DEFAULT_PIXIV_ALBUM);

  let normalizedSourceUrl='';
  if(input.sourceUrl?.trim()){
    try{
      normalizedSourceUrl=normalizeWebSourceUrl(input.sourceUrl);
    }catch{
      normalizedSourceUrl='';
    }
  }

  const assetByImageId=new Map<string,{assetName:string;alt:string;kind:TemporaryImage['kind']}>();
  const assets:Record<string,Uint8Array>={};
  let failedImageCount=0;

  if(inputImages.length>0){
    input.onProgress?.({message:'Đang chuẩn bị ảnh đính kèm…',percent:10});
    let totalAssetBytes=0;
    for(const [idx,img] of inputImages.entries()){
      signal.throwIfAborted();
      const loaded=await fetchImageBytes(img,signal).catch(err=>{
        signal.throwIfAborted();
        void err;
        return null;
      });
      if(!loaded){
        failedImageCount++;
        continue;
      }
      if(totalAssetBytes+loaded.data.byteLength>112*1048576){
        failedImageCount++;
        continue;
      }
      totalAssetBytes+=loaded.data.byteLength;
      const assetName=`image${assetByImageId.size}.${loaded.ext}`;
      assets[assetName]=loaded.data;
      assetByImageId.set(img.id.toLowerCase(),{assetName,alt:img.alt||`Ảnh ${idx+1}`,kind:img.kind});
    }
  }

  if(assetByImageId.size>0){
    const parts:Part[]=[];
    const sourceForSplit=rawText||title;
    const splitter=new StreamingSplitter(title,part=>parts.push(part),undefined,64000,true);
    splitter.feed(sourceForSplit,true);
    if(!parts.length)parts.push({title,text:sourceForSplit});

    const placedIds=new Set<string>();
    const sections=parts.map(part=>{
      const blocks:string[]=[];
      for(const rawLine of part.text.split('\n')){
        const m=IMAGE_MARKER_LINE_RE.exec(rawLine);
        if(m?.[1]){
          const key=m[1].toLowerCase();
          const asset=assetByImageId.get(key);
          if(asset){
            placedIds.add(key);
            blocks.push(`<figure class="pixiv-inline-image" style="margin:1em 0;text-align:center;"><img src="${asset.assetName}" alt="${xmlEscape(stripXmlInvalidChars(asset.alt))}"/></figure>`);
          }
          continue;
        }
        const safeLine=stripXmlInvalidChars(rawLine).trim();
        if(safeLine)blocks.push(`<p>${xmlEscape(safeLine)}</p>`);
      }
      return {title:part.title||title,html:blocks.join('\n')};
    });

    const leadingCovers:string[]=[];
    const trailingImgs:string[]=[];
    for(const img of inputImages){
      const key=img.id.toLowerCase();
      const asset=assetByImageId.get(key);
      if(!asset||placedIds.has(key))continue;
      const fig=`<figure class="pixiv-inline-image" style="margin:1em 0;text-align:center;"><img src="${asset.assetName}" alt="${xmlEscape(stripXmlInvalidChars(asset.alt))}"/></figure>`;
      if(img.kind==='cover')leadingCovers.push(fig);
      else trailingImgs.push(fig);
    }
    if(leadingCovers.length)sections[0].html=[...leadingCovers,sections[0].html].filter(Boolean).join('\n');
    if(trailingImgs.length)sections[sections.length-1].html=[sections[sections.length-1].html,...trailingImgs].filter(Boolean).join('\n');
    if(sections.every(s=>!s.html.trim()))sections[0].html='<p></p>';

    const epubFile=packageDocument({sections,assets},title,author);
    const staged=await importEpub(
      epubFile,
      title,
      status=>input.onProgress?.(status),
      signal,
      {dedupe:'none'},
    );
    try{
      if(hasChinese(title)){
        const converted=await convertSingleTitle(title).catch(()=>'');
        if(converted&&converted!==title){
          await db.books.update(staged.id,{displayTitle:converted});
        }
      }
      await commitAlbumImports([staged.id],album);
    }catch(error){
      await deleteBook(staged.id).catch(()=>{});
      throw error;
    }
    if(normalizedSourceUrl){
      await saveBookSource(staged.id,normalizedSourceUrl).catch(()=>{});
    }
    if(typeof window!=='undefined')window.dispatchEvent(new Event('shared-state-changed'));
    return {
      bookId:staged.id,
      title,
      album,
      format:'epub',
      chapterCount:sections.length,
      imageCount:assetByImageId.size,
      failedImageCount,
    };
  }

  const cleanText=stripImageMarkers(rawText);
  if(!cleanText){
    throw new Error('Không tải được ảnh và không có văn bản để lưu.');
  }

  input.onProgress?.({message:'Đang chia chương và chuẩn bị TXT…',percent:35});
  const parts:Part[]=[];
  const splitter=new StreamingSplitter(title,part=>parts.push(part),undefined,64000,true);
  splitter.feed(cleanText,true);
  if(!parts.length)parts.push({title,text:cleanText});

  const fileName=`${sanitizeDownloadFilename(title)}`;
  const txtFile=new File([cleanText],fileName,{type:'text/plain;charset=utf-8'});
  const estimate=typeof navigator==='undefined'?undefined:await navigator.storage?.estimate?.();
  assertStorageBudget(estimate,txtFile.size);

  const [sha256,bookDisplayTitle,chapterDisplayTitles,sourceDisplayName]=await Promise.all([
    hashBlob(txtFile),
    hasChinese(title)?convertSingleTitle(title).catch(()=>title):Promise.resolve(undefined),
    convertBatchTitles(parts.map(p=>p.title)).catch(()=>parts.map(p=>p.title)),
    hasChinese(title)?convertSingleTitle(title).then(v=>sanitizeDownloadFilename(v)).catch(()=>undefined):Promise.resolve(undefined),
  ]);
  signal.throwIfAborted();

  const bookId=uid();
  const sourceId=uid();
  const jobId=uid();
  const now=Date.now();
  const chars=parts.reduce((sum,p)=>sum+p.text.length,0);
  const chapters:Chapter[]=parts.map((part,order)=>{
    const display=hasChinese(part.title)&&chapterDisplayTitles[order]&&chapterDisplayTitles[order]!==part.title
      ?chapterDisplayTitles[order]
      :undefined;
    return {
      id:uid(),
      bookId,
      order,
      title:part.title||title,
      ...(display?{displayTitle:display}:{}),
      text:part.text,
      revision:1,
      sourceId,
    };
  });
  const job:ImportJob={
    jobId,
    bookId,
    phase:'preview',
    totalFiles:1,
    processedFiles:1,
    processedBytes:txtFile.size,
    checkpoint:1,
    duplicateFiles:[],
    updatedAt:now,
  };

  try{
    await db.transaction('rw',[db.books,db.chapters,db.sources,db.importJobs],async()=>{
      signal.throwIfAborted();
      await db.books.add({
        id:bookId,
        title,
        ...(bookDisplayTitle&&bookDisplayTitle!==title?{displayTitle:bookDisplayTitle}:{}),
        author,
        createdAt:now,
        updatedAt:now,
        status:'staging',
        chapterCount:chapters.length,
        charCount:chars,
      });
      await db.chapters.bulkAdd(chapters);
      await db.sources.add({
        id:sourceId,
        bookId,
        name:fileName,
        ...(sourceDisplayName?{displayName:sourceDisplayName}:{}),
        relativePath:fileName,
        encoding:'utf-8',
        sha256,
        bytes:txtFile.size,
        blob:txtFile,
      });
      await db.importJobs.add(job);
    });
    await commitAlbumImports([bookId],album);
  }catch(error){
    await deleteBook(bookId).catch(()=>{});
    throw error;
  }

  if(normalizedSourceUrl){
    await saveBookSource(bookId,normalizedSourceUrl).catch(()=>{});
  }
  if(typeof window!=='undefined')window.dispatchEvent(new Event('shared-state-changed'));

  return {
    bookId,
    title,
    album,
    format:'txt',
    chapterCount:chapters.length,
    imageCount:0,
    failedImageCount,
  };
}
