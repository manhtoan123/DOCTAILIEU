import {activeChapter,db} from '../../../core/db';
import {readNameScope} from '../../names-convert/services/scoped-names';
import {decodeEpubTranslation,EpubAiSession,epubAiStorageSettings} from '../../import-export/services/epub-ai';
import {isAiModelId,type AiModelId} from '../types/ai-models';
import {readReaderAiPreferences} from '../types/ai-reader-settings';
import {aiAutoRecoveryPlan} from './ai-auto-resume';
import {AiReadingSession,type AiReadingSource,type AiReadingTranslate,type ReadingAiSettings} from './ai-reading';
import {readAiParts,readAiReadingCache,writeAiPart,writeAiReadingCache} from './ai-reading-cache';
import type {AiTranslateClientResponse} from './ai-translate';
import {aiTranslationStore} from './ai-translation-store';
import {loadPreviousChapterContextSnapshot} from './ai-chapter-context';
import {OfflinePreloadStore,offlinePreloadStore,offlinePromptDigest,OfflineQuotaError,sha256Text} from './offline-preload-store';

export const MAX_OFFLINE_PRELOAD_CHAPTERS=100;

/**
 * Finds the first chapter at or after `startIndex` that does not yet have a
 * completed AI translation (skipping the current chapter plus any contiguous
 * prewarmed / already-preloaded chapters immediately following it).
 */
export function findNextUntranslatedChapterIndex(
  chapters:readonly {id:string}[],
  startIndex:number,
  translatedChapterIds:ReadonlySet<string>,
):number{
  const base=Math.max(0,Math.min(startIndex,chapters.length));
  let idx=base;
  while(idx<chapters.length&&translatedChapterIds.has(chapters[idx].id)){
    idx++;
  }
  return idx;
}

export type OfflinePreloadPhase='idle'|'ai'|'done'|'stopped'|'error';

export interface OfflinePreloadOptions {
  bookId:string;
  chapterIds:string[];
  model:AiModelId;
  /** Default true: skip chapters that already have a valid offline or durable translation. */
  skipExisting?:boolean;
}

export interface OfflinePreloadState {
  bookId:string;
  bookTitle?:string;
  phase:OfflinePreloadPhase;
  model:AiModelId;
  totalChapters:number;
  aiDone:number;
  aiSkipped:number;
  currentChapterTitle?:string;
  retryInSeconds?:number;
  message:string;
  error?:string;
  startedAt:number;
  updatedAt:number;
}

export interface OfflinePreloadDeps {
  store?:OfflinePreloadStore;
  translate?:AiReadingTranslate;
  wait?:(ms:number,signal?:AbortSignal)=>Promise<void>;
}

function defaultWait(ms:number,signal?:AbortSignal):Promise<void>{
  if(ms<=0||signal?.aborted)return Promise.resolve();
  return new Promise(resolve=>{
    const done=()=>{
      clearTimeout(timer);
      signal?.removeEventListener('abort',done);
      resolve();
    };
    const timer=setTimeout(done,ms);
    signal?.addEventListener('abort',done,{once:true});
  });
}

function isAbortError(error:unknown):boolean{
  return (error as {name?:string}|undefined)?.name==='AbortError';
}

function formatError(error:unknown):string{
  if(error instanceof Error&&error.message)return error.message;
  return 'Tải trước gặp sự cố; các chương đã hoàn tất vẫn được giữ.';
}

/**
 * Progressive offline AI preload queue:
 * Sequentially translates up to 100 requested chapters with the user-chosen fixed model
 * (respecting existing max-2-key per-chapter lease/cooldown, never parallelizing chapters)
 * and persists each chapter directly to `thu-phong-offline-v1`.
 */
export async function runOfflinePreload(
  options:OfflinePreloadOptions,
  signal:AbortSignal,
  onState:(state:OfflinePreloadState)=>void,
  deps:OfflinePreloadDeps={},
):Promise<OfflinePreloadState>{
  const store=deps.store??offlinePreloadStore;
  const wait=deps.wait??defaultWait;
  const now=Date.now();
  const uniqueIds=[...new Set(options.chapterIds)].slice(0,MAX_OFFLINE_PRELOAD_CHAPTERS);

  const state:OfflinePreloadState={
    bookId:options.bookId,
    phase:'ai',
    model:options.model,
    totalChapters:uniqueIds.length,
    aiDone:0,
    aiSkipped:0,
    message:'Đang chuẩn bị tải trước…',
    startedAt:now,
    updatedAt:now,
  };
  const emit=(patch?:Partial<OfflinePreloadState>)=>{
    if(patch)Object.assign(state,patch);
    state.updatedAt=Date.now();
    onState({...state});
  };

  if(!isAiModelId(options.model)){
    emit({phase:'error',error:'Hãy chọn mô hình AI hợp lệ trước khi tải.',message:'Mô hình AI không hợp lệ.'});
    return {...state};
  }
  if(!uniqueIds.length){
    emit({phase:'error',error:'Không có chương nào để tải trước.',message:'Chưa có chương phù hợp.'});
    return {...state};
  }

  const book=await db.books.get(options.bookId);
  if(book?.status!=='ready'){
    emit({phase:'error',error:'Truyện chưa sẵn sàng trên thiết bị.',message:'Không thể tải trước truyện này.'});
    return {...state};
  }
  state.bookTitle=book.displayTitle||book.title||undefined;

  const [preferences,nameScope]=await Promise.all([
    readReaderAiPreferences(options.bookId),
    readNameScope(options.bookId),
  ]);
  const names=nameScope.rows;
  const fixedSettings:ReadingAiSettings={
    ...preferences.settings,
    model:options.model,
    modelMode:'fixed',
    fallbackModels:[],
  };
  const promptHash=await offlinePromptDigest(fixedSettings);
  const sharedControl={throttled:false,waitUntil:0};
  const persistedCache={
    read:readAiReadingCache,
    write:writeAiReadingCache,
    readParts:readAiParts,
    writePart:writeAiPart,
    readChapterContext:(source:{bookId:string;id:string},signal?:AbortSignal)=>loadPreviousChapterContextSnapshot(source.bookId,source.id,aiTranslationStore,{signal}),
  };
  const epubTranslate=deps.translate
    ?(req:Parameters<AiReadingTranslate>[0],reqSignal?:AbortSignal,onLease?:Parameters<AiReadingTranslate>[2],onText?:Parameters<AiReadingTranslate>[3],immediate?:boolean,avoidKeySlot?:number,logContext?:Parameters<AiReadingTranslate>[6])=>
      deps.translate!(req,reqSignal??signal,onLease,onText,immediate,avoidKeySlot,logContext)
    :undefined;
  const aiSession=new AiReadingSession(deps.translate,persistedCache,undefined,true,undefined,sharedControl);
  const epubSession=new EpubAiSession(persistedCache,epubTranslate,true,undefined,sharedControl);
  const abortSessions=()=>{aiSession.clear();epubSession.clear();};
  signal.addEventListener('abort',abortSessions,{once:true});

  try{
    for(let index=0;index<uniqueIds.length;index++){
      if(signal.aborted)throw new DOMException('Đã dừng tải trước.','AbortError');
      const chapterId=uniqueIds[index];
      const chapter=await activeChapter(options.bookId,chapterId);
      if(!chapter||chapter.bookId!==options.bookId){
        throw new Error(`Không tìm thấy chương ${index+1} để tải trước.`);
      }
      const chapterTitle=chapter.displayTitle||chapter.title||`Chương ${index+1}`;
      emit({
        phase:'ai',
        currentChapterTitle:chapterTitle,
        retryInSeconds:undefined,
        message:`Đang dịch AI (${state.aiDone}/${state.totalChapters}): ${chapterTitle}`,
      });

      const source:AiReadingSource={bookId:options.bookId,id:chapter.id,revision:chapter.revision,text:chapter.text};
      const sourceHash=await sha256Text(chapter.text);
      const storageSettings=chapter.epub?epubAiStorageSettings(fixedSettings):fixedSettings;
      const skipExisting=options.skipExisting!==false;

      if(skipExisting){
        // 1a. Skip if already stored in offline DB with same source, prompt, and chosen model.
        const existing=await store.getChapterEntry(options.bookId,chapter.id,signal);
        if(existing&&existing.revision===chapter.revision&&existing.sourceSha256===sourceHash&&existing.model===options.model&&existing.promptDigest===promptHash){
          let valid=existing.response.result.trim().length>0;
          if(valid&&chapter.epub){
            try{
              valid=decodeEpubTranslation(existing.response.result,chapter.epub.nodes.map((_,i)=>String(i))).join('\n').trim().length>0;
            }catch{valid=false;}
          }
          if(valid){
            emit({aiDone:state.aiDone+1,aiSkipped:state.aiSkipped+1});
            continue;
          }
        }

        // 1b. Reuse exact cache or durable translation for this model if present (0 AI calls).
        const durable=await aiTranslationStore.getChapter(source,{format:chapter.epub?'epub':'txt',signal});
        const cached=(durable&&durable.model===options.model?durable:undefined)??await readAiReadingCache(source,storageSettings,names,signal);
        if(cached&&cached.model===options.model){
          let valid=cached.result.trim().length>0;
          if(valid&&chapter.epub){
            try{
              valid=decodeEpubTranslation(cached.result,chapter.epub.nodes.map((_,i)=>String(i))).join('\n').trim().length>0;
            }catch{valid=false;}
          }
          if(valid){
            await store.putChapter(source,fixedSettings,names,cached,signal);
            emit({aiDone:state.aiDone+1,aiSkipped:state.aiSkipped+1});
            continue;
          }
        }
      }

      // 1c. Translate with chosen fixed model (with cancellable retry on recoverable errors).
      let attempt=0;
      let renewBudget=false;
      for(;;){
        if(signal.aborted)throw new DOMException('Đã dừng tải trước.','AbortError');
        try{
          const reqOpts={immediate:true,automatic:attempt>0,renewBudget,isPrewarm:true,bypassCache:!skipExisting};
          let storedResponse:AiTranslateClientResponse;
          if(chapter.epub){
            const result=await epubSession.request(source,fixedSettings,names,chapter.epub,undefined,undefined,reqOpts);
            if(signal.aborted)throw new DOMException('Đã dừng tải trước.','AbortError');
            const {nodes,...rest}=result;
            storedResponse={...rest,result:JSON.stringify(Object.fromEntries(nodes.map((text,i)=>[String(i),text])))};
          }else{
            const result=await aiSession.request(source,fixedSettings,names,undefined,undefined,undefined,reqOpts);
            if(signal.aborted)throw new DOMException('Đã dừng tải trước.','AbortError');
            storedResponse=result;
          }
          const stored=await store.putChapter(source,fixedSettings,names,storedResponse,signal);
          if(!stored)throw new Error('Không lưu được chương vào bộ nhớ offline trên thiết bị.');
          // Also save durable record + local contextSummary so Reader & next chapter reuse it locally.
          void aiTranslationStore.putChapter(source,storedResponse,{format:chapter.epub?'epub':'txt',signal,notifyOnError:false}).catch(()=>{});
          aiSession.clear();
          epubSession.clear();
          emit({aiDone:state.aiDone+1,retryInSeconds:undefined});
          break;
        }catch(error){
          aiSession.clear();
          epubSession.clear();
          if(signal.aborted||isAbortError(error))throw new DOMException('Đã dừng tải trước.','AbortError');
          if(error instanceof OfflineQuotaError)throw error;
          const plan=aiAutoRecoveryPlan(error,attempt,0);
          if(!plan)throw error;
          attempt++;
          renewBudget=plan.renewBudget;
          const waitSec=Math.max(1,Math.ceil(plan.delay/1000));
          emit({
            retryInSeconds:waitSec,
            message:`Tạm chờ ${waitSec} giây rồi thử lại: ${chapterTitle}`,
          });
          await wait(plan.delay,signal);
          emit({retryInSeconds:undefined});
        }
      }
    }

    emit({
      phase:'done',
      currentChapterTitle:undefined,
      retryInSeconds:undefined,
      message:`Hoàn tất: đã lưu ${state.aiDone}/${state.totalChapters} chương AI để đọc offline.`,
    });
    return {...state};
  }catch(error){
    if(signal.aborted||isAbortError(error)){
      emit({
        phase:'stopped',
        currentChapterTitle:undefined,
        retryInSeconds:undefined,
        message:`Đã dừng tải. Đã giữ ${state.aiDone}/${state.totalChapters} chương AI đã hoàn tất.`,
      });
      return {...state};
    }
    const text=formatError(error);
    emit({
      phase:'error',
      currentChapterTitle:undefined,
      retryInSeconds:undefined,
      error:text,
      message:`Chưa hoàn tất (${state.aiDone}/${state.totalChapters} chương AI): ${text}`,
    });
    return {...state};
  }finally{
    signal.removeEventListener('abort',abortSessions);
    abortSessions();
  }
}

type Listener=()=>void;

/** Singleton manager so preloading continues seamlessly while navigating between StoryDetail and Reader. */
class OfflinePreloadManager {
  private activeBookId?:string;
  private latestBookId?:string;
  private controller?:AbortController;
  private states=new Map<string,OfflinePreloadState>();
  private listeners=new Set<Listener>();
  private summaryVersion=0;
  private pendingOpen?:{bookId:string;at:number};

  requestPanelOpen(bookId:string){
    this.pendingOpen={bookId,at:Date.now()};
  }

  shouldAutoOpen(bookId:string):boolean{
    return !!this.pendingOpen&&this.pendingOpen.bookId===bookId&&Date.now()-this.pendingOpen.at<5000;
  }

  clearPendingOpen(bookId:string){
    if(this.pendingOpen?.bookId===bookId)this.pendingOpen=undefined;
  }

  subscribe(listener:Listener):()=>void{
    this.listeners.add(listener);
    return()=>{this.listeners.delete(listener);};
  }

  private notify(){
    for(const listener of this.listeners)listener();
  }

  bumpSummary(){
    this.summaryVersion++;
    this.notify();
  }

  getSummaryVersion():number{
    return this.summaryVersion;
  }

  getState(bookId:string):OfflinePreloadState|undefined{
    return this.states.get(bookId);
  }

  getLatestState():OfflinePreloadState|undefined{
    if(this.activeBookId)return this.states.get(this.activeBookId);
    if(this.latestBookId)return this.states.get(this.latestBookId);
    return undefined;
  }

  dismissState(bookId?:string){
    const target=bookId??this.latestBookId;
    if(!target||this.activeBookId===target)return;
    this.states.delete(target);
    if(this.latestBookId===target)this.latestBookId=undefined;
    this.notify();
  }

  isRunning(bookId?:string):boolean{
    if(!this.activeBookId)return false;
    return bookId?this.activeBookId===bookId:true;
  }

  getActiveBookId():string|undefined{
    return this.activeBookId;
  }

  start(options:OfflinePreloadOptions,deps?:OfflinePreloadDeps):Promise<OfflinePreloadState>{
    void import('./background-ai-manager').catch(()=>{});
    if(this.controller){
      this.controller.abort();
      this.controller=undefined;
    }
    const controller=new AbortController();
    this.controller=controller;
    this.activeBookId=options.bookId;
    this.latestBookId=options.bookId;
    let lastCompleted=0;
    return runOfflinePreload(options,controller.signal,next=>{
      this.states.set(options.bookId,next);
      if(next.aiDone!==lastCompleted||next.phase==='done'||next.phase==='stopped'||next.phase==='error'){
        lastCompleted=next.aiDone;
        this.summaryVersion++;
      }
      this.notify();
    },deps).finally(()=>{
      if(this.controller===controller){
        this.controller=undefined;
        this.activeBookId=undefined;
        this.notify();
      }
    });
  }

  stop(bookId?:string){
    if(bookId&&this.activeBookId&&this.activeBookId!==bookId)return;
    this.controller?.abort();
  }
}

export const offlinePreloadManager=new OfflinePreloadManager();
