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
    .replace(/[‘’“”「」『』]/g,"'")
    .replace(/[，、]/g,',')
    .replace(/：/g,':')
    .replace(/？/g,'?')
    .replace(/！/g,'!')
    .replace(/。/g,'.')
    .replace(/^第\s*(\d+)\s*([章节回卷话篇])\s*[:.,\-—–]?\s*/u,'第$1$2 ')
    .replace(/\s+/gu,' ')
    .trim()
    .toLowerCase();
}

const CN_DIGITS:Record<string,number>={'零':0,'〇':0,'一':1,'二':2,'两':2,'兩':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9};
const CN_UNITS:Record<string,number>={'十':10,'百':100,'千':1000,'万':10000,'萬':10000};

function parseChineseChapterNumber(raw:string):number|null{
  const text=raw.trim();
  if(!text)return null;
  if(/^\d+$/.test(text)){
    const n=Number(text);
    return Number.isSafeInteger(n)&&n>0?n:null;
  }
  let total=0,section=0,num=0;
  for(const ch of text){
    if(Object.prototype.hasOwnProperty.call(CN_DIGITS,ch)){
      num=CN_DIGITS[ch];
    }else if(Object.prototype.hasOwnProperty.call(CN_UNITS,ch)){
      const unit=CN_UNITS[ch];
      if(unit===10000){
        section=(section+num)*unit;
        total+=section;
        section=0;
        num=0;
      }else{
        section+=(num||(unit===10&&section===0?1:0))*unit;
        num=0;
      }
    }else{
      return null;
    }
  }
  const result=total+section+num;
  return Number.isSafeInteger(result)&&result>0?result:null;
}

export function extractChapterNumber(title:string):number|null{
  const clean=String(title||'')
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g,'')
    .trim();
  if(!clean)return null;
  const cnMatch=/第\s*([0-9零〇一二两兩三四五六七八九十百千万萬]+)\s*[章节回卷話话篇]/u.exec(clean);
  if(cnMatch){
    const parsed=parseChineseChapterNumber(cnMatch[1]);
    if(parsed!==null)return parsed;
  }
  const viEnMatch=/(?:^|[\s.,·•…\-—–_~*#【\[（(])(?:chương|chuong|hồi|hoi|phần|phan|chapter|ch\.?)\s*(\d{1,6})(?=$|[\s:：.,、\-—–)\]】])/iu.exec(clean);
  if(viEnMatch){
    const n=Number(viEnMatch[1]);
    if(Number.isSafeInteger(n)&&n>0)return n;
  }
  const bareMatch=/^(?:[\s.,·•…\-—–_~*#【\[（(]+|(?:正文|vip)\s*)*(\d{1,6})(?:[章节回卷話话篇])?(?=$|[\s:：.,、\-—–)\]】])/iu.exec(clean);
  if(bareMatch){
    const n=Number(bareMatch[1]);
    if(Number.isSafeInteger(n)&&n>0)return n;
  }
  return null;
}

export function stripChapterPrefix(title:string):string{
  const norm=normalizeChapterTitleKey(title);
  if(!norm)return '';
  const stripped=norm
    .replace(/^(?:[\s.,·•…\-—–_~*#【\[（(]+|(?:正文|vip)\s*)*/u,'')
    .replace(/^第\s*[0-9零〇一二两兩三四五六七八九十百千万萬]+\s*[章节回卷話话篇]\s*[:.,\-—–]?\s*/u,'')
    .replace(/^(?:chương|chuong|hồi|hoi|phần|phan|chapter|ch\.?)\s*\d{1,6}\s*[:.,\-—–]?\s*/iu,'')
    .replace(/^\d{1,6}(?:[章节回卷話话篇])?(?=$|[\s:.,\-—–)\]】])\s*[:.,\-—–)\]】]*\s*/u,'')
    .replace(/^[\s:.,\-—–)\]】]+/u,'')
    .trim();
  return stripped;
}

function titleCandidates(chapter:Pick<Chapter,'title'|'displayTitle'>):string[]{
  const list=[chapter.title,chapter.displayTitle??'']
    .map(normalizeChapterTitleKey)
    .filter(Boolean);
  return [...new Set(list)];
}

function strippedTitleCandidates(chapter:Pick<Chapter,'title'|'displayTitle'>):string[]{
  const list=[chapter.title,chapter.displayTitle??'']
    .map(stripChapterPrefix)
    .filter(Boolean);
  return [...new Set(list)];
}

function chapterNumberOf(chapter:Pick<Chapter,'title'|'displayTitle'>):number|null{
  return extractChapterNumber(chapter.title)??extractChapterNumber(chapter.displayTitle??'');
}

/** Match existing local tail chapters against remote TOC to safely identify only genuinely new chapters. */
export function matchNewRemoteChapters(
  before:readonly Pick<Chapter,'title'|'displayTitle'>[],
  remoteToc:readonly RemoteTocChapter[],
):RemoteMatchResult{
  if(!remoteToc.length)return {mode:'up-to-date',matchedIndex:-1,newChapters:[]};
  if(!before.length)return {mode:'count-fallback',matchedIndex:-1,newChapters:[...remoteToc]};

  // Tier 1a: Exact normalized title sequence at the tail (handles colon/CJK punctuation variations).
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

  // Tier 1b: Stripped title-body match (same chapter title text with different number prefixes, e.g. "第1806章 兴师问罪" vs "1806 兴师问罪").
  const remoteBodies=remoteToc.map(c=>stripChapterPrefix(c.title));
  const remoteNums=remoteToc.map(c=>extractChapterNumber(c.title));
  for(let span=maxTail;span>=1;span--){
    const tail=before.slice(-span).map(strippedTitleCandidates);
    if(tail.some(cands=>!cands.length||(span===1&&cands.every(c=>c.length<2))))continue;
    const hits:number[]=[];
    for(let i=span-1;i<remoteBodies.length;i++){
      let ok=true;
      for(let j=0;j<span;j++){
        const body=remoteBodies[i-span+1+j];
        if(!body||!tail[j].includes(body)){ok=false;break;}
      }
      if(ok)hits.push(i);
    }
    if(hits.length===1){
      const idx=hits[0];
      const localLastNum=chapterNumberOf(before[before.length-1]);
      const remoteLastNum=remoteNums[idx];
      if(localLastNum!==null&&remoteLastNum!==null&&localLastNum!==remoteLastNum)continue;
      const remaining=remoteToc.slice(idx+1);
      if(!remaining.length)return {mode:'up-to-date',matchedIndex:idx,newChapters:[]};
      return {mode:'matched',matchedIndex:idx,newChapters:remaining};
    }
  }

  // Tier 2: Cross-language chapter-number sequence match (e.g. "Chương 1815..1816" / ".... 1806 ..." vs "第1815章..第1816章" / "1806 ...").
  const localTailNums:number[]=[];
  for(let idx=before.length-1;idx>=0&&localTailNums.length<5;idx--){
    const n=chapterNumberOf(before[idx]);
    if(n===null)break;
    if(localTailNums.length&&localTailNums[0]===n)continue; // collapse split parts like (1/2), (2/2)
    localTailNums.unshift(n);
  }
  if(localTailNums.length>=2){
    const minSpan=localTailNums.length>=3?3:(localTailNums[localTailNums.length-1]>=20?2:3);
    for(let span=localTailNums.length;span>=minSpan;span--){
      const tail=localTailNums.slice(-span);
      const hits:number[]=[];
      for(let i=span-1;i<remoteNums.length;i++){
        let ok=true;
        for(let j=0;j<span;j++){
          if(remoteNums[i-span+1+j]!==tail[j]){ok=false;break;}
        }
        if(ok)hits.push(i);
      }
      if(hits.length===1){
        const idx=hits[0];
        const remaining=remoteToc.slice(idx+1);
        if(!remaining.length)return {mode:'up-to-date',matchedIndex:idx,newChapters:[]};
        return {mode:'matched',matchedIndex:idx,newChapters:remaining};
      }
    }
  }

  // Tier 3: Single chapter-number anchor fallback (asks confirmation, but avoids blind index drift).
  if(localTailNums.length>=1){
    const lastNum=localTailNums[localTailNums.length-1];
    const hits:number[]=[];
    for(let i=0;i<remoteNums.length;i++){
      if(remoteNums[i]===lastNum)hits.push(i);
    }
    if(hits.length===1){
      const idx=hits[0];
      const remaining=remoteToc.slice(idx+1);
      if(!remaining.length)return {mode:'up-to-date',matchedIndex:idx,newChapters:[]};
      return {mode:'count-fallback',matchedIndex:-1,newChapters:remaining};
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
