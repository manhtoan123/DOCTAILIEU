import {useEffect,useRef,useState} from 'react';
import {isAndroidApp} from '../../../core/runtime-origin';
import {backgroundAiChannel} from '../../ai/services/background-ai-channel';
import '../styles/pull-to-refresh.css';

const THRESHOLD_PX = 68;
const MAX_PULL_PX = 108;

function isBlockedTarget(target:EventTarget|null):boolean{
  if(!(target instanceof Element))return false;
  if(target.closest('input,textarea,select,[contenteditable="true"],[data-ptr-block],.overlay,.dialog,.reader-panel,.adaptive-sheet,.adaptive-scrim,.adaptive-dock,.book-action-sheet,.book-action-overlay,.stv-word-popup,.word-bottom-sheet,.bg-activity-card,.reader-text-actions,.sidebar nav,.floating-tools'))return true;
  let el:Element|null=target;
  while(el&&el!==document.documentElement&&el!==document.body){
    if(el.scrollTop>0&&el.scrollHeight>el.clientHeight)return true;
    el=el.parentElement;
  }
  return false;
}

export function AndroidPullToRefresh({
  enabled=isAndroidApp,
  onRefresh=()=>window.location.reload(),
  notify,
}:{
  enabled?:boolean;
  onRefresh?:()=>void;
  notify:(message:string)=>void;
}){
  const [pull,setPull]=useState(0);
  const [refreshing,setRefreshing]=useState(false);
  const startRef=useRef<{x:number;y:number}|null>(null);
  const pullRef=useRef(0);
  const refreshingRef=useRef(false);

  useEffect(()=>{
    if(!enabled)return;

    const onStart=(e:TouchEvent)=>{
      if(refreshingRef.current||e.touches.length!==1)return;
      const scrollTop=window.scrollY||document.documentElement.scrollTop||0;
      if(scrollTop>2||isBlockedTarget(e.target)){
        startRef.current=null;
        return;
      }
      startRef.current={x:e.touches[0].clientX,y:e.touches[0].clientY};
      pullRef.current=0;
    };

    const onMove=(e:TouchEvent)=>{
      const start=startRef.current;
      if(!start||refreshingRef.current||e.touches.length!==1)return;
      const scrollTop=window.scrollY||document.documentElement.scrollTop||0;
      if(scrollTop>2){
        startRef.current=null;
        if(pullRef.current>0){pullRef.current=0;setPull(0);}
        return;
      }
      const dy=e.touches[0].clientY-start.y;
      const dx=Math.abs(e.touches[0].clientX-start.x);
      if(dy<=8||dx>dy*0.8){
        if(pullRef.current>0){pullRef.current=0;setPull(0);}
        if(dy<0)startRef.current=null;
        return;
      }
      const next=Math.min(MAX_PULL_PX,Math.round(dy*0.45));
      if(next!==pullRef.current){
        pullRef.current=next;
        setPull(next);
      }
    };

    const onEnd=()=>{
      const distance=pullRef.current;
      startRef.current=null;
      pullRef.current=0;
      if(distance>=THRESHOLD_PX&&!refreshingRef.current){
        if(backgroundAiChannel.getSnapshot().running){
          setPull(0);
          notify('Đang dịch AI hoặc tải offline; hãy dừng tác vụ trước khi tải lại trang.');
          return;
        }
        refreshingRef.current=true;
        setRefreshing(true);
        setPull(THRESHOLD_PX);
        setTimeout(()=>{onRefresh();},120);
        return;
      }
      setPull(0);
    };

    window.addEventListener('touchstart',onStart,{passive:true});
    window.addEventListener('touchmove',onMove,{passive:true});
    window.addEventListener('touchend',onEnd,{passive:true});
    window.addEventListener('touchcancel',onEnd,{passive:true});
    return()=>{
      window.removeEventListener('touchstart',onStart);
      window.removeEventListener('touchmove',onMove);
      window.removeEventListener('touchend',onEnd);
      window.removeEventListener('touchcancel',onEnd);
    };
  },[enabled,onRefresh,notify]);

  if(!enabled||(pull<=12&&!refreshing))return null;
  const ready=pull>=THRESHOLD_PX;
  const translateY=Math.max(8,Math.min(72,pull-12));

  return <div
    className="ptr-indicator"
    role="status"
    aria-live="polite"
    data-ready={ready?'true':undefined}
    data-refreshing={refreshing?'true':undefined}
    style={{transform:`translate(-50%, ${translateY}px)`,opacity:Math.min(1,pull/36)}}
  >
    <span className="ptr-icon" aria-hidden="true">{refreshing?'↻':'↓'}</span>
    <span>{refreshing?'Đang tải lại…':ready?'Thả tay để tải lại':'Kéo xuống để tải lại'}</span>
  </div>;
}
