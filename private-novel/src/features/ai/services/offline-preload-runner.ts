import {activeChapter,db} from '../../../core/db';
import type {Chapter} from '../../../core/domain';
import {readNameScope} from '../../names-convert/services/scoped-names';
import {decodeEpubTranslation,EpubAiSession,epubAiStorageSettings} from '../../import-export/services/epub-ai';
import {fetchTikTokAudio,sentences,tiktokVoices,ttsPauseText,TtsRequestError,TtsSessionError,ttsVoiceCacheScope,type TikTokVoice} from '../../tts/services/tts';
import {ttsAudioCacheKey} from '../../tts/services/tts-audio-cache';
import {isAiModelId,type AiModelId} from '../types/ai-models';
import {readReaderAiPreferences} from '../types/ai-reader-settings';
import {aiAutoRecoveryPlan} from './ai-auto-resume';
import {AiReadingSession,type AiReadingSource,type AiReadingTranslate,type ReadingAiSettings} from './ai-reading';
import {readAiParts,readAiReadingCache,writeAiPart,writeAiReadingCache} from './ai-reading-cache';
import type {AiTranslateClientResponse} from './ai-translate';
import {OfflinePreloadStore,offlinePreloadStore,offlinePromptDigest,OfflineQuotaError,sha256Text} from './offline-preload-store';

export const MAX_OFFLINE_PRELOAD_CHAPTERS=100;
export const OFFLINE_AUDIO_CONCURRENCY=3;

export type OfflinePreloadPhase='idle'|'ai'|'audio'|'done'|'stopped'|'error';

export interface OfflinePreloadOptions {
  bookId:string;
  chapterIds:string[];
  model:AiModelId;
  includeAudio:boolean;
  voiceId?:string;
}

export interface OfflinePreloadState {
  bookId:string;
  bookTitle?:string;
  phase:OfflinePreloadPhase;
  model:AiModelId;
  includeAudio:boolean;
  voiceId?:string;
  totalChapters:number;
  aiDone:number;
  aiSkipped:number;
  audioChaptersDone:number;
  audioChunksDone:number;
  audioChunksTotal:number;
  audioChunksSkipped:number;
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
  fetchAudio?:(text:string,voice:TikTokVoice,signal:AbortSignal)=>Promise<Blob>;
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
  return 'Tải trước gặp sự cố; các phần hoàn tất vẫn được giữ.';
}

function resolveAudioVoice(voiceId?:string):TikTokVoice|undefined{
  if(voiceId){
    const chosen=tiktokVoices.find(v=>v.available&&v.id===voiceId);
    if(chosen)return chosen;
  }
  return tiktokVoices.find(v=>v.available);
}

interface TranslatedItem {
  chapter:Chapter;
  speechText:string;
}

/**
 * Two-phase offline preload queue:
 * 1) Sequentially translates all requested chapters with the user-chosen fixed model
 *    (respecting existing max-2-key per-chapter lease/cooldown, never parallelizing chapters).
 * 2) Only after ALL chapters finish Phase 1, downloads TTS audio sequentially by chapter
 *    with at most 3 concurrent chunk requests when `includeAudio` is enabled.
 */
export async function runOfflinePreload(
  options:OfflinePreloadOptions,
  signal:AbortSignal,
  onState:(state:OfflinePreloadState)=>void,
  deps:OfflinePreloadDeps={},
):Promise<OfflinePreloadState>{
  const store=deps.store??offlinePreloadStore;
  const wait=deps.wait??defaultWait;
  const fetchAudio=deps.fetchAudio??fetchTikTokAudio;
  const now=Date.now();
  const uniqueIds=[...new Set(options.chapterIds)].slice(0,MAX_OFFLINE_PRELOAD_CHAPTERS);

  const state:OfflinePreloadState={
    bookId:options.bookId,
    phase:'ai',
    model:options.model,
    includeAudio:options.includeAudio,
    voiceId:options.voiceId,
    totalChapters:uniqueIds.length,
    aiDone:0,
    aiSkipped:0,
    audioChaptersDone:0,
    audioChunksDone:0,
    audioChunksTotal:0,
    audioChunksSkipped:0,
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
  const voice=options.includeAudio?resolveAudioVoice(options.voiceId):undefined;
  if(options.includeAudio&&!voice){
    emit({phase:'error',error:'Không tìm thấy giọng đọc khả dụng để tải audio.',message:'Thiếu giọng đọc khả dụng.'});
    return {...state};
  }
  if(voice)state.voiceId=voice.id;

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
  };
  const epubTranslate=deps.translate
    ?(req:Parameters<AiReadingTranslate>[0],reqSignal?:AbortSignal,onLease?:Parameters<AiReadingTranslate>[2],onText?:Parameters<AiReadingTranslate>[3],immediate?:boolean,avoidKeySlot?:number,logContext?:Parameters<AiReadingTranslate>[6])=>
      deps.translate!(req,reqSignal??signal,onLease,onText,immediate,avoidKeySlot,logContext)
    :undefined;
  const aiSession=new AiReadingSession(deps.translate,persistedCache,undefined,true,undefined,sharedControl);
  const epubSession=new EpubAiSession(persistedCache,epubTranslate,true,undefined,sharedControl);
  const abortSessions=()=>{aiSession.clear();epubSession.clear();};
  signal.addEventListener('abort',abortSessions,{once:true});

  const translated:TranslatedItem[]=[];
  try{
    // PHASE 1: Translate all selected chapters first.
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
        message:`Bước 1/${options.includeAudio?2:1} · Đang dịch AI (${state.aiDone}/${state.totalChapters}): ${chapterTitle}`,
      });

      const source:AiReadingSource={bookId:options.bookId,id:chapter.id,revision:chapter.revision,text:chapter.text};
      const sourceHash=await sha256Text(chapter.text);
      const storageSettings=chapter.epub?epubAiStorageSettings(fixedSettings):fixedSettings;

      // 1a. Skip if already stored in offline DB with same source, prompt, and chosen model.
      const existing=await store.getChapterEntry(options.bookId,chapter.id,signal);
      if(existing&&existing.revision===chapter.revision&&existing.sourceSha256===sourceHash&&existing.model===options.model&&existing.promptDigest===promptHash){
        let speechText=existing.response.result;
        if(chapter.epub){
          try{
            speechText=decodeEpubTranslation(existing.response.result,chapter.epub.nodes.map((_,i)=>String(i))).join('\n');
          }catch{/* Fall through to re-translate if malformed. */ speechText='';}
        }
        if(speechText.trim()){
          translated.push({chapter,speechText});
          emit({aiDone:state.aiDone+1,aiSkipped:state.aiSkipped+1});
          continue;
        }
      }

      // 1b. Reuse exact ephemeral cache for this model if present (0 AI calls).
      const cached=await readAiReadingCache(source,storageSettings,names,signal);
      if(cached&&cached.model===options.model){
        let speechText=cached.result;
        let valid=true;
        if(chapter.epub){
          try{
            speechText=decodeEpubTranslation(cached.result,chapter.epub.nodes.map((_,i)=>String(i))).join('\n');
          }catch{valid=false;}
        }
        if(valid&&speechText.trim()){
          await store.putChapter(source,fixedSettings,names,cached,signal);
          translated.push({chapter,speechText});
          emit({aiDone:state.aiDone+1,aiSkipped:state.aiSkipped+1});
          continue;
        }
      }

      // 1c. Translate with chosen fixed model (with cancellable retry on recoverable errors).
      let attempt=0;
      let renewBudget=false;
      for(;;){
        if(signal.aborted)throw new DOMException('Đã dừng tải trước.','AbortError');
        try{
          const reqOpts={immediate:true,automatic:attempt>0,renewBudget,isPrewarm:true};
          let storedResponse:AiTranslateClientResponse;
          let speechText:string;
          if(chapter.epub){
            const result=await epubSession.request(source,fixedSettings,names,chapter.epub,undefined,undefined,reqOpts);
            if(signal.aborted)throw new DOMException('Đã dừng tải trước.','AbortError');
            const {nodes,...rest}=result;
            storedResponse={...rest,result:JSON.stringify(Object.fromEntries(nodes.map((text,i)=>[String(i),text])))};
            speechText=nodes.join('\n');
          }else{
            const result=await aiSession.request(source,fixedSettings,names,undefined,undefined,undefined,reqOpts);
            if(signal.aborted)throw new DOMException('Đã dừng tải trước.','AbortError');
            storedResponse=result;
            speechText=result.result;
          }
          const stored=await store.putChapter(source,fixedSettings,names,storedResponse,signal);
          if(!stored)throw new Error('Không lưu được chương vào bộ nhớ offline trên thiết bị.');
          translated.push({chapter,speechText});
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
            message:`Bước 1/${options.includeAudio?2:1} · Tạm chờ ${waitSec} giây rồi thử lại: ${chapterTitle}`,
          });
          await wait(plan.delay,signal);
          emit({retryInSeconds:undefined});
        }
      }
    }

    // PHASE 2: Download TTS audio ONLY after ALL chapters completed Phase 1.
    if(options.includeAudio&&voice){
      const scope=ttsVoiceCacheScope(voice);
      const chapterChunks=translated.map(item=>({
        chapter:item.chapter,
        chunks:sentences(item.speechText,true),
      }));
      const totalChunks=chapterChunks.reduce((sum,item)=>sum+item.chunks.length,0);
      emit({
        phase:'audio',
        audioChunksTotal:totalChunks,
        retryInSeconds:undefined,
        message:`Bước 2/2 · Bắt đầu tải Audio (0/${totalChunks} đoạn)…`,
      });

      const fetchChunkWithRetry=async(text:string,chunkSignal:AbortSignal):Promise<Blob>=>{
        let attempt=0;
        for(;;){
          if(chunkSignal.aborted)throw new DOMException('Đã dừng tải trước.','AbortError');
          try{
            return await fetchAudio(text,voice,chunkSignal);
          }catch(error){
            if(chunkSignal.aborted||isAbortError(error))throw new DOMException('Đã dừng tải trước.','AbortError');
            if(error instanceof TtsSessionError)throw error;
            if(attempt>=4)throw error;
            const retryAfter=error instanceof TtsRequestError?error.retryAfterMs:0;
            const delay=Math.max(retryAfter,Math.min(15000,1000*2**attempt));
            attempt++;
            await wait(delay,chunkSignal);
          }
        }
      };

      for(let chIndex=0;chIndex<chapterChunks.length;chIndex++){
        if(signal.aborted)throw new DOMException('Đã dừng tải trước.','AbortError');
        const {chapter,chunks}=chapterChunks[chIndex];
        const chapterTitle=chapter.displayTitle||chapter.title||`Chương ${chIndex+1}`;
        emit({
          phase:'audio',
          currentChapterTitle:chapterTitle,
          message:`Bước 2/2 · Đang tải Audio (${state.audioChaptersDone}/${state.totalChapters} chương · ${state.audioChunksDone}/${state.audioChunksTotal} đoạn): ${chapterTitle}`,
        });

        let cursor=0;
        let firstError:unknown;
        const chapterAbort=new AbortController();
        const relayAbort=()=>chapterAbort.abort();
        signal.addEventListener('abort',relayAbort,{once:true});
        const worker=async()=>{
          while(!chapterAbort.signal.aborted&&!firstError){
            const idx=cursor++;
            if(idx>=chunks.length)return;
            const chunk=chunks[idx];
            try{
              const cacheKey=await ttsAudioCacheKey(scope,ttsPauseText(chunk.text));
              if(chapterAbort.signal.aborted)return;
              if(await store.hasAudio(options.bookId,chapter.id,cacheKey,chapterAbort.signal)){
                emit({
                  audioChunksDone:state.audioChunksDone+1,
                  audioChunksSkipped:state.audioChunksSkipped+1,
                });
                continue;
              }
              const blob=await fetchChunkWithRetry(chunk.text,chapterAbort.signal);
              if(chapterAbort.signal.aborted)return;
              const storedAudio=await store.putAudio(options.bookId,chapter.id,cacheKey,voice.id,blob,chapterAbort.signal);
              if(!storedAudio)throw new Error('Không lưu được đoạn audio vào bộ nhớ offline.');
              emit({
                audioChunksDone:state.audioChunksDone+1,
                message:`Bước 2/2 · Đang tải Audio (${state.audioChaptersDone}/${state.totalChapters} chương · ${state.audioChunksDone+1}/${state.audioChunksTotal} đoạn): ${chapterTitle}`,
              });
            }catch(error){
              if(!firstError){firstError=error;chapterAbort.abort();}
              return;
            }
          }
        };
        try{
          const workers=Array.from({length:Math.min(OFFLINE_AUDIO_CONCURRENCY,Math.max(1,chunks.length))},()=>worker());
          await Promise.all(workers);
        }finally{
          signal.removeEventListener('abort',relayAbort);
        }
        if(firstError)throw firstError;
        emit({audioChaptersDone:state.audioChaptersDone+1});
      }
    }

    emit({
      phase:'done',
      currentChapterTitle:undefined,
      retryInSeconds:undefined,
      message:options.includeAudio
        ?`Hoàn tất: đã lưu ${state.aiDone}/${state.totalChapters} chương AI và ${state.audioChunksDone} đoạn audio (${state.audioChaptersDone} chương).`
        :`Hoàn tất: đã lưu ${state.aiDone}/${state.totalChapters} chương AI để đọc offline.`,
    });
    return {...state};
  }catch(error){
    if(signal.aborted||isAbortError(error)){
      emit({
        phase:'stopped',
        currentChapterTitle:undefined,
        retryInSeconds:undefined,
        message:options.includeAudio&&state.audioChunksDone>0
          ?`Đã dừng tải. Đã giữ ${state.aiDone}/${state.totalChapters} chương AI và ${state.audioChunksDone} đoạn audio.`
          :`Đã dừng tải. Đã giữ ${state.aiDone}/${state.totalChapters} chương AI đã hoàn tất.`,
      });
      return {...state};
    }
    const text=formatError(error);
    emit({
      phase:'error',
      currentChapterTitle:undefined,
      retryInSeconds:undefined,
      error:text,
      message:`Chưa hoàn tất (${state.aiDone}/${state.totalChapters} chương AI${options.includeAudio?`, ${state.audioChaptersDone}/${state.totalChapters} chương audio`:''}): ${text}`,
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
    if(this.controller){
      this.controller.abort();
      this.controller=undefined;
    }
    const controller=new AbortController();
    this.controller=controller;
    this.activeBookId=options.bookId;
    this.latestBookId=options.bookId;
    return runOfflinePreload(options,controller.signal,next=>{
      this.states.set(options.bookId,next);
      if(next.phase==='ai'||next.phase==='audio'||next.phase==='done'||next.phase==='stopped'||next.phase==='error'){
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
