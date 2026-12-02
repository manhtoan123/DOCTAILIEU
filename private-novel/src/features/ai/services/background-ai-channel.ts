import type {BackgroundWorkPayload} from '../../../core/background-work';
import type {OfflinePreloadState} from './offline-preload-runner';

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

export interface BackgroundPrewarmTask {
  runId:number;
  ownerKey:string;
  bookId:string;
  chapterId:string;
  bookTitle:string;
  totalCount:number;
  readyCount:number;
  activeOffset?:number;
  activeKey?:string;
  activeChapterTitle?:string;
  model?:string;
  doneParts:number;
  totalParts:number;
  retrying?:boolean;
  phase:'running'|'done'|'error'|'stopped';
  detail:string;
  error?:string;
  startedAt:number;
  updatedAt:number;
}

export interface BackgroundAiSnapshot {
  chapter?:BackgroundChapterTask;
  prewarm?:BackgroundPrewarmTask;
  offline?:OfflinePreloadState;
  running:boolean;
  notification?:BackgroundWorkPayload;
}

export interface BackgroundAiRuntime {
  subscribe(listener:()=>void):()=>void;
  getSnapshot():BackgroundAiSnapshot;
  cancelChapterTask(key:string):void;
  dismissChapterTask():void;
  dismissOfflineTask():void;
  requestOpenAiChapter(bookId:string,chapterId:string):void;
  stopOffline(bookId?:string):void;
  requestOfflinePanelOpen(bookId:string):void;
}

const IDLE_SNAPSHOT:BackgroundAiSnapshot={running:false};
const listeners=new Set<()=>void>();
let runtime:BackgroundAiRuntime|undefined;
let unsubRuntime:(()=>void)|undefined;

function notifyAll(){
  for(const listener of listeners)listener();
}

export function registerBackgroundAiRuntime(next:BackgroundAiRuntime){
  unsubRuntime?.();
  runtime=next;
  unsubRuntime=next.subscribe(notifyAll);
  notifyAll();
}

export const backgroundAiChannel={
  subscribe(listener:()=>void):()=>void{
    listeners.add(listener);
    return()=>{listeners.delete(listener);};
  },
  getSnapshot():BackgroundAiSnapshot{
    return runtime?runtime.getSnapshot():IDLE_SNAPSHOT;
  },
  cancelChapterTask(key:string){
    runtime?.cancelChapterTask(key);
  },
  dismissChapterTask(){
    runtime?.dismissChapterTask();
  },
  dismissOfflineTask(){
    runtime?.dismissOfflineTask();
  },
  requestOpenAiChapter(bookId:string,chapterId:string){
    runtime?.requestOpenAiChapter(bookId,chapterId);
  },
  stopOffline(bookId?:string){
    runtime?.stopOffline(bookId);
  },
  requestOfflinePanelOpen(bookId:string){
    runtime?.requestOfflinePanelOpen(bookId);
  },
};
