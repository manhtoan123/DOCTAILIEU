import {db} from '../../../core/db';
import type {Chapter,NameEntry} from '../../../core/domain';
import {decodeEpubTranslation,epubAiStorageSettings} from '../../import-export/services/epub-ai';
import {aiTranslate,filterNamesForText,type AiTranslateClientResponse} from './ai-translate';
import type {AiReadingTranslate,ReadingAiSettings} from './ai-reading';
import {validAiTextMap,type AiTextMap} from './ai-text-map';
import {aiTranslationStore,type AiTranslationStore} from './ai-translation-store';
import type {AiQaTargetSegment} from './ai-translation-qa';

const encoder=new TextEncoder();

export async function sha256Translation(text:string):Promise<string>{
  const buf=await crypto.subtle.digest('SHA-256',encoder.encode(text));
  return Array.from(new Uint8Array(buf),b=>b.toString(16).padStart(2,'0')).join('');
}

export interface SegmentRetranslatePreview {
  bookId:string;
  chapterId:string;
  expectedRevision:number;
  expectedSourceText:string;
  expectedTranslationSha:string;
  format:'txt'|'epub';
  segment:AiQaTargetSegment;
  beforeText:string;
  afterText:string;
  model:string;
  inputTokens:number;
  outputTokens:number;
}

export interface SegmentUndoSnapshot {
  bookId:string;
  chapterId:string;
  expectedRevision:number;
  expectedSourceText:string;
  format:'txt'|'epub';
  previousResponse:AiTranslateClientResponse;
  previousNodes?:string[];
  appliedTranslationSha:string;
}

export interface AppliedSegmentResult {
  nextResponse:AiTranslateClientResponse;
  nextNodes?:string[];
  undo:SegmentUndoSnapshot;
}

/**
 * Translates ONLY the targeted EPUB node or TXT segment without retranslating the whole chapter.
 * Returns a preview bound to source revision and current translation hash for safe CAS apply.
 */
export async function previewSegmentRetranslation(params:{
  bookId:string;
  chapter:Pick<Chapter,'id'|'revision'|'text'|'epub'>;
  segment:AiQaTargetSegment;
  currentResponse:AiTranslateClientResponse;
  settings:ReadingAiSettings;
  names:readonly Pick<NameEntry,'key'|'value'>[];
  signal:AbortSignal;
  translate?:AiReadingTranslate;
}):Promise<SegmentRetranslatePreview>{
  const {bookId,chapter,segment,currentResponse,settings,names,signal}=params;
  if(!segment.canRetranslate||!segment.sourceText.trim()){
    throw new Error(segment.reasonCannotRetranslate||'Đoạn này không thể dịch lại độc lập.');
  }
  const translate=params.translate??aiTranslate;
  const expectedTranslationSha=await sha256Translation(currentResponse.result);
  const neighborContext=segment.sourceStart>0
    ?chapter.text.slice(Math.max(0,segment.sourceStart-240),segment.sourceStart).trim().slice(-240)
    :undefined;
  const matchedNames=filterNamesForText(segment.sourceText,[...names]);

  if(segment.format==='epub'){
    if(!chapter.epub||segment.epubNodeIndex===undefined)throw new Error('Không xác định được ID đoạn EPUB.');
    const key=String(segment.epubNodeIndex);
    const epubSettings=epubAiStorageSettings({...settings,hybrid:undefined});
    const raw=await translate({
      text:JSON.stringify({[key]:segment.sourceText}),
      ...(neighborContext?{context:neighborContext}:{}),
      systemPrompt:epubSettings.systemPrompt,
      userPromptTemplate:epubSettings.userPromptTemplate,
      names:matchedNames,
      model:settings.model,
      temperature:settings.temperature,
    },signal,undefined,undefined,true);
    const [afterText]=decodeEpubTranslation(raw.result,[key]);
    return {
      bookId,
      chapterId:chapter.id,
      expectedRevision:chapter.revision,
      expectedSourceText:chapter.text,
      expectedTranslationSha,
      format:'epub',
      segment,
      beforeText:segment.translatedText,
      afterText,
      model:raw.model,
      inputTokens:raw.inputTokens,
      outputTokens:raw.outputTokens,
    };
  }

  const raw=await translate({
    text:segment.sourceText,
    ...(neighborContext?{context:neighborContext}:{}),
    systemPrompt:settings.systemPrompt,
    userPromptTemplate:settings.userPromptTemplate,
    names:matchedNames,
    model:settings.model,
    temperature:settings.temperature,
  },signal,undefined,undefined,true);
  const afterText=raw.result.trim();
  if(!afterText)throw new Error('AI trả đoạn dịch rỗng.');
  return {
    bookId,
    chapterId:chapter.id,
    expectedRevision:chapter.revision,
    expectedSourceText:chapter.text,
    expectedTranslationSha,
    format:'txt',
    segment,
    beforeText:segment.translatedText,
    afterText,
    model:raw.model,
    inputTokens:raw.inputTokens,
    outputTokens:raw.outputTokens,
  };
}

function spliceTextMap(map:AiTextMap|undefined,translatedStart:number,translatedEnd:number,afterLength:number,nextResultLength:number,sourceLength:number):AiTextMap|undefined{
  if(!map||!validAiTextMap(map,nextResultLength-(afterLength-(translatedEnd-translatedStart)),sourceLength))return undefined;
  const delta=afterLength-(translatedEnd-translatedStart);
  const spans=map.spans.map(span=>{
    if(span.translatedStart===translatedStart&&span.translatedEnd===translatedEnd){
      return {...span,translatedEnd:span.translatedStart+afterLength};
    }
    if(span.translatedStart>translatedStart){
      return {...span,translatedStart:span.translatedStart+delta,translatedEnd:span.translatedEnd+delta};
    }
    return {...span};
  });
  const next:AiTextMap={version:1,sourceLength:map.sourceLength,spans};
  return validAiTextMap(next,nextResultLength,sourceLength)?next:undefined;
}

/**
 * Applies a targeted segment retranslation with CAS checks against live source revision
 * and current translation hash, persisting to the durable local store.
 */
export async function applySegmentRetranslation(params:{
  preview:SegmentRetranslatePreview;
  currentResponse:AiTranslateClientResponse;
  currentNodes?:string[];
  store?:AiTranslationStore;
}):Promise<AppliedSegmentResult>{
  const {preview,currentResponse,currentNodes}=params;
  const store=params.store??aiTranslationStore;

  const liveChapter=await db.chapters.get(preview.chapterId);
  if(!liveChapter||liveChapter.bookId!==preview.bookId||liveChapter.revision!==preview.expectedRevision||liveChapter.text!==preview.expectedSourceText){
    throw new Error('Nội dung chương nguồn đã thay đổi; đã hủy áp dụng để bảo toàn dữ liệu.');
  }
  const currentSha=await sha256Translation(currentResponse.result);
  if(currentSha!==preview.expectedTranslationSha){
    throw new Error('Bản dịch hiện tại đã thay đổi trước khi áp dụng; hãy xem lại đoạn cần sửa.');
  }

  let nextResponse:AiTranslateClientResponse;
  let nextNodes:string[]|undefined;

  if(preview.format==='epub'){
    if(!liveChapter.epub||preview.segment.epubNodeIndex===undefined)throw new Error('Không xác định được bố cục EPUB.');
    const baseNodes=currentNodes?[...currentNodes]:decodeEpubTranslation(currentResponse.result,liveChapter.epub.nodes.map((_,i)=>String(i)));
    if(preview.segment.epubNodeIndex<0||preview.segment.epubNodeIndex>=baseNodes.length)throw new Error('Chỉ số đoạn EPUB không hợp lệ.');
    baseNodes[preview.segment.epubNodeIndex]=preview.afterText;
    const serialized=JSON.stringify(Object.fromEntries(baseNodes.map((text,i)=>[String(i),text])));
    decodeEpubTranslation(serialized,baseNodes.map((_,i)=>String(i)));
    nextNodes=baseNodes;
    nextResponse={
      ...currentResponse,
      result:serialized,
      inputTokens:currentResponse.inputTokens+preview.inputTokens,
      outputTokens:currentResponse.outputTokens+preview.outputTokens,
    };
  }else{
    const {translatedStart,translatedEnd}=preview.segment;
    if(translatedStart<0||translatedEnd>currentResponse.result.length||translatedStart>translatedEnd){
      throw new Error('Vị trí đoạn dịch TXT không khớp; hủy thay thế.');
    }
    const nextText=currentResponse.result.slice(0,translatedStart)+preview.afterText+currentResponse.result.slice(translatedEnd);
    const nextMap=spliceTextMap(currentResponse.textMap,translatedStart,translatedEnd,preview.afterText.length,nextText.length,liveChapter.text.length);
    nextResponse={
      ...currentResponse,
      result:nextText,
      ...(nextMap?{textMap:nextMap}:{textMap:undefined}),
      inputTokens:currentResponse.inputTokens+preview.inputTokens,
      outputTokens:currentResponse.outputTokens+preview.outputTokens,
    };
  }

  const persisted=await store.putChapter(
    {bookId:preview.bookId,id:preview.chapterId,revision:preview.expectedRevision,text:preview.expectedSourceText},
    nextResponse,
    {format:preview.format},
  );
  if(!persisted.ok){
    throw new Error('Chưa lưu bền vững được bản dịch sau khi thay đoạn.');
  }
  const appliedTranslationSha=await sha256Translation(nextResponse.result);
  return {
    nextResponse,
    nextNodes,
    undo:{
      bookId:preview.bookId,
      chapterId:preview.chapterId,
      expectedRevision:preview.expectedRevision,
      expectedSourceText:preview.expectedSourceText,
      format:preview.format,
      previousResponse:currentResponse,
      previousNodes:currentNodes?[...currentNodes]:undefined,
      appliedTranslationSha,
    },
  };
}

/** Restores the previous translation snapshot with CAS verification. */
export async function undoSegmentRetranslation(params:{
  undo:SegmentUndoSnapshot;
  currentResponse:AiTranslateClientResponse;
  store?:AiTranslationStore;
}):Promise<{restoredResponse:AiTranslateClientResponse;restoredNodes?:string[]}>{
  const {undo,currentResponse}=params;
  const store=params.store??aiTranslationStore;
  const liveChapter=await db.chapters.get(undo.chapterId);
  if(!liveChapter||liveChapter.bookId!==undo.bookId||liveChapter.revision!==undo.expectedRevision||liveChapter.text!==undo.expectedSourceText){
    throw new Error('Chương nguồn đã thay đổi nên không thể hoàn tác.');
  }
  const currentSha=await sha256Translation(currentResponse.result);
  if(currentSha!==undo.appliedTranslationSha){
    throw new Error('Bản dịch đã thay đổi sau lần sửa trước nên không thể hoàn tác tự động.');
  }
  const persisted=await store.putChapter(
    {bookId:undo.bookId,id:undo.chapterId,revision:undo.expectedRevision,text:undo.expectedSourceText},
    undo.previousResponse,
    {format:undo.format},
  );
  if(!persisted.ok){
    throw new Error('Chưa lưu bền vững được bản hoàn tác.');
  }
  return {
    restoredResponse:undo.previousResponse,
    restoredNodes:undo.previousNodes,
  };
}
