import {
  androidBackgroundWork,
  closeWebProgressNotification,
  type BackgroundWorkBridge,
  type BackgroundWorkPayload,
} from '../../../core/background-work';
import {EpubAiSession} from '../../import-export/services/epub-ai';
import {aiModelLabel} from './ai-hybrid-prompt';
import type {AiPartsControl,AiPartsProgress} from './ai-parts';
import {AiReadingSession} from './ai-reading';
import {
  readAiParts,
  readAiReadingCache,
  readCompletedAiReadingCache,
  writeAiPart,
  writeAiReadingCache,
} from './ai-reading-cache';
import type {AiTranslateClientResponse} from './ai-translate';
import {offlinePreloadManager,type OfflinePreloadState} from './offline-preload-runner';

export interface BackgroundChapterTask {
  key:string;
  bookId:string;
  chapterId:string;
  bookTitle:string;
  chapterTitle:string;
  model?:string;
  phase:'running'|'done'|'error'|'stopped';
  doneParts:number;
  totalParts:number;
  detail:string;
  error?:string;
  startedAt:number;
  updatedAt:number;
}

export interface BackgroundAiSnapshot {
  chapter?:BackgroundChapterTask;
  offline?:OfflinePreloadState;
  running:boolean;
  notification?:BackgroundWorkPayload;
}

type Listener=()=>void;
const NOTIFICATION_THROTTLE_MS=350;

function formatChapterDetail(task:Pick<BackgroundChapterTask,'chapterTitle'|'model'|'doneParts'|'totalParts'|'phase'|'error'>):string{
  const modelText=task.model?` · ${aiModelLabel(task.model)}`:'';
  if(task.phase==='done')return `Đã dịch xong: ${task.chapterTitle}${modelText}`;
  if(task.phase==='stopped')return `Đã dừng dịch: ${task.chapterTitle}`;
  if(task.phase==='error')return `Chưa dịch xong ${task.chapterTitle}: ${task.error||'Lỗi kết nối'}`;
  const partText=task.totalParts>1?` · ${task.doneParts}/${task.totalParts} phần`:'';
  return `${task.chapterTitle}${partText}${modelText}`;
}

function buildNotificationPayload(
  chapter?:BackgroundChapterTask,
  offline?:OfflinePreloadState,
):BackgroundWorkPayload|undefined{
  const chapterRunning=chapter?.phase==='running';
  const offlineRunning=offline?.phase==='ai'||offline?.phase==='audio';
  if(!chapterRunning&&!offlineRunning)return undefined;

  if(chapterRunning&&offlineRunning){
    const offStep=offline!.phase==='audio'
      ?`Audio ${offline!.audioChaptersDone}/${offline!.totalChapters}`
      :`Tải offline ${offline!.aiDone}/${offline!.totalChapters}`;
    return {
      title:'Thư Phòng · Đang dịch AI & tải offline',
      body:`${offStep} · Đang dịch ${chapter!.chapterTitle}`,
      progress:offline!.phase==='audio'?offline!.audioChunksDone:offline!.aiDone,
      max:offline!.phase==='audio'?Math.max(1,offline!.audioChunksTotal):Math.max(1,offline!.totalChapters),
      indeterminate:false,
      taskKind:'both',
    };
  }

  if(offlineRunning&&offline){
    const title=offline.bookTitle?`Tải offline · ${offline.bookTitle}`:'Tải trước offline';
    if(offline.phase==='audio'){
      const total=Math.max(1,offline.audioChunksTotal);
      return {
        title,
        body:offline.message,
        progress:Math.min(offline.audioChunksDone,total),
        max:total,
        indeterminate:offline.audioChunksTotal<=0,
        taskKind:'offline',
      };
    }
    const total=Math.max(1,offline.totalChapters);
    return {
      title,
      body:offline.message,
      progress:Math.min(offline.aiDone,total),
      max:total,
      indeterminate:false,
      taskKind:'offline',
    };
  }

  const title=chapter!.bookTitle?`Đang dịch AI · ${chapter!.bookTitle}`:'Đang dịch AI';
  const hasParts=chapter!.totalParts>1;
  return {
    title,
    body:chapter!.detail,
    progress:hasParts?Math.min(chapter!.doneParts,chapter!.totalParts):0,
    max:hasParts?chapter!.totalParts:0,
    indeterminate:!hasParts,
    taskKind:'chapter',
  };
}

function makeReaderSessions(){
  const sharedAiControl:AiPartsControl={throttled:false,waitUntil:0};
  const persisted={
    readCompleted:readCompletedAiReadingCache,
    read:readAiReadingCache,
    write:writeAiReadingCache,
    readParts:readAiParts,
    writePart:writeAiPart,
  };
  const aiSession=new AiReadingSession(undefined,persisted,undefined,true,undefined,sharedAiControl);
  const epubSession=new EpubAiSession(persisted,undefined,true,undefined,sharedAiControl);
  return {aiSession,epubSession,sharedAiControl};
}

/**
 * Coordinates Reader chapter AI translation persistence across screen navigation,
 * combines live status with offline batch preload, and drives Android Foreground Service
 * notifications + Stop actions.
 */
class BackgroundAiManager {
  private sessions=makeReaderSessions();
  private chapter?:BackgroundChapterTask;
  private stagedChapter?:BackgroundChapterTask;
  private stagedTimer?:ReturnType<typeof setTimeout>;
  private trackedPromise?:Promise<unknown>;
  private listeners=new Set<Listener>();
  private stopCallbacks=new Set<(key:string)=>void>();
  private snapshot:BackgroundAiSnapshot={running:false};
  private bridge:BackgroundWorkBridge=androidBackgroundWork;
  private unsubBridgeStop?:()=>void;
  private wasRunning=false;
  private lastNotifyAt=0;
  private notifyTimer?:ReturnType<typeof setTimeout>;
  private pendingNotifyPayload?:BackgroundWorkPayload;
  private baseDocumentTitle?:string;
  private pendingOpenAi?:{bookId:string;chapterId:string;at:number};

  requestOpenAiChapter(bookId:string,chapterId:string){
    this.pendingOpenAi={bookId,chapterId,at:Date.now()};
  }

  shouldOpenInAiMode(bookId:string,chapterId:string):boolean{
    if(this.pendingOpenAi&&this.pendingOpenAi.bookId===bookId&&this.pendingOpenAi.chapterId===chapterId&&Date.now()-this.pendingOpenAi.at<5000){
      return true;
    }
    return this.chapter?.bookId===bookId&&this.chapter.chapterId===chapterId&&this.chapter.phase==='running';
  }

  constructor(){
    offlinePreloadManager.subscribe(()=>{
      this.syncState('offline');
    });
    this.attachBridgeStop();
    if(typeof document!=='undefined'){
      document.addEventListener('visibilitychange',()=>{
        if(document.visibilityState==='hidden'){
          if(this.snapshot.running&&this.snapshot.notification){
            this.flushNativeUpdate(this.snapshot.notification);
          }
        }else{
          void closeWebProgressNotification();
        }
      });
    }
  }

  private attachBridgeStop(){
    this.unsubBridgeStop?.();
    this.unsubBridgeStop=this.bridge.onStopRequested(taskKind=>{
      if(taskKind==='chapter'){
        this.cancelChapterTask();
      }else if(taskKind==='offline'){
        offlinePreloadManager.stop();
      }else{
        // 'both', 'all', or 'timeout'
        this.cancelChapterTask();
        offlinePreloadManager.stop();
      }
    });
  }

  setBridgeForTests(bridge:BackgroundWorkBridge){
    this.bridge=bridge;
    this.attachBridgeStop();
  }

  getReaderSessions(){
    return this.sessions;
  }

  subscribe(listener:Listener):()=>void{
    this.listeners.add(listener);
    return()=>{this.listeners.delete(listener);};
  }

  onChapterStopped(listener:(key:string)=>void):()=>void{
    this.stopCallbacks.add(listener);
    return()=>{this.stopCallbacks.delete(listener);};
  }

  getSnapshot():BackgroundAiSnapshot{
    return this.snapshot;
  }

  private emit(){
    const offline=offlinePreloadManager.getLatestState();
    const notification=buildNotificationPayload(this.chapter,offline);
    const running=!!notification;
    this.snapshot={
      chapter:this.chapter?{...this.chapter}:undefined,
      offline,
      running,
      notification,
    };
    for(const listener of this.listeners)listener();
  }

  private syncDocumentTitle(snapshot:BackgroundAiSnapshot){
    if(typeof document==='undefined')return;
    if(snapshot.running&&snapshot.notification){
      if(this.baseDocumentTitle===undefined)this.baseDocumentTitle=document.title||'Thư Phòng';
      const prefix=snapshot.offline&&(snapshot.offline.phase==='ai'||snapshot.offline.phase==='audio')
        ?(snapshot.offline.phase==='audio'
          ?`[Audio ${snapshot.offline.audioChaptersDone}/${snapshot.offline.totalChapters}]`
          :`[Tải ${snapshot.offline.aiDone}/${snapshot.offline.totalChapters}]`)
        :snapshot.chapter?.totalParts&&snapshot.chapter.totalParts>1
          ?`[AI ${snapshot.chapter.doneParts}/${snapshot.chapter.totalParts}]`
          :'[Đang dịch AI]';
      document.title=`${prefix} ${this.baseDocumentTitle}`;
    }else if(this.baseDocumentTitle!==undefined){
      document.title=this.baseDocumentTitle;
      this.baseDocumentTitle=undefined;
    }
  }

  private flushNativeUpdate(payload:BackgroundWorkPayload){
    this.lastNotifyAt=Date.now();
    this.pendingNotifyPayload=undefined;
    if(this.notifyTimer){
      clearTimeout(this.notifyTimer);
      this.notifyTimer=undefined;
    }
    void this.bridge.update(payload);
  }

  private syncState(changedSource:'chapter'|'offline',immediate=false){
    this.emit();
    const snap=this.snapshot;
    this.syncDocumentTitle(snap);

    if(snap.running&&snap.notification){
      const firstStart=!this.wasRunning;
      this.wasRunning=true;
      if(firstStart){
        void this.bridge.ensureNotificationPermission().finally(()=>{
          if(this.snapshot.running&&this.snapshot.notification){
            this.flushNativeUpdate(this.snapshot.notification);
          }
        });
        this.flushNativeUpdate(snap.notification);
        return;
      }
      const elapsed=Date.now()-this.lastNotifyAt;
      if(immediate||elapsed>=NOTIFICATION_THROTTLE_MS){
        this.flushNativeUpdate(snap.notification);
      }else{
        this.pendingNotifyPayload=snap.notification;
        if(!this.notifyTimer){
          this.notifyTimer=setTimeout(()=>{
            this.notifyTimer=undefined;
            if(this.pendingNotifyPayload&&this.snapshot.running){
              this.flushNativeUpdate(this.pendingNotifyPayload);
            }
          },NOTIFICATION_THROTTLE_MS-elapsed);
        }
      }
      return;
    }

    if(this.notifyTimer){
      clearTimeout(this.notifyTimer);
      this.notifyTimer=undefined;
      this.pendingNotifyPayload=undefined;
    }

    if(this.wasRunning){
      this.wasRunning=false;
      const doneTask=changedSource==='offline'?snap.offline:snap.chapter;
      if(changedSource==='offline'&&snap.offline&&(snap.offline.phase==='done'||snap.offline.phase==='error')){
        const title=snap.offline.phase==='done'
          ?(snap.offline.bookTitle?`Hoàn tất tải offline · ${snap.offline.bookTitle}`:'Hoàn tất tải offline')
          :(snap.offline.bookTitle?`Tải offline tạm dừng · ${snap.offline.bookTitle}`:'Tải offline tạm dừng');
        void this.bridge.finish({title,body:snap.offline.message,notifyIfBackground:true});
      }else if(changedSource==='chapter'&&snap.chapter&&(snap.chapter.phase==='done'||snap.chapter.phase==='error')){
        const title=snap.chapter.phase==='done'
          ?(snap.chapter.bookTitle?`Đã dịch xong · ${snap.chapter.bookTitle}`:'Đã dịch xong chương AI')
          :(snap.chapter.bookTitle?`Dịch AI tạm dừng · ${snap.chapter.bookTitle}`:'Dịch AI tạm dừng');
        void this.bridge.finish({title,body:snap.chapter.detail,notifyIfBackground:true});
      }else if(!doneTask||doneTask.phase==='stopped'){
        void this.bridge.stop();
      }else{
        void this.bridge.stop();
      }
    }
  }

  private clearStaged(){
    if(this.stagedTimer){
      clearTimeout(this.stagedTimer);
      this.stagedTimer=undefined;
    }
    this.stagedChapter=undefined;
  }

  private promoteStaged(key:string){
    if(!this.stagedChapter||this.stagedChapter.key!==key)return;
    const promoted=this.stagedChapter;
    this.clearStaged();
    this.chapter=promoted;
    this.syncState('chapter',true);
  }

  trackChapterTask(input:{
    key:string;
    bookId:string;
    chapterId:string;
    bookTitle:string;
    chapterTitle:string;
    model?:string;
    promise:Promise<AiTranslateClientResponse>;
  }){
    if(this.trackedPromise===input.promise&&(this.chapter?.key===input.key||this.stagedChapter?.key===input.key)){
      if(input.bookTitle&&this.chapter?.key===input.key&&!this.chapter.bookTitle){
        this.chapter={...this.chapter,bookTitle:input.bookTitle};
        this.syncState('chapter');
      }
      if(input.bookTitle&&this.stagedChapter?.key===input.key&&!this.stagedChapter.bookTitle){
        this.stagedChapter={...this.stagedChapter,bookTitle:input.bookTitle};
      }
      return;
    }
    this.clearStaged();
    const now=Date.now();
    const task:BackgroundChapterTask={
      key:input.key,
      bookId:input.bookId,
      chapterId:input.chapterId,
      bookTitle:input.bookTitle,
      chapterTitle:input.chapterTitle||'Chương đang dịch',
      model:input.model,
      phase:'running',
      doneParts:0,
      totalParts:0,
      detail:'',
      startedAt:now,
      updatedAt:now,
    };
    task.detail=formatChapterDetail(task);
    // Defer promotion until AI actually dispatches (onModel/onProgress) or >180ms elapses,
    // so instant IndexedDB/RAM cache hits never flash a notification or Foreground Service.
    this.stagedChapter=task;
    this.trackedPromise=input.promise;
    this.stagedTimer=setTimeout(()=>{
      this.stagedTimer=undefined;
      if(this.stagedChapter?.key===input.key&&this.trackedPromise===input.promise){
        this.promoteStaged(input.key);
      }
    },180);

    void input.promise.then(
      result=>{
        if(this.trackedPromise!==input.promise)return;
        if(this.stagedChapter?.key===input.key){
          // Resolved instantly from cache without ever starting network translation.
          this.clearStaged();
          return;
        }
        if(this.chapter?.key!==input.key)return;
        const done:BackgroundChapterTask={
          ...this.chapter,
          phase:'done',
          model:result.model||this.chapter.model,
          doneParts:Math.max(this.chapter.totalParts,this.chapter.doneParts,1),
          totalParts:Math.max(this.chapter.totalParts,1),
          updatedAt:Date.now(),
        };
        done.detail=formatChapterDetail(done);
        this.chapter=done;
        this.syncState('chapter',true);
      },
      error=>{
        if(this.trackedPromise!==input.promise)return;
        if(this.stagedChapter?.key===input.key){
          this.clearStaged();
          return;
        }
        if(this.chapter?.key!==input.key)return;
        const aborted=(error as {name?:string}|undefined)?.name==='AbortError';
        const message=error instanceof Error&&error.message?error.message:'Kết nối gián đoạn.';
        const failed:BackgroundChapterTask={
          ...this.chapter,
          phase:aborted?'stopped':'error',
          error:aborted?undefined:message,
          updatedAt:Date.now(),
        };
        failed.detail=formatChapterDetail(failed);
        this.chapter=failed;
        this.syncState('chapter',true);
      },
    );
  }

  updateChapterModel(key:string,model:string){
    if(this.stagedChapter?.key===key){
      this.stagedChapter={...this.stagedChapter,model,updatedAt:Date.now()};
      this.stagedChapter.detail=formatChapterDetail(this.stagedChapter);
      this.promoteStaged(key);
      return;
    }
    if(!this.chapter||this.chapter.key!==key||this.chapter.phase!=='running')return;
    if(this.chapter.model===model)return;
    const next:BackgroundChapterTask={...this.chapter,model,updatedAt:Date.now()};
    next.detail=formatChapterDetail(next);
    this.chapter=next;
    this.syncState('chapter');
  }

  updateChapterProgress(key:string,progress:AiPartsProgress){
    const doneParts=progress.leafProgress?.done??progress.done;
    const totalParts=progress.leafProgress?.total??progress.total;
    if(this.stagedChapter?.key===key){
      this.stagedChapter={...this.stagedChapter,doneParts,totalParts,updatedAt:Date.now()};
      this.stagedChapter.detail=formatChapterDetail(this.stagedChapter);
      this.promoteStaged(key);
      return;
    }
    if(!this.chapter||this.chapter.key!==key||this.chapter.phase!=='running')return;
    if(this.chapter.doneParts===doneParts&&this.chapter.totalParts===totalParts)return;
    const next:BackgroundChapterTask={
      ...this.chapter,
      doneParts,
      totalParts,
      updatedAt:Date.now(),
    };
    next.detail=formatChapterDetail(next);
    this.chapter=next;
    this.syncState('chapter');
  }

  cancelChapterTask(key?:string){
    const targetKey=key??this.chapter?.key??this.stagedChapter?.key;
    if(this.stagedChapter&&(!key||this.stagedChapter.key===key)){
      this.clearStaged();
    }
    if(targetKey){
      this.sessions.aiSession.cancel(targetKey);
      this.sessions.epubSession.cancel(targetKey);
      for(const cb of this.stopCallbacks)cb(targetKey);
    }
    if(this.chapter&&(!key||this.chapter.key===key)){
      if(this.chapter.phase==='running'){
        const stopped:BackgroundChapterTask={
          ...this.chapter,
          phase:'stopped',
          updatedAt:Date.now(),
        };
        stopped.detail=formatChapterDetail(stopped);
        this.chapter=stopped;
        this.syncState('chapter',true);
      }
    }
  }

  dismissChapterTask(){
    if(this.chapter?.phase==='running')return;
    this.chapter=undefined;
    this.trackedPromise=undefined;
    this.emit();
  }

  dismissOfflineTask(){
    offlinePreloadManager.dismissState();
  }

  /**
   * Called when Reader unmounts (user navigated back to Library / StoryDetail / Settings).
   * Preserves an active foreground chapter AI translation so it finishes in background
   * and writes into IndexedDB cache; cancels speculative prewarm keys.
   */
  onReaderLeave(){
    const keep=this.chapter?.phase==='running'?[this.chapter.key]:this.stagedChapter?[this.stagedChapter.key]:[];
    if(this.stagedChapter)this.promoteStaged(this.stagedChapter.key);
    this.sessions.aiSession.cancelPendingExcept(keep);
    this.sessions.epubSession.cancelPendingExcept(keep);
  }

  onReaderNonAiMode(bookId:string,chapterId:string){
    const active=this.chapter?.phase==='running'?this.chapter:this.stagedChapter;
    if(active){
      if(active.bookId===bookId&&active.chapterId===chapterId){
        this.cancelChapterTask(active.key);
        this.sessions.aiSession.cancelPendingExcept([]);
        this.sessions.epubSession.cancelPendingExcept([]);
        return;
      }
      this.sessions.aiSession.cancelPendingExcept([active.key]);
      this.sessions.epubSession.cancelPendingExcept([active.key]);
      return;
    }
    this.sessions.aiSession.cancelPendingExcept([]);
    this.sessions.epubSession.cancelPendingExcept([]);
  }

  resetForTests(){
    this.clearStaged();
    this.sessions.aiSession.clear();
    this.sessions.epubSession.clear();
    this.sessions=makeReaderSessions();
    this.chapter=undefined;
    this.trackedPromise=undefined;
    this.wasRunning=false;
    if(this.notifyTimer){
      clearTimeout(this.notifyTimer);
      this.notifyTimer=undefined;
    }
    this.pendingNotifyPayload=undefined;
    this.emit();
  }
}

export const backgroundAiManager=new BackgroundAiManager();
