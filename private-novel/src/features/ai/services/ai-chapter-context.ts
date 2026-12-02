import {db} from '../../../core/db';
import {isHiddenChapter} from '../../../core/domain';
import type {AiTranslationFormat,AiTranslationStore,DurableAiContextSummary} from './ai-translation-store';

export const AI_CTX_START_MARKER='<<<THU_PHONG_CTX_V1>>>';
export const AI_CTX_END_MARKER='<<<END_THU_PHONG_CTX_V1>>>';
export const AI_CHAPTER_SUMMARY_MAX_CHARS=420;
export const AI_CHAPTER_CONTEXT_MAX_CHARS=900;

const encoder=new TextEncoder();

async function sha256Hex(text:string):Promise<string>{
  const buf=await crypto.subtle.digest('SHA-256',encoder.encode(text));
  return Array.from(new Uint8Array(buf),b=>b.toString(16).padStart(2,'0')).join('');
}

export interface ChapterContextSnapshot {
  text:string;
  fingerprint:string;
  chapterIds:string[];
}

/**
 * Strips an optional model-emitted trailing summary block while guaranteeing
 * that source text containing the same sentinel is never corrupted.
 */
export function extractAiSummaryTrailer(output:string,sourceText=''):{text:string;summary?:string}{
  if(!output||sourceText.includes(AI_CTX_START_MARKER))return {text:output};
  const start=output.lastIndexOf(AI_CTX_START_MARKER);
  if(start<0)return {text:output};
  const afterStart=start+AI_CTX_START_MARKER.length;
  const end=output.indexOf(AI_CTX_END_MARKER,afterStart);
  const rawSummary=(end>=0?output.slice(afterStart,end):output.slice(afterStart)).trim();
  const tailAfterEnd=end>=0?output.slice(end+AI_CTX_END_MARKER.length).trim():'';
  // Only strip when the marker appears as a trailing metadata block.
  if(tailAfterEnd)return {text:output};
  const cleanText=output.slice(0,start).trimEnd();
  if(!cleanText)return {text:output};
  const summary=normalizeSummaryText(rawSummary,AI_CHAPTER_SUMMARY_MAX_CHARS);
  return {text:cleanText,...(summary?{summary}:{})};
}

function partialMarkerHoldLength(text:string):number{
  const maxCheck=Math.min(text.length,AI_CTX_START_MARKER.length-1);
  for(let len=maxCheck;len>=1;len--){
    if(AI_CTX_START_MARKER.startsWith(text.slice(text.length-len)))return len;
  }
  return 0;
}

/**
 * Streaming filter that withholds ONLY an active partial prefix of the marker
 * (0-char delay for normal prose) so a marker split across chunks never leaks.
 */
export function createAiSummaryStreamFilter(sourceText=''){
  const enabled=!sourceText.includes(AI_CTX_START_MARKER);
  let buffer='';
  let inMetadata=false;
  let metadata='';
  return {
    push(chunk:string):string{
      if(!chunk)return '';
      if(!enabled)return chunk;
      if(inMetadata){
        metadata+=chunk;
        return '';
      }
      buffer+=chunk;
      const idx=buffer.indexOf(AI_CTX_START_MARKER);
      if(idx>=0){
        const emit=buffer.slice(0,idx).trimEnd();
        metadata=buffer.slice(idx);
        buffer='';
        inMetadata=true;
        return emit;
      }
      const holdLen=partialMarkerHoldLength(buffer);
      if(holdLen===0){
        const emit=buffer;
        buffer='';
        return emit;
      }
      const safeEnd=buffer.length-holdLen;
      const emit=buffer.slice(0,safeEnd);
      buffer=buffer.slice(safeEnd);
      return emit;
    },
    finish():{tail:string;summary?:string}{
      if(!enabled){
        const tail=buffer;
        buffer='';
        return {tail};
      }
      if(inMetadata){
        const parsed=extractAiSummaryTrailer(`x\n${metadata}`,sourceText);
        return {tail:'',...(parsed.summary?{summary:parsed.summary}:{})};
      }
      const tail=buffer;
      buffer='';
      return {tail};
    },
  };
}

export function normalizeSummaryText(raw:string,maxChars=AI_CHAPTER_SUMMARY_MAX_CHARS):string{
  const collapsed=raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,'').replace(/\s+/g,' ').trim();
  if(!collapsed)return '';
  if(collapsed.length<=maxChars)return collapsed;
  const cut=collapsed.slice(0,maxChars);
  const lastSpace=cut.lastIndexOf(' ');
  return (lastSpace>maxChars*0.6?cut.slice(0,lastSpace):cut).trimEnd()+'…';
}

function decodeProseForSummary(resultText:string,format:AiTranslationFormat):string{
  if(format!=='epub')return resultText;
  const trimmed=resultText.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/,'$1');
  if(!trimmed.startsWith('{'))return resultText;
  try{
    const parsed=JSON.parse(trimmed) as Record<string,unknown>;
    if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed)){
      return Object.values(parsed).filter((v):v is string=>typeof v==='string'&&v.trim().length>0).join('\n');
    }
  }catch{/* Fallback to plain text */}
  return resultText;
}

function takeSentenceSnippet(text:string,maxChars:number):string{
  const cleaned=text.replace(/\s+/g,' ').trim();
  if(cleaned.length<=maxChars)return cleaned;
  const slice=cleaned.slice(0,maxChars);
  const boundary=Math.max(slice.lastIndexOf('. '),slice.lastIndexOf('! '),slice.lastIndexOf('? '),slice.lastIndexOf('… '));
  if(boundary>=maxChars*0.45)return slice.slice(0,boundary+1).trim();
  const space=slice.lastIndexOf(' ');
  return (space>=maxChars*0.5?slice.slice(0,space):slice).trimEnd()+'…';
}

/**
 * Deterministic, zero-extra-API-call summary synthesizer for completed TXT/EPUB chapters.
 * Captures opening scene, key character mentions, and closing narrative beat.
 */
export function synthesizeLocalChapterSummary(
  translatedResult:string,
  options?:{title?:string;format?:AiTranslationFormat;maxChars?:number},
):string{
  const maxChars=options?.maxChars??AI_CHAPTER_SUMMARY_MAX_CHARS;
  const prose=decodeProseForSummary(translatedResult,options?.format??'txt');
  const paragraphs=prose.split(/\r?\n+/).map(p=>p.trim()).filter(p=>/[\p{L}\p{N}]/u.test(p));
  if(!paragraphs.length)return '';
  const parts:string[]=[];
  if(options?.title?.trim())parts.push(`[${options.title.trim().slice(0,60)}]`);
  if(paragraphs.length===1){
    parts.push(takeSentenceSnippet(paragraphs[0],Math.max(80,maxChars-70)));
  }else{
    const opening=takeSentenceSnippet(paragraphs[0],150);
    const closing=takeSentenceSnippet(paragraphs[paragraphs.length-1],180);
    parts.push(opening);
    if(closing!==opening)parts.push(`Cuối chương: ${closing}`);
  }
  return normalizeSummaryText(parts.join(' '),maxChars);
}

export function validContextSummary(value:unknown):value is DurableAiContextSummary{
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const v=value as Partial<DurableAiContextSummary>;
  return v.version===1
    &&typeof v.summary==='string'&&v.summary.trim().length>0&&v.summary.length<=600
    &&typeof v.translationSha256==='string'&&/^[a-f0-9]{64}$/.test(v.translationSha256)
    &&(v.source==='model'||v.source==='local')
    &&typeof v.savedAt==='number'&&Number.isFinite(v.savedAt)&&v.savedAt>=0;
}

/**
 * Loads a local-only cross-chapter context snapshot from up to 2 preceding
 * completed chapters in the current book's chapter order. Never triggers AI calls,
 * never blocks if missing, and never touches cloud sync state.
 */
export async function loadPreviousChapterContextSnapshot(
  bookId:string,
  chapterId:string,
  store:Pick<AiTranslationStore,'getEntry'>,
  options?:{signal?:AbortSignal;maxPrevious?:number;maxChars?:number},
):Promise<ChapterContextSnapshot|undefined>{
  try{
    if(options?.signal?.aborted)return undefined;
    const book=await db.books.get(bookId);
    if(!book||book.status!=='ready'||isHiddenChapter(book,chapterId))return undefined;
    const chapters=(await db.chapters.where('bookId').equals(bookId).toArray())
      .filter(c=>!isHiddenChapter(book,c.id))
      .sort((a,b)=>a.order-b.order);
    const currentIndex=chapters.findIndex(c=>c.id===chapterId);
    if(currentIndex<=0)return undefined;
    const maxPrevious=Math.max(1,Math.min(3,options?.maxPrevious??2));
    const maxChars=Math.min(AI_CHAPTER_CONTEXT_MAX_CHARS,options?.maxChars??AI_CHAPTER_CONTEXT_MAX_CHARS);
    const candidates=chapters.slice(Math.max(0,currentIndex-maxPrevious),currentIndex);
    const lines:string[]=[];
    const chapterIds:string[]=[];
    for(const prev of candidates){
      if(options?.signal?.aborted)return undefined;
      const entry=await store.getEntry(bookId,prev.id,options?.signal);
      if(!entry||entry.revision!==prev.revision)continue;
      const liveSha=await sha256Hex(prev.text);
      if(entry.sourceSha256!==liveSha)continue;
      const summary=entry.contextSummary?.summary
        ||synthesizeLocalChapterSummary(entry.response.result,{title:prev.displayTitle||prev.title,format:entry.format,maxChars:Math.floor(maxChars/candidates.length)});
      if(!summary)continue;
      lines.push(summary);
      chapterIds.push(prev.id);
    }
    if(!lines.length)return undefined;
    const text=normalizeSummaryText(lines.join('\n'),maxChars);
    if(!text)return undefined;
    const fingerprint=await sha256Hex(JSON.stringify([chapterIds,text]));
    return {text,fingerprint,chapterIds};
  }catch{
    return undefined;
  }
}
