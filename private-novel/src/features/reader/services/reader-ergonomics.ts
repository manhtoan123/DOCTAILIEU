export const KEEP_AWAKE_KEY='android-reader-keep-awake';
export const AUTO_SCROLL_SPEED_KEY='reader-autoscroll-speed';
export const AUTO_SCROLL_DEFAULT_SPEED=32;
export const AUTO_SCROLL_MIN_SPEED=10;
export const AUTO_SCROLL_MAX_SPEED=120;

export interface WakeLockSentinelLike {
  released?:boolean;
  release:()=>Promise<void>;
  addEventListener?:(type:'release',listener:()=>void,options?:{once?:boolean})=>void;
  removeEventListener?:(type:'release',listener:()=>void)=>void;
}

export interface WakeLockNavigatorLike {
  wakeLock?:{request:(type:'screen')=>Promise<WakeLockSentinelLike>};
}

export function supportsWebWakeLock(nav:WakeLockNavigatorLike|undefined=typeof navigator!=='undefined'?(navigator as unknown as WakeLockNavigatorLike):undefined):boolean{
  return typeof nav?.wakeLock?.request==='function';
}

export function readKeepAwakePreference():boolean{
  try{return localStorage.getItem(KEEP_AWAKE_KEY)==='1';}
  catch{return false;}
}

export function writeKeepAwakePreference(enabled:boolean):void{
  try{localStorage.setItem(KEEP_AWAKE_KEY,enabled?'1':'0');}
  catch{/* Ignore storage denial. */}
}

export function readAutoScrollSpeed():number{
  try{
    const raw=Number(localStorage.getItem(AUTO_SCROLL_SPEED_KEY));
    if(Number.isFinite(raw)&&raw>=AUTO_SCROLL_MIN_SPEED&&raw<=AUTO_SCROLL_MAX_SPEED)return Math.round(raw);
  }catch{/* Ignore storage denial. */}
  return AUTO_SCROLL_DEFAULT_SPEED;
}

export function writeAutoScrollSpeed(speed:number):void{
  const clamped=Math.max(AUTO_SCROLL_MIN_SPEED,Math.min(AUTO_SCROLL_MAX_SPEED,Math.round(speed)));
  try{localStorage.setItem(AUTO_SCROLL_SPEED_KEY,String(clamped));}
  catch{/* Ignore storage denial. */}
}

export function prefersReducedMotion():boolean{
  try{return typeof window!=='undefined'&&typeof window.matchMedia==='function'&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;}
  catch{return false;}
}

/**
 * Manages browser Screen Wake Lock cleanly:
 * - Requests only when enabled AND document is visible
 * - Handles rejections and OS-initiated release without throwing
 * - Re-acquires when tab becomes visible again
 * - Always releases on disable or dispose
 */
export function attachWebWakeLock(
  enabled:boolean,
  options?:{
    nav?:WakeLockNavigatorLike;
    doc?:Pick<Document,'visibilityState'|'addEventListener'|'removeEventListener'>;
    onStateChange?:(active:boolean)=>void;
  },
):()=>void{
  const nav=options?.nav??(typeof navigator!=='undefined'?(navigator as unknown as WakeLockNavigatorLike):undefined);
  const doc=options?.doc??(typeof document!=='undefined'?document:undefined);
  if(!enabled||!supportsWebWakeLock(nav)||!doc){
    options?.onStateChange?.(false);
    return()=>{};
  }
  let disposed=false;
  let sentinel:WakeLockSentinelLike|undefined;
  let requesting=false;

  const releaseCurrent=async()=>{
    const current=sentinel;
    sentinel=undefined;
    options?.onStateChange?.(false);
    if(current&&!current.released){
      try{await current.release();}catch{/* Ignore already-released sentinel. */}
    }
  };

  const acquire=async()=>{
    if(disposed||requesting||sentinel||doc.visibilityState!=='visible')return;
    requesting=true;
    try{
      const next=await nav!.wakeLock!.request('screen');
      if(disposed||doc.visibilityState!=='visible'){
        try{await next.release();}catch{}
        return;
      }
      sentinel=next;
      options?.onStateChange?.(true);
      const onReleased=()=>{
        if(sentinel===next){
          sentinel=undefined;
          options?.onStateChange?.(false);
        }
      };
      next.addEventListener?.('release',onReleased,{once:true});
    }catch{
      options?.onStateChange?.(false);
    }finally{
      requesting=false;
    }
  };

  const onVisibility=()=>{
    if(doc.visibilityState==='visible')void acquire();
    else void releaseCurrent();
  };

  doc.addEventListener('visibilitychange',onVisibility);
  void acquire();

  return()=>{
    disposed=true;
    doc.removeEventListener('visibilitychange',onVisibility);
    void releaseCurrent();
  };
}

export interface AutoScrollGuardState {
  pausedByOverlay:boolean;
  pausedByTts:boolean;
  manualScrollUntil:number;
  hasTextSelection:boolean;
  documentHidden:boolean;
  reducedMotion:boolean;
}

export function shouldYieldAutoScroll(state:AutoScrollGuardState,now=Date.now()):boolean{
  return state.reducedMotion
    ||state.documentHidden
    ||state.pausedByTts
    ||state.pausedByOverlay
    ||state.hasTextSelection
    ||now<state.manualScrollUntil;
}

export function tocPageForChapter(chapters:readonly {id:string}[],chapterId:string,reversed:boolean,pageSize=60):number{
  if(!chapters.length)return 0;
  const idx=chapters.findIndex(c=>c.id===chapterId);
  if(idx<0)return 0;
  const orderedIdx=reversed?chapters.length-1-idx:idx;
  return Math.max(0,Math.floor(orderedIdx/pageSize));
}
