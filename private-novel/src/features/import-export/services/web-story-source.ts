import {db} from '../../../core/db';
import type {Chapter} from '../../../core/domain';
import {apiUrl} from '../../../core/runtime-origin';
import {BOOK_SOURCE_PREFIX} from '../../sync-cloud/services/shared-state-local';
import {
  getStv17ExtensionInfo,
  requestStv17WebSource,
  type RemoteTocChapter,
} from '../../names-convert/services/stv17-bridge';

export interface BookSourceMeta {
  url:string;
  updatedAt:number;
  lastCheckedAt?:number;
  lastRemoteCount?:number;
}

export type RemoteMatchResult =
  | {mode:'matched';matchedIndex:number;newChapters:RemoteTocChapter[]}
  | {mode:'count-fallback';matchedIndex:-1;newChapters:RemoteTocChapter[]}
  | {mode:'up-to-date';matchedIndex:number;newChapters:[]};

export function normalizeWebSourceUrl(rawUrl:string):string{
  const trimmed=String(rawUrl||'').trim();
  if(!trimmed||trimmed.length>1000)throw new Error('Link nguồn truyện không hợp lệ.');
  let parsed:URL;
  try{
    parsed=new URL(trimmed);
  }catch{
    throw new Error('Link nguồn truyện phải bắt đầu bằng https:// hoặc http://.');
  }
  if((parsed.protocol!=='http:'&&parsed.protocol!=='https:')||parsed.username||parsed.password){
    throw new Error('Link nguồn truyện chỉ hỗ trợ http:// hoặc https:// và không chứa thông tin đăng nhập.');
  }
  return parsed.href;
}

export async function readBookSource(bookId:string):Promise<BookSourceMeta|undefined>{
  const row=await db.settings.get(BOOK_SOURCE_PREFIX+bookId);
  const val=row?.value as BookSourceMeta|undefined;
  if(!val||typeof val.url!=='string')return undefined;
  return val;
}

export async function saveBookSource(
  bookId:string,
  rawUrl:string,
  stats?:{lastCheckedAt?:number;lastRemoteCount?:number},
):Promise<BookSourceMeta>{
  const url=normalizeWebSourceUrl(rawUrl);
  const next:BookSourceMeta={
    url,
    updatedAt:Date.now(),
    ...(stats?.lastCheckedAt!==undefined?{lastCheckedAt:stats.lastCheckedAt}:{}),
    ...(stats?.lastRemoteCount!==undefined?{lastRemoteCount:stats.lastRemoteCount}:{}),
  };
  await db.settings.put({key:BOOK_SOURCE_PREFIX+bookId,value:next});
  if(typeof window!=='undefined')window.dispatchEvent(new Event('shared-state-changed'));
  return next;
}

export async function clearBookSource(bookId:string):Promise<void>{
  await db.settings.delete(BOOK_SOURCE_PREFIX+bookId);
  if(typeof window!=='undefined')window.dispatchEvent(new Event('shared-state-changed'));
}

export function normalizeChapterTitleKey(title:string):string{
  return String(title||'')
    .replace(/\r\n?/g,'\n')
    .trim()
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g,'')
    .replace(/：/g,':')
    .replace(/\s+/gu,' ')
    .toLowerCase();
}

function titleCandidates(chapter:Pick<Chapter,'title'|'displayTitle'>):string[]{
  const list=[chapter.title,chapter.displayTitle??'']
    .map(normalizeChapterTitleKey)
    .filter(Boolean);
  return [...new Set(list)];
}

/** Match existing local tail chapters against remote TOC to safely identify only genuinely new chapters. */
export function matchNewRemoteChapters(
  before:readonly Pick<Chapter,'title'|'displayTitle'>[],
  remoteToc:readonly RemoteTocChapter[],
):RemoteMatchResult{
  if(!remoteToc.length)return {mode:'up-to-date',matchedIndex:-1,newChapters:[]};
  if(!before.length)return {mode:'count-fallback',matchedIndex:-1,newChapters:[...remoteToc]};

  const remoteKeys=remoteToc.map(c=>normalizeChapterTitleKey(c.title));
  const maxTail=Math.min(5,before.length);
  for(let span=maxTail;span>=1;span--){
    const tail=before.slice(-span).map(titleCandidates);
    for(let i=remoteKeys.length-1;i>=span-1;i--){
      let ok=true;
      for(let j=0;j<span;j++){
        const expected=tail[j];
        const remoteKey=remoteKeys[i-span+1+j];
        if(!expected.length||!expected.includes(remoteKey)){
          ok=false;
          break;
        }
      }
      if(ok){
        const remaining=remoteToc.slice(i+1);
        if(!remaining.length)return {mode:'up-to-date',matchedIndex:i,newChapters:[]};
        return {mode:'matched',matchedIndex:i,newChapters:remaining};
      }
    }
  }

  if(remoteToc.length>before.length){
    return {
      mode:'count-fallback',
      matchedIndex:-1,
      newChapters:remoteToc.slice(before.length),
    };
  }
  return {mode:'up-to-date',matchedIndex:-1,newChapters:[]};
}

async function callServerWebSource(
  action:'toc'|'chapter',
  url:string,
  signal?:AbortSignal,
){
  const response=await fetch(apiUrl('/api/web-source'),{
    method:'POST',
    headers:{'Content-Type':'application/json'},
    credentials:'same-origin',
    body:JSON.stringify({action,url}),
    signal,
  });
  const data=await response.json().catch(()=>({})) as {
    ok?:boolean;
    title?:string;
    chapters?:RemoteTocChapter[];
    text?:string;
    finalUrl?:string;
    message?:string;
    error?:string;
  };
  if(!response.ok||!data.ok){
    throw new Error(data.message||`Không tải được dữ liệu nguồn (HTTP ${response.status}).`);
  }
  return data;
}

export async function fetchRemoteToc(
  rawUrl:string,
  signal?:AbortSignal,
):Promise<{title:string;finalUrl:string;chapters:RemoteTocChapter[];via:'extension'|'server'}>{
  const url=normalizeWebSourceUrl(rawUrl);
  let extensionFailure:string|undefined;
  if(getStv17ExtensionInfo().installed){
    try{
      const extRes=await requestStv17WebSource({action:'toc',url},signal);
      if(extRes.ok&&Array.isArray(extRes.chapters)&&extRes.chapters.length){
        return {
          title:extRes.title||new URL(url).hostname,
          finalUrl:extRes.finalUrl||url,
          chapters:extRes.chapters,
          via:'extension',
        };
      }
      if(extRes.message)extensionFailure=extRes.message;
    }catch(cause){
      if(cause instanceof DOMException&&cause.name==='AbortError')throw cause;
      if(cause instanceof Error)extensionFailure=cause.message;
    }
  }
  try{
    const data=await callServerWebSource('toc',url,signal);
    return {
      title:data.title||new URL(url).hostname,
      finalUrl:data.finalUrl||url,
      chapters:data.chapters??[],
      via:'server',
    };
  }catch(serverError){
    if(serverError instanceof DOMException&&serverError.name==='AbortError')throw serverError;
    if(extensionFailure){
      const serverMsg=serverError instanceof Error?serverError.message:'';
      throw new Error(serverMsg&&serverMsg!==extensionFailure?`${extensionFailure} (${serverMsg})`:extensionFailure);
    }
    throw serverError;
  }
}

export async function fetchRemoteChapter(
  chapterUrl:string,
  signal?:AbortSignal,
):Promise<{title:string;text:string;finalUrl:string}>{
  const url=normalizeWebSourceUrl(chapterUrl);
  let extensionFailure:string|undefined;
  if(getStv17ExtensionInfo().installed){
    try{
      const extRes=await requestStv17WebSource({action:'chapter',url},signal);
      if(extRes.ok&&typeof extRes.text==='string'&&extRes.text.trim()){
        return {
          title:extRes.title||'',
          text:extRes.text,
          finalUrl:extRes.finalUrl||url,
        };
      }
      if(extRes.message)extensionFailure=extRes.message;
    }catch(cause){
      if(cause instanceof DOMException&&cause.name==='AbortError')throw cause;
      if(cause instanceof Error)extensionFailure=cause.message;
    }
  }
  try{
    const data=await callServerWebSource('chapter',url,signal);
    if(typeof data.text!=='string'||!data.text.trim()){
      throw new Error('Nội dung chương trống.');
    }
    return {
      title:data.title||'',
      text:data.text,
      finalUrl:data.finalUrl||url,
    };
  }catch(serverError){
    if(serverError instanceof DOMException&&serverError.name==='AbortError')throw serverError;
    if(extensionFailure)throw new Error(extensionFailure);
    throw serverError;
  }
}
