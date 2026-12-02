import type {Chapter,NameEntry} from '../../../core/domain';
import {nameSourceKey,parseNameValue} from '../../names-convert/services/name-images';
import {validAiTextMap,type AiTextMap} from './ai-text-map';

export type AiQaIssueKind='residual_hanzi'|'missing_epub_id'|'empty_segment'|'name_mismatch';

export interface AiQaTargetSegment {
  index:number;
  format:'txt'|'epub';
  epubNodeIndex?:number;
  sourceStart:number;
  sourceEnd:number;
  translatedStart:number;
  translatedEnd:number;
  sourceText:string;
  translatedText:string;
  canRetranslate:boolean;
  reasonCannotRetranslate?:string;
}

export interface AiQaIssue {
  id:string;
  kind:AiQaIssueKind;
  title:string;
  detail:string;
  segmentIndex:number;
  epubNodeIndex?:number;
  sourceExcerpt:string;
  convertExcerpt?:string;
  translatedExcerpt:string;
  canRetranslate:boolean;
  reasonCannotRetranslate?:string;
  segment:AiQaTargetSegment;
}

export interface AiQaScanInput {
  bookId:string;
  chapter:Pick<Chapter,'id'|'revision'|'text'|'epub'>;
  translatedText:string;
  translatedNodes?:string[];
  textMap?:AiTextMap;
  convertText?:string;
  names:readonly Pick<NameEntry,'key'|'value'>[];
}

const HAN_RUN=/\p{Script=Han}+/gu;
const HAS_WORD=/[\p{L}\p{N}]/u;

function splitParagraphSpans(text:string):{start:number;end:number;text:string}[]{
  const spans:{start:number;end:number;text:string}[]=[];
  const re=/[^\n]+/g;
  for(const match of text.matchAll(re)){
    const slice=match[0];
    if(slice.trim())spans.push({start:match.index!,end:match.index!+slice.length,text:slice});
  }
  return spans;
}

/** Builds deterministic segment mappings for QA and safe single-segment retranslation. */
export function buildQaTargetSegments(input:AiQaScanInput):AiQaTargetSegment[]{
  const {chapter,translatedText,translatedNodes,textMap}=input;
  if(chapter.epub){
    const srcNodes=chapter.epub.nodes;
    const outNodes=translatedNodes??translatedText.split('\n');
    const segments:AiQaTargetSegment[]=[];
    let srcOff=0,trOff=0;
    for(let i=0;i<srcNodes.length;i++){
      const src=srcNodes[i]??'';
      const tr=outNodes[i]??'';
      segments.push({
        index:i,
        format:'epub',
        epubNodeIndex:i,
        sourceStart:srcOff,
        sourceEnd:srcOff+src.length,
        translatedStart:trOff,
        translatedEnd:trOff+tr.length,
        sourceText:src,
        translatedText:tr,
        canRetranslate:src.trim().length>0,
        ...(src.trim().length?{}:{reasonCannotRetranslate:'Đoạn nguồn EPUB trống.'}),
      });
      srcOff+=src.length+1;
      trOff+=tr.length+1;
    }
    return segments;
  }

  // TXT path 1: authoritative textMap recorded when the AI translation was assembled.
  if(textMap&&validAiTextMap(textMap,translatedText.length,chapter.text.length)){
    return textMap.spans.map((span,index)=>{
      const src=chapter.text.slice(span.sourceStart,span.sourceEnd);
      const tr=translatedText.slice(span.translatedStart,span.translatedEnd);
      return {
        index,
        format:'txt' as const,
        sourceStart:span.sourceStart,
        sourceEnd:span.sourceEnd,
        translatedStart:span.translatedStart,
        translatedEnd:span.translatedEnd,
        sourceText:src,
        translatedText:tr,
        canRetranslate:src.trim().length>0,
        ...(src.trim().length?{}:{reasonCannotRetranslate:'Đoạn nguồn trống.'}),
      };
    });
  }

  // TXT path 2: exact 1-to-1 paragraph alignment (unique target span when counts match).
  const srcParas=splitParagraphSpans(chapter.text);
  const trParas=splitParagraphSpans(translatedText);
  if(srcParas.length>0&&srcParas.length===trParas.length){
    return srcParas.map((src,index)=>{
      const tr=trParas[index];
      return {
        index,
        format:'txt' as const,
        sourceStart:src.start,
        sourceEnd:src.end,
        translatedStart:tr.start,
        translatedEnd:tr.end,
        sourceText:src.text,
        translatedText:tr.text,
        canRetranslate:true,
      };
    });
  }

  // TXT path 3: legacy translation without unique mapping -> QA & compare allowed,
  // but single-segment replacement is disabled to prevent corrupting merged/split text.
  return trParas.map((tr,index)=>{
    const approxSrc=srcParas[Math.min(index,Math.max(0,srcParas.length-1))];
    return {
      index,
      format:'txt' as const,
      sourceStart:approxSrc?.start??0,
      sourceEnd:approxSrc?.end??0,
      translatedStart:tr.start,
      translatedEnd:tr.end,
      sourceText:approxSrc?.text??'',
      translatedText:tr.text,
      canRetranslate:false,
      reasonCannotRetranslate:'Bản dịch cũ chưa có ánh xạ đoạn duy nhất (textMap). Hãy dịch lại cả chương để sửa theo đoạn.',
    };
  });
}

function excerpt(text:string,max=220):string{
  const trimmed=text.trim();
  if(trimmed.length<=max)return trimmed;
  return trimmed.slice(0,max).trimEnd()+'…';
}

function stableIssueId(bookId:string,chapterId:string,revision:number,kind:AiQaIssueKind,segmentIndex:number,token:string):string{
  return `${bookId}:${chapterId}:r${revision}:${kind}:${segmentIndex}:${token}`;
}

/** Offline local QA scan for completed TXT/EPUB AI translations. Zero network/AI calls. */
export function scanAiTranslationQa(input:AiQaScanInput):AiQaIssue[]{
  const segments=buildQaTargetSegments(input);
  const convertParas=input.convertText?splitParagraphSpans(input.convertText):[];
  const issues:AiQaIssue[]=[];

  const usableNames=input.names
    .map(row=>({source:nameSourceKey(row.key),label:parseNameValue(row.value).label.trim()}))
    .filter(row=>row.source.length>0&&row.label.length>0);

  if(input.chapter.epub&&input.translatedNodes&&input.translatedNodes.length!==input.chapter.epub.nodes.length){
    const fallbackSeg=segments[0]??{
      index:0,format:'epub' as const,epubNodeIndex:0,sourceStart:0,sourceEnd:0,translatedStart:0,translatedEnd:0,
      sourceText:'',translatedText:'',canRetranslate:false,reasonCannotRetranslate:'Thiếu nút EPUB.',
    };
    issues.push({
      id:stableIssueId(input.bookId,input.chapter.id,input.chapter.revision,'missing_epub_id',0,String(input.translatedNodes.length)),
      kind:'missing_epub_id',
      title:'Thiếu hoặc lệch số đoạn EPUB',
      detail:`Nguồn có ${input.chapter.epub.nodes.length} đoạn EPUB nhưng bản dịch có ${input.translatedNodes.length} đoạn.`,
      segmentIndex:0,
      epubNodeIndex:0,
      sourceExcerpt:`${input.chapter.epub.nodes.length} đoạn nguồn`,
      translatedExcerpt:`${input.translatedNodes.length} đoạn dịch`,
      canRetranslate:false,
      reasonCannotRetranslate:'Cần dịch lại cả chương để khôi phục đủ ID EPUB.',
      segment:fallbackSeg,
    });
  }

  for(const seg of segments){
    const conv=convertParas[seg.index]?.text;

    if(HAS_WORD.test(seg.sourceText)&&!seg.translatedText.trim()){
      issues.push({
        id:stableIssueId(input.bookId,input.chapter.id,input.chapter.revision,'empty_segment',seg.index,'empty'),
        kind:'empty_segment',
        title:`Đoạn #${seg.index+1} bị trống`,
        detail:'Đoạn nguồn có nội dung nhưng bản dịch AI đang rỗng.',
        segmentIndex:seg.index,
        epubNodeIndex:seg.epubNodeIndex,
        sourceExcerpt:excerpt(seg.sourceText),
        convertExcerpt:conv?excerpt(conv):undefined,
        translatedExcerpt:'(Trống)',
        canRetranslate:seg.canRetranslate,
        reasonCannotRetranslate:seg.reasonCannotRetranslate,
        segment:seg,
      });
      continue;
    }

    const hanMatches=[...new Set([...seg.translatedText.matchAll(HAN_RUN)].map(m=>m[0]))];
    if(hanMatches.length){
      issues.push({
        id:stableIssueId(input.bookId,input.chapter.id,input.chapter.revision,'residual_hanzi',seg.index,hanMatches.slice(0,4).join(',')),
        kind:'residual_hanzi',
        title:`Đoạn #${seg.index+1} còn chữ Hán`,
        detail:`Còn ký tự Hán chưa dịch: ${hanMatches.slice(0,6).join(', ')}${hanMatches.length>6?'…':''}`,
        segmentIndex:seg.index,
        epubNodeIndex:seg.epubNodeIndex,
        sourceExcerpt:excerpt(seg.sourceText),
        convertExcerpt:conv?excerpt(conv):undefined,
        translatedExcerpt:excerpt(seg.translatedText),
        canRetranslate:seg.canRetranslate,
        reasonCannotRetranslate:seg.reasonCannotRetranslate,
        segment:seg,
      });
    }

    if(seg.sourceText&&usableNames.length){
      const trLower=seg.translatedText.toLocaleLowerCase('vi');
      const mismatched=usableNames.filter(n=>seg.sourceText.includes(n.source)&&!trLower.includes(n.label.toLocaleLowerCase('vi')));
      if(mismatched.length){
        const sample=mismatched.slice(0,4).map(n=>`${n.source} → ${n.label}`).join('; ');
        issues.push({
          id:stableIssueId(input.bookId,input.chapter.id,input.chapter.revision,'name_mismatch',seg.index,mismatched.slice(0,3).map(n=>n.source).join(',')),
          kind:'name_mismatch',
          title:`Đoạn #${seg.index+1} lệch Name đã duyệt`,
          detail:`Không thấy Name đã lưu: ${sample}${mismatched.length>4?'…':''}`,
          segmentIndex:seg.index,
          epubNodeIndex:seg.epubNodeIndex,
          sourceExcerpt:excerpt(seg.sourceText),
          convertExcerpt:conv?excerpt(conv):undefined,
          translatedExcerpt:excerpt(seg.translatedText),
          canRetranslate:seg.canRetranslate,
          reasonCannotRetranslate:seg.reasonCannotRetranslate,
          segment:seg,
        });
      }
    }
  }

  return issues;
}

const QA_IGNORE_PREFIX='ai-qa-ignored:v1:';

export function readIgnoredQaIds(bookId:string):Set<string>{
  try{
    const raw=localStorage.getItem(QA_IGNORE_PREFIX+bookId);
    if(!raw)return new Set();
    const parsed=JSON.parse(raw);
    return Array.isArray(parsed)?new Set(parsed.filter((x):x is string=>typeof x==='string')):new Set();
  }catch{
    return new Set();
  }
}

export function writeIgnoredQaIds(bookId:string,ids:ReadonlySet<string>):void{
  try{
    const bounded=[...ids].slice(-500);
    if(bounded.length)localStorage.setItem(QA_IGNORE_PREFIX+bookId,JSON.stringify(bounded));
    else localStorage.removeItem(QA_IGNORE_PREFIX+bookId);
  }catch{/* Ignore storage denial. */}
}
