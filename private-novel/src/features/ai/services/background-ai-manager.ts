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
import {aiTranslationStore} from './ai-translation-store';
import {loadPreviousChapterContextSnapshot} from './ai-chapter-context';
import {
  readAiParts,
  readAiReadingCache,
  readCompletedAiReadingCache,
  writeAiPart,
  writeAiReadingCache,
  writeCompletedAiTranslation,
} from './ai-reading-cache';
import type {AiTranslateClientResponse} from './ai-translate';
import {offlinePreloadManager,type OfflinePreloadState} from './offline-preload-runner';
import {
  registerBackgroundAiRuntime,
  type BackgroundAiSnapshot,
  type BackgroundChapterTask,
  type BackgroundPrewarmTask,
} from './background-ai-channel';

export type {BackgroundAiSnapshot,BackgroundChapterTask,BackgroundPrewarmTask};

type Listener=()=>void;
const NOTIFICATION_THROTTLE_MS=350;
const CHAPTER_HANDOFF_MS=2000;
const PREWARM_HANDOFF_MS=1500;

function formatChapterDetail(task:Pick<BackgroundChapterTask,'chapterTitle'|'model'|'doneParts'|'totalParts'|'phase'|'error'>):string{
  const modelText=task.model?` · ${aiModelLabel(task.model)}`:'';
  if(task.phase==='done')return `Đã dịch xong: ${task.chapterTitle}${modelText}`;
  if(task.phase==='stopped')return `Đã dừng dịch: ${task.chapterTitle}`;
  if(task.phase==='error')return `Chưa dịch xong ${task.chapterTitle}: ${task.error||'Lỗi kết nối'}`;
  const partText=task.totalParts>1?` · ${task.doneParts}/${task.totalParts} phần`:'';
  return `${task.chapterTitle}${partText}${modelText}`;
}

function formatPrewarmDetail(task:Pick<BackgroundPrewarmTask,'totalCount'|'readyCount'|'activeOffset'|'activeChapterTitle'|'model'|'doneParts'|'totalParts'|'retrying'|'phase'|'error'>):string{
  if(task.phase==='done')return `Đã dịch sẵn ${task.readyCount}/${task.totalCount} chương kế tiếp`;
  if(task.phase==='stopped')return `Đã dừng dịch sẵn (${task.readyCount}/${task.totalCount} chương)`;
  if(task.phase==='error')return `Dịch sẵn tạm dừng (${task.readyCount}/${task.totalCount}): ${task.error||'Lỗi kết nối'}`;
  const slot=task.activeOffset!==undefined?`+${task.activeOffset+1}`:'';
  const prefix=task.totalCount>1?`Sẵn ${task.readyCount}/${task.totalCount} · `:'';
  const action=task.retrying
    ?(typeof navigator!=='undefined'&&navigator.onLine===false?'Chờ mạng thử lại':'Chờ thử lại')
    :'Đang dịch';
  const titlePart=task.activeChapterTitle?` · ${task.activeChapterTitle}`:'';
  const partText=task.totalParts>1?` · ${task.doneParts}/${task.totalParts} phần`:'';
  const modelText=task.model?` · ${aiModelLabel(task.model)}`:'';
  return `${prefix}${action}${slot?` ${slot}`:''}${titlePart}${partText}${modelText}`;
}

function buildNotificationPayload(
  chapter?:BackgroundChapterTask,
  prewarm?:BackgroundPrewarmTask,
  offline?:OfflinePreloadState,
):BackgroundWorkPayload|undefined{
  const chapterRunning=chapter?.phase==='running';
  const prewarmRunning=prewarm?.phase==='running';
  const offlineRunning=offline?.phase==='ai';
  if(!chapterRunning&&!prewarmRunning&&!offlineRunning)return undefined;

  if((chapterRunning||prewarmRunning)&&offlineRunning){
    const offStep=`Tải offline ${offline!.aiDone}/${offline!.totalChapters}`;
    const fgStep=chapterRunning
      ?`Đang dịch ${chapter!.chapterTitle}`
      :`Dịch sẵn ${prewarm!.detail}`;
    return {
      title:chapterRunning?'Thư Phòng · Đang dịch AI & tải offline':'Thư Phòng · Dịch sẵn AI & tải offline',
      body:`${offStep} · ${fgStep}`,
      progress:offline!.aiDone,
      max:Math.max(1,offline!.totalChapters),
      indeterminate:false,
      taskKind:'both',
    };
  }

  if(offlineRunning&&offline){
    const title=offline.bookTitle?`Tải offline · ${offline.bookTitle}`:'Tải trước offline';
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

  if(chapterRunning&&chapter){
    const title=chapter.bookTitle?`Đang dịch AI · ${chapter.bookTitle}`:'Đang dịch AI';
    const hasParts=chapter.totalParts>1;
    return {
      title,
      body:chapter.detail,
      progress:hasParts?Math.min(chapter.doneParts,chapter.totalParts):0,
      max:hasParts?chapter.totalParts:0,
      indeterminate:!hasParts,
      taskKind:'chapter',
    };
  }

  const title=prewarm!.bookTitle?`Đang dịch sẵn AI · ${prewarm!.bookTitle}`:'Đang dịch sẵn AI';
  if(prewarm!.totalCount>1){
    return {
      title,
      body:prewarm!.detail,
      progress:Math.min(prewarm!.readyCount,prewarm!.totalCount),
      max:prewarm!.totalCount,
      indeterminate:false,
      taskKind:'prewarm',
    };
  }
  const hasParts=prewarm!.totalParts>1;
  return {
    title,
    body:prewarm!.detail,
    progress:hasParts?Math.min(prewarm!.doneParts,prewarm!.totalParts):0,
    max:hasParts?prewarm!.totalParts:0,
    indeterminate:!hasParts,
    taskKind:'prewarm',
  };
}

function makeReaderSessions(){
  const sharedAiControl:AiPartsControl={throttled:false,waitUntil:0};
  const persisted={
    readCompleted:readCompletedAiReadingCache,
    writeCompleted:writeCompletedAiTranslation,
    read:readAiReadingCache,
    write:writeAiReadingCache,
    readParts:readAiParts,
    writePart:writeAiPart,
    readChapterContext:(source:{bookId:string;id:string},signal?:AbortSignal)=>loadPreviousChapterContextSnapshot(source.bookId,source.id,aiTranslationStore,{signal}),
  };
  const aiSession=new AiReadingSession(undefined,persisted,undefined,true,undefined,sharedAiControl);
  const epubSession=new EpubAiSession(persisted,undefined,true,undefined,sharedAiControl);
  return {aiSession,epubSession,sharedAiControl};
}

type StagedPrewarm=BackgroundPrewarmTask&{
  inheritedFrom:'none'|'chapter'|'prewarm';
  onStop?:()=>void;
};

/**
 * Coordinates Reader chapter AI & sequential prewarm persistence across screen navigation
 * and backgrounding, combines live status with offline batch preload, and drives Android
 * Foreground Service notifications + Stop actions without stopping between chapter -> prewarm.
 */
class BackgroundAiManager {
  private sessions=makeReaderSessions();
  private chapter?:BackgroundChapterTask;
  private stagedChapter?:BackgroundChapterTask;
  private stagedTimer?:ReturnType<typeof setTimeout>;
  private trackedPromise?:Promise<unknown>;
  private chapterExpectPrewarm?:()=>boolean;
  private chapterHandoffActive=false;
  private chapterHandoffTimer?:ReturnType<typeof setTimeout>;

  private prewarm?:BackgroundPrewarmTask;
  private stagedPrewarm?:StagedPrewarm;
  private stagedPrewarmTimer?:ReturnType<typeof setTimeout>;
  private prewarmStopCb?:()=>void;
  private prewarmRunSeq=0;
  private prewarmHandoffRunId?:number;
  private prewarmHandoffTimer?:ReturnType<typeof setTimeout>;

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
    return this.chapter?.bookId===bookId
      &&this.chapter.chapterId===chapterId
      &&(this.chapter.phase==='running'||this.chapter.phase==='done');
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
      }else if(taskKind==='prewarm'){
        this.cancelPrewarmTask();
      }else if(taskKind==='offline'){
        offlinePreloadManager.stop();
      }else{
        // 'both', 'all', or 'timeout'
        this.cancelChapterTask();
        this.cancelPrewarmTask();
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
    const notification=buildNotificationPayload(this.chapter,this.prewarm,offline);
    const running=!!notification;
    this.snapshot={
      chapter:this.chapter?{...this.chapter}:undefined,
      prewarm:this.prewarm?{...this.prewarm}:undefined,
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
      const prefix=snapshot.offline&&snapshot.offline.phase==='ai'
        ?`[Tải ${snapshot.offline.aiDone}/${snapshot.offline.totalChapters}]`
        :snapshot.chapter?.phase==='running'
          ?(snapshot.chapter.totalParts>1
            ?`[AI ${snapshot.chapter.doneParts}/${snapshot.chapter.totalParts}]`
            :'[Đang dịch AI]')
          :snapshot.prewarm?.totalCount&&snapshot.prewarm.totalCount>1
            ?`[AI sẵn ${snapshot.prewarm.readyCount}/${snapshot.prewarm.totalCount}]`
            :'[Đang dịch sẵn AI]';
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

  private hasPendingHandoff():boolean{
    return this.chapterHandoffActive
      ||!!(this.stagedPrewarm&&this.stagedPrewarm.inheritedFrom!=='none')
      ||this.prewarmHandoffRunId!==undefined;
  }

  private syncState(changedSource:'chapter'|'prewarm'|'offline',immediate=false){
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

    // Hold Android Foreground Service continuously during expected chapter -> prewarm or
    // retry transitions so Android 12+ never rejects restarting from background.
    if(this.wasRunning&&this.hasPendingHandoff()){
      return;
    }

    if(this.wasRunning){
      this.wasRunning=false;
      const doneTask=changedSource==='offline'
        ?snap.offline
        :changedSource==='prewarm'
          ?snap.prewarm
          :snap.chapter;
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
      }else if(changedSource==='prewarm'&&snap.prewarm&&(snap.prewarm.phase==='done'||snap.prewarm.phase==='error')){
        const title=snap.prewarm.phase==='done'
          ?(snap.prewarm.bookTitle?`Đã dịch sẵn AI · ${snap.prewarm.bookTitle}`:'Đã dịch sẵn AI')
          :(snap.prewarm.bookTitle?`Dịch sẵn AI tạm dừng · ${snap.prewarm.bookTitle}`:'Dịch sẵn AI tạm dừng');
        void this.bridge.finish({title,body:snap.prewarm.detail,notifyIfBackground:true});
      }else if(!doneTask||doneTask.phase==='stopped'){
        void this.bridge.stop();
      }else{
        void this.bridge.stop();
      }
    }
  }

  private clearChapterHandoff(){
    this.chapterHandoffActive=false;
    if(this.chapterHandoffTimer){
      clearTimeout(this.chapterHandoffTimer);
      this.chapterHandoffTimer=undefined;
    }
  }

  private clearPrewarmHandoff(){
    this.prewarmHandoffRunId=undefined;
    if(this.prewarmHandoffTimer){
      clearTimeout(this.prewarmHandoffTimer);
      this.prewarmHandoffTimer=undefined;
    }
  }

  private clearStaged(){
    if(this.stagedTimer){
      clearTimeout(this.stagedTimer);
      this.stagedTimer=undefined;
    }
    this.stagedChapter=undefined;
  }

  private clearStagedPrewarm(){
    if(this.stagedPrewarmTimer){
      clearTimeout(this.stagedPrewarmTimer);
      this.stagedPrewarmTimer=undefined;
    }
    this.stagedPrewarm=undefined;
  }

  private promoteStaged(key:string){
    if(!this.stagedChapter||this.stagedChapter.key!==key)return;
    const promoted=this.stagedChapter;
    this.clearStaged();
    if(this.prewarmHandoffRunId!==undefined&&this.prewarm?.runId===this.prewarmHandoffRunId&&this.prewarm.phase==='running'){
      this.clearPrewarmHandoff();
      this.prewarm={
        ...this.prewarm,
        phase:'stopped',
        retrying:false,
        activeOffset:undefined,
        activeKey:undefined,
        updatedAt:Date.now(),
      };
      this.prewarm.detail=formatPrewarmDetail(this.prewarm);
    }
    this.chapter=promoted;
    this.syncState('chapter',true);
  }

  private promoteStagedPrewarm(runId:number){
    if(!this.stagedPrewarm||this.stagedPrewarm.runId!==runId)return;
    const {inheritedFrom:_inherited,onStop,...task}=this.stagedPrewarm;
    this.clearStagedPrewarm();
    this.clearPrewarmHandoff();
    this.clearChapterHandoff();
    this.prewarm=task;
    this.prewarmStopCb=onStop;
    this.syncState('prewarm',true);
  }

  trackChapterTask(input:{
    key:string;
    bookId:string;
    chapterId:string;
    bookTitle:string;
    chapterTitle:string;
    model?:string;
    promise:Promise<AiTranslateClientResponse>;
    expectPrewarm?:()=>boolean;
  }){
    if(this.trackedPromise===input.promise&&(this.chapter?.key===input.key||this.stagedChapter?.key===input.key)){
      if(input.expectPrewarm)this.chapterExpectPrewarm=input.expectPrewarm;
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
    this.clearChapterHandoff();
    this.chapterExpectPrewarm=input.expectPrewarm;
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
        const willPrewarm=!!this.chapterExpectPrewarm?.();
        this.chapterExpectPrewarm=undefined;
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
        if(willPrewarm&&this.wasRunning&&!this.stagedPrewarm&&this.prewarm?.phase!=='running'){
          this.chapterHandoffActive=true;
          this.chapterHandoffTimer=setTimeout(()=>{
            this.chapterHandoffTimer=undefined;
            if(!this.chapterHandoffActive)return;
            this.chapterHandoffActive=false;
            this.syncState('chapter',true);
          },CHAPTER_HANDOFF_MS);
        }
        this.syncState('chapter',true);
      },
      error=>{
        if(this.trackedPromise!==input.promise)return;
        this.chapterExpectPrewarm=undefined;
        this.clearChapterHandoff();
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

  startPrewarmTask(input:{
    ownerKey:string;
    bookId:string;
    chapterId:string;
    bookTitle:string;
    totalCount:number;
    onStop?:()=>void;
  }):number{
    const inheritedFrom:StagedPrewarm['inheritedFrom']=this.chapterHandoffActive
      ?'chapter'
      :(this.prewarmHandoffRunId!==undefined||this.prewarm?.phase==='running'&&this.wasRunning)
        ?'prewarm'
        :'none';
    this.clearChapterHandoff();
    this.clearPrewarmHandoff();
    this.clearStagedPrewarm();
    if(this.prewarm?.phase==='running'){
      this.prewarm=undefined;
      this.prewarmStopCb=undefined;
    }
    const runId=++this.prewarmRunSeq;
    const now=Date.now();
    const task:StagedPrewarm={
      runId,
      ownerKey:input.ownerKey,
      bookId:input.bookId,
      chapterId:input.chapterId,
      bookTitle:input.bookTitle,
      totalCount:input.totalCount,
      readyCount:0,
      doneParts:0,
      totalParts:0,
      phase:'running',
      detail:'',
      startedAt:now,
      updatedAt:now,
      inheritedFrom,
      onStop:input.onStop,
    };
    task.detail=formatPrewarmDetail(task);
    this.stagedPrewarm=task;
    this.stagedPrewarmTimer=setTimeout(()=>{
      this.stagedPrewarmTimer=undefined;
      if(this.stagedPrewarm?.runId===runId){
        this.promoteStagedPrewarm(runId);
      }
    },180);
    return runId;
  }

  updatePrewarmTarget(runId:number,update:{
    offset:number;
    readyCount:number;
    totalCount:number;
    activeKey?:string;
    chapterTitle?:string;
  }){
    const patch={
      readyCount:update.readyCount,
      totalCount:update.totalCount,
      activeOffset:update.offset,
      activeKey:update.activeKey,
      activeChapterTitle:update.chapterTitle,
      doneParts:0,
      totalParts:0,
      retrying:false,
      updatedAt:Date.now(),
    };
    if(this.stagedPrewarm?.runId===runId){
      const next={...this.stagedPrewarm,...patch};
      next.detail=formatPrewarmDetail(next);
      this.stagedPrewarm=next;
      return;
    }
    if(!this.prewarm||this.prewarm.runId!==runId||this.prewarm.phase!=='running')return;
    const next={...this.prewarm,...patch};
    next.detail=formatPrewarmDetail(next);
    this.prewarm=next;
    this.syncState('prewarm');
  }

  updatePrewarmModel(runId:number,update:{
    offset:number;
    readyCount:number;
    totalCount:number;
    activeKey?:string;
    chapterTitle?:string;
    model:string;
  }){
    const patch={
      readyCount:update.readyCount,
      totalCount:update.totalCount,
      activeOffset:update.offset,
      ...(update.activeKey!==undefined?{activeKey:update.activeKey}:{}),
      ...(update.chapterTitle!==undefined?{activeChapterTitle:update.chapterTitle}:{}),
      model:update.model,
      retrying:false,
      updatedAt:Date.now(),
    };
    if(this.stagedPrewarm?.runId===runId){
      const next={...this.stagedPrewarm,...patch};
      next.detail=formatPrewarmDetail(next);
      this.stagedPrewarm=next;
      this.promoteStagedPrewarm(runId);
      return;
    }
    if(!this.prewarm||this.prewarm.runId!==runId||this.prewarm.phase!=='running')return;
    const next={...this.prewarm,...patch};
    next.detail=formatPrewarmDetail(next);
    this.prewarm=next;
    this.syncState('prewarm');
  }

  updatePrewarmProgress(runId:number,update:{
    offset:number;
    readyCount:number;
    totalCount:number;
    activeKey?:string;
    chapterTitle?:string;
    progress:AiPartsProgress;
  }){
    const doneParts=update.progress.leafProgress?.done??update.progress.done;
    const totalParts=update.progress.leafProgress?.total??update.progress.total;
    const patch={
      readyCount:update.readyCount,
      totalCount:update.totalCount,
      activeOffset:update.offset,
      ...(update.activeKey!==undefined?{activeKey:update.activeKey}:{}),
      ...(update.chapterTitle!==undefined?{activeChapterTitle:update.chapterTitle}:{}),
      doneParts,
      totalParts,
      retrying:false,
      updatedAt:Date.now(),
    };
    if(this.stagedPrewarm?.runId===runId){
      const next={...this.stagedPrewarm,...patch};
      next.detail=formatPrewarmDetail(next);
      this.stagedPrewarm=next;
      this.promoteStagedPrewarm(runId);
      return;
    }
    if(!this.prewarm||this.prewarm.runId!==runId||this.prewarm.phase!=='running')return;
    if(this.prewarm.doneParts===doneParts&&this.prewarm.totalParts===totalParts&&this.prewarm.activeOffset===update.offset&&!this.prewarm.retrying)return;
    const next={...this.prewarm,...patch};
    next.detail=formatPrewarmDetail(next);
    this.prewarm=next;
    this.syncState('prewarm');
  }

  updatePrewarmReady(runId:number,update:{
    readyCount:number;
    totalCount:number;
    nextOffset?:number;
  }){
    const patch={
      readyCount:update.readyCount,
      totalCount:update.totalCount,
      activeOffset:update.nextOffset,
      doneParts:0,
      totalParts:0,
      retrying:false,
      updatedAt:Date.now(),
    };
    if(this.stagedPrewarm?.runId===runId){
      const next={...this.stagedPrewarm,...patch};
      next.detail=formatPrewarmDetail(next);
      this.stagedPrewarm=next;
      return;
    }
    if(!this.prewarm||this.prewarm.runId!==runId||this.prewarm.phase!=='running')return;
    const next={...this.prewarm,...patch};
    next.detail=formatPrewarmDetail(next);
    this.prewarm=next;
    this.syncState('prewarm',true);
  }

  updatePrewarmRetry(runId:number,update:{
    offset:number;
    readyCount:number;
    totalCount:number;
    activeKey?:string;
    chapterTitle?:string;
  }){
    const patch={
      readyCount:update.readyCount,
      totalCount:update.totalCount,
      activeOffset:update.offset,
      ...(update.activeKey!==undefined?{activeKey:update.activeKey}:{}),
      ...(update.chapterTitle!==undefined?{activeChapterTitle:update.chapterTitle}:{}),
      retrying:true,
      updatedAt:Date.now(),
    };
    if(this.stagedPrewarm?.runId===runId){
      const next={...this.stagedPrewarm,...patch};
      next.detail=formatPrewarmDetail(next);
      this.stagedPrewarm=next;
      this.promoteStagedPrewarm(runId);
      return;
    }
    if(!this.prewarm||this.prewarm.runId!==runId||this.prewarm.phase!=='running')return;
    const next={...this.prewarm,...patch};
    next.detail=formatPrewarmDetail(next);
    this.prewarm=next;
    this.syncState('prewarm',true);
  }

  finishPrewarmTask(runId:number,outcome:'done'|'error'|'stopped',errorMessage?:string,readyCountOverride?:number){
    if(this.stagedPrewarm?.runId===runId){
      const staged=this.stagedPrewarm;
      this.clearStagedPrewarm();
      if(this.prewarmHandoffRunId===runId)this.clearPrewarmHandoff();
      if(staged.inheritedFrom==='chapter'){
        this.syncState('chapter',true);
      }else if(staged.inheritedFrom==='prewarm'){
        const {inheritedFrom:_inherited,onStop:_onStop,...base}=staged;
        const done:BackgroundPrewarmTask={
          ...base,
          phase:outcome,
          readyCount:readyCountOverride??base.readyCount,
          retrying:false,
          activeOffset:undefined,
          activeKey:undefined,
          error:outcome==='error'?errorMessage:undefined,
          updatedAt:Date.now(),
        };
        done.detail=formatPrewarmDetail(done);
        this.prewarm=done;
        this.syncState('prewarm',true);
      }
      return;
    }
    if(this.prewarmHandoffRunId===runId)this.clearPrewarmHandoff();
    if(this.prewarm?.runId!==runId)return;
    this.prewarmStopCb=undefined;
    if(this.prewarm.phase!=='running')return;
    const finished:BackgroundPrewarmTask={
      ...this.prewarm,
      phase:outcome,
      readyCount:readyCountOverride??this.prewarm.readyCount,
      retrying:false,
      activeOffset:undefined,
      activeKey:undefined,
      error:outcome==='error'?errorMessage:undefined,
      updatedAt:Date.now(),
    };
    finished.detail=formatPrewarmDetail(finished);
    this.prewarm=finished;
    this.syncState('prewarm',true);
  }

  /**
   * Hold Android Foreground Service briefly across Reader effect restarts (auto-retry or chapter next/prev)
   * so the replacement run inherits the active FGS without dropping to stopped in background.
   */
  deferPrewarmCleanup(runId:number,handoffMs=PREWARM_HANDOFF_MS){
    if(this.prewarmHandoffRunId===runId)return;
    if(this.stagedPrewarm?.runId===runId){
      const inherited=this.stagedPrewarm.inheritedFrom!=='none'||this.wasRunning;
      if(!inherited){
        this.clearStagedPrewarm();
        return;
      }
      this.stagedPrewarm={...this.stagedPrewarm,onStop:undefined};
      this.prewarmHandoffRunId=runId;
      if(this.prewarmHandoffTimer)clearTimeout(this.prewarmHandoffTimer);
      this.prewarmHandoffTimer=setTimeout(()=>{
        this.prewarmHandoffTimer=undefined;
        if(this.prewarmHandoffRunId!==runId)return;
        this.prewarmHandoffRunId=undefined;
        if(this.stagedPrewarm?.runId===runId){
          const from=this.stagedPrewarm.inheritedFrom;
          this.clearStagedPrewarm();
          this.syncState(from==='chapter'&&this.chapter?.phase==='done'?'chapter':'prewarm',true);
        }else{
          this.syncState(this.chapter?.phase==='done'?'chapter':'prewarm',true);
        }
      },handoffMs);
      return;
    }
    if(this.prewarm?.runId!==runId||this.prewarm.phase!=='running')return;
    this.prewarmStopCb=undefined;
    this.prewarmHandoffRunId=runId;
    if(this.prewarmHandoffTimer)clearTimeout(this.prewarmHandoffTimer);
    this.prewarmHandoffTimer=setTimeout(()=>{
      this.prewarmHandoffTimer=undefined;
      if(this.prewarmHandoffRunId!==runId)return;
      this.prewarmHandoffRunId=undefined;
      if(this.prewarm?.runId===runId&&this.prewarm.phase==='running'){
        const stopped:BackgroundPrewarmTask={
          ...this.prewarm,
          phase:'stopped',
          retrying:false,
          activeOffset:undefined,
          activeKey:undefined,
          updatedAt:Date.now(),
        };
        stopped.detail=formatPrewarmDetail(stopped);
        this.prewarm=stopped;
        this.syncState('prewarm',true);
      }
    },handoffMs);
  }

  cancelPrewarmTask(ownerKey?:string){
    const hadChapterHandoff=(!ownerKey||this.chapter?.key===ownerKey)&&this.chapterHandoffActive;
    if(!ownerKey||this.chapter?.key===ownerKey)this.clearChapterHandoff();
    if(!ownerKey||this.prewarm?.ownerKey===ownerKey||this.stagedPrewarm?.ownerKey===ownerKey){
      this.clearPrewarmHandoff();
    }
    let synced=false;
    if(this.stagedPrewarm&&(!ownerKey||this.stagedPrewarm.ownerKey===ownerKey)){
      const staged=this.stagedPrewarm;
      this.clearStagedPrewarm();
      if(staged.activeKey){
        this.sessions.aiSession.cancel(staged.activeKey);
        this.sessions.epubSession.cancel(staged.activeKey);
      }
      staged.onStop?.();
      if(staged.inheritedFrom==='chapter'){
        this.syncState('chapter',true);
        synced=true;
      }else if(staged.inheritedFrom==='prewarm'){
        this.syncState('prewarm',true);
        synced=true;
      }
    }
    if(this.prewarm&&(!ownerKey||this.prewarm.ownerKey===ownerKey)){
      const stopCb=this.prewarmStopCb;
      const activeKey=this.prewarm.activeKey;
      this.prewarmStopCb=undefined;
      if(activeKey){
        this.sessions.aiSession.cancel(activeKey);
        this.sessions.epubSession.cancel(activeKey);
      }
      stopCb?.();
      if(this.prewarm.phase==='running'){
        const stopped:BackgroundPrewarmTask={
          ...this.prewarm,
          phase:'stopped',
          retrying:false,
          activeOffset:undefined,
          activeKey:undefined,
          updatedAt:Date.now(),
        };
        stopped.detail=formatPrewarmDetail(stopped);
        this.prewarm=stopped;
        this.syncState('prewarm',true);
        synced=true;
      }
    }
    if(!synced&&hadChapterHandoff&&this.wasRunning&&!this.hasPendingHandoff()){
      this.syncState('chapter',true);
    }
  }

  cancelChapterTask(key?:string){
    this.chapterExpectPrewarm=undefined;
    this.clearChapterHandoff();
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
    this.chapterExpectPrewarm=undefined;
    this.clearChapterHandoff();
    this.cancelPrewarmTask();
    const keep=this.chapter?.phase==='running'?[this.chapter.key]:this.stagedChapter?[this.stagedChapter.key]:[];
    if(this.stagedChapter)this.promoteStaged(this.stagedChapter.key);
    this.sessions.aiSession.cancelPendingExcept(keep);
    this.sessions.epubSession.cancelPendingExcept(keep);
  }

  onReaderNonAiMode(bookId:string,chapterId:string){
    if(this.prewarm?.bookId===bookId||this.stagedPrewarm?.bookId===bookId){
      this.cancelPrewarmTask();
    }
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
    if(this.chapter?.bookId===bookId&&this.chapter.chapterId===chapterId&&this.chapter.phase==='done'){
      this.chapter=undefined;
      this.trackedPromise=undefined;
      this.emit();
    }
    this.sessions.aiSession.cancelPendingExcept([]);
    this.sessions.epubSession.cancelPendingExcept([]);
  }

  resetForTests(){
    this.clearStaged();
    this.clearChapterHandoff();
    this.clearPrewarmHandoff();
    this.clearStagedPrewarm();
    this.chapterExpectPrewarm=undefined;
    this.prewarm=undefined;
    this.prewarmStopCb=undefined;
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
registerBackgroundAiRuntime({
  subscribe:listener=>backgroundAiManager.subscribe(listener),
  getSnapshot:()=>backgroundAiManager.getSnapshot(),
  cancelChapterTask:key=>backgroundAiManager.cancelChapterTask(key),
  dismissChapterTask:()=>backgroundAiManager.dismissChapterTask(),
  dismissOfflineTask:()=>backgroundAiManager.dismissOfflineTask(),
  requestOpenAiChapter:(bookId,chapterId)=>backgroundAiManager.requestOpenAiChapter(bookId,chapterId),
  stopOffline:bookId=>offlinePreloadManager.stop(bookId),
  requestOfflinePanelOpen:bookId=>offlinePreloadManager.requestPanelOpen(bookId),
});
