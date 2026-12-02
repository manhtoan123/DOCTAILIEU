import {registerPlugin,type PluginListenerHandle} from '@capacitor/core';
import {isAndroidApp} from './runtime-origin';

export interface BackgroundWorkPayload {
  title:string;
  body:string;
  progress:number;
  max:number;
  indeterminate:boolean;
  taskKind:'chapter'|'prewarm'|'offline'|'both';
}

export interface BackgroundWorkFinishPayload {
  title?:string;
  body?:string;
  notifyIfBackground?:boolean;
}

export interface BackgroundWorkBridge {
  ensureNotificationPermission():Promise<{granted:boolean}>;
  update(payload:BackgroundWorkPayload):Promise<void>;
  finish(payload:BackgroundWorkFinishPayload):Promise<void>;
  stop():Promise<void>;
  onStopRequested(listener:(taskKind:string)=>void):()=>void;
}

interface BackgroundWorkNativePlugin {
  ensureNotificationPermission():Promise<{granted:boolean}>;
  update(options:BackgroundWorkPayload):Promise<void>;
  finish(options:BackgroundWorkFinishPayload):Promise<void>;
  stop():Promise<void>;
  addListener(
    eventName:'stopRequested',
    listenerFunc:(event:{taskKind?:string})=>void,
  ):Promise<PluginListenerHandle>;
}

const nativeBackgroundWork=registerPlugin<BackgroundWorkNativePlugin>('BackgroundWork');
const WEB_PROGRESS_TAG='thu-phong-bg-progress';
const WEB_RESULT_TAG='thu-phong-bg-done';

let permissionChecked=false;
let activeWebNotice:Notification|undefined;

export type WebNotificationState='granted'|'default'|'denied'|'unsupported';

export function webNotificationPermission():WebNotificationState{
  if(isAndroidApp||typeof window==='undefined'||typeof Notification==='undefined')return 'unsupported';
  return Notification.permission;
}

export async function requestWebNotificationPermission():Promise<boolean>{
  if(webNotificationPermission()==='unsupported')return false;
  if(Notification.permission==='granted')return true;
  if(Notification.permission==='denied')return false;
  try{
    const result=await Notification.requestPermission();
    return result==='granted';
  }catch{
    return false;
  }
}

async function showWebNotification(tag:string,title:string,body:string,silent:boolean):Promise<void>{
  if(webNotificationPermission()!=='granted')return;
  try{
    if(typeof navigator!=='undefined'&&navigator.serviceWorker){
      const reg=await navigator.serviceWorker.getRegistration();
      if(reg?.showNotification){
        await reg.showNotification(title,{
          body,
          tag,
          icon:'/icon-192.png',
          badge:'/icon-192.png',
          silent,
        });
        return;
      }
    }
    const n=new Notification(title,{body,tag,icon:'/icon-192.png',silent});
    n.onclick=()=>{try{window.focus();}catch{}n.close();};
    if(tag===WEB_PROGRESS_TAG)activeWebNotice=n;
  }catch{/* Optional browser notification. */}
}

export async function closeWebProgressNotification():Promise<void>{
  if(activeWebNotice){
    try{activeWebNotice.close();}catch{}
    activeWebNotice=undefined;
  }
  if(isAndroidApp||typeof navigator==='undefined'||!navigator.serviceWorker)return;
  try{
    const reg=await navigator.serviceWorker.getRegistration();
    if(!reg?.getNotifications)return;
    const list=await reg.getNotifications({tag:WEB_PROGRESS_TAG});
    for(const item of list)item.close();
  }catch{/* Best-effort cleanup. */}
}

const isPageHidden=()=>typeof document!=='undefined'&&document.visibilityState==='hidden';

export const androidBackgroundWork:BackgroundWorkBridge={
  async ensureNotificationPermission(){
    if(isAndroidApp){
      if(permissionChecked)return {granted:true};
      permissionChecked=true;
      try{
        return await nativeBackgroundWork.ensureNotificationPermission();
      }catch{
        return {granted:false};
      }
    }
    return {granted:webNotificationPermission()==='granted'};
  },
  async update(payload){
    if(isAndroidApp){
      try{
        await nativeBackgroundWork.update(payload);
      }catch{/* Best-effort native bridge. */}
      return;
    }
    // On Web/PWA, post/update OS notification only when tab is hidden so foreground reading stays quiet.
    if(isPageHidden()){
      await showWebNotification(WEB_PROGRESS_TAG,payload.title,payload.body,true);
    }
  },
  async finish(payload){
    if(isAndroidApp){
      try{
        await nativeBackgroundWork.finish(payload);
      }catch{/* Best-effort native bridge. */}
      return;
    }
    await closeWebProgressNotification();
    if(payload.notifyIfBackground&&isPageHidden()&&payload.title){
      await showWebNotification(WEB_RESULT_TAG,payload.title,payload.body||'',false);
    }
  },
  async stop(){
    if(isAndroidApp){
      try{
        await nativeBackgroundWork.stop();
      }catch{/* Best-effort native bridge. */}
      return;
    }
    await closeWebProgressNotification();
  },
  onStopRequested(listener){
    if(!isAndroidApp)return()=>{};
    let handle:PluginListenerHandle|undefined;
    let disposed=false;
    void nativeBackgroundWork.addListener('stopRequested',event=>{
      if(!disposed)listener(event?.taskKind||'all');
    }).then(h=>{
      if(disposed)void h.remove().catch(()=>{});
      else handle=h;
    }).catch(()=>{});
    return()=>{
      disposed=true;
      void handle?.remove().catch(()=>{});
    };
  },
};
