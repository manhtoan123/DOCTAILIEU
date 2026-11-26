import {useEffect,useState} from 'react';
import type {AiChapterView} from '../../ai/types/ai-chapter-view';
import type {SpeechState} from '../../tts/services/tts';
interface Props {
 resetKey?:string;focusMode:boolean;canPrevious:boolean;canNext:boolean;canListen:boolean;
 pendingAiListen:string;speech:SpeechState;cursorResumable:boolean;nextAi:AiChapterView;aiOpen:boolean;settingsOpen:boolean;
 toggleCount?:number;
 onPrevious:()=>void;onNext:()=>void;onStopReading:()=>void;onToggleAi:()=>void;onListen:()=>void;onToggleSettings:()=>void;onOpenToc?:()=>void;
}
/** Display-only controls: session and player ownership stay in Reader. */
export function ReaderFloatingTools({resetKey,focusMode,canPrevious,canNext,canListen,pendingAiListen,speech,cursorResumable,nextAi,aiOpen,settingsOpen,toggleCount=0,onPrevious,onNext,onStopReading,onToggleAi,onListen,onToggleSettings,onOpenToc}:Props){
 const [hidden,setHidden]=useState(false);
 const locked=aiOpen||settingsOpen;
 useEffect(()=>{setHidden(false);},[resetKey,locked]);
 useEffect(()=>{if(toggleCount>0&&!locked)setHidden(old=>!old);},[toggleCount,locked]);
 useEffect(()=>{
  if(locked)return;
  let lastY=Math.max(0,window.scrollY),delta=0;
  const ignoreUntil=performance.now()+250;
  const onScroll=()=>{
   const y=Math.max(0,window.scrollY);
   const diff=y-lastY;
   lastY=y;
   if(performance.now()<ignoreUntil)return;
   if(y<=40){delta=0;setHidden(false);return;}
   if((diff>0&&delta<0)||(diff<0&&delta>0))delta=0;
   delta+=diff;
   if(delta>24){setHidden(true);delta=0;}
   else if(delta<-12){setHidden(false);delta=0;}
  };
  window.addEventListener('scroll',onScroll,{passive:true});
  return()=>window.removeEventListener('scroll',onScroll);
 },[resetKey,locked]);
 useEffect(()=>{
  if(!hidden||locked)return;
  const onPointerMove=(event:PointerEvent)=>{
   if(event.pointerType!=='mouse')return;
   if(window.innerWidth-event.clientX<=140&&window.innerHeight-event.clientY<=240)setHidden(false);
  };
  window.addEventListener('pointermove',onPointerMove,{passive:true});
  return()=>window.removeEventListener('pointermove',onPointerMove);
 },[hidden,locked]);
 return <div data-ptr-block="true" className={hidden&&!locked?'floating-tools floating-tools-hidden':'floating-tools'}>{focusMode&&<>
  <button aria-label="Chương trước nhanh" disabled={!canPrevious} onClick={onPrevious}>‹</button>
  <button aria-label="Chương sau nhanh" disabled={!canNext} onClick={onNext}>›</button>
  </>}
  {onOpenToc&&<button type="button" className="toc-quick-trigger" aria-label="Mở mục lục nhanh" title="Mục lục" onClick={onOpenToc}>☰</button>}
  {(pendingAiListen||speech==='playing'||speech==='paused'||speech==='loading')&&<button aria-label="Dừng đọc nhanh" onClick={onStopReading}>■</button>}<button className="ai-trigger"
   data-prewarm={nextAi.content==='complete'?'ready':nextAi.phase==='running'?'loading':nextAi.phase==='needs_config'?'waiting':nextAi.phase}
   aria-describedby="reader-prewarm-status" aria-label="Tùy chỉnh prompt và model"
   aria-expanded={aiOpen}
   title={`Tùy chỉnh prompt và model · ${nextAi.label}`} onClick={onToggleAi}>⚙ AI{(nextAi.content==='complete'||nextAi.phase!=='idle')&&<span className="prewarm-badge" aria-hidden="true">{nextAi.content==='complete'?'✓':nextAi.phase==='stopped'?'■':'…'}</span>}</button>
  <span id="reader-prewarm-status" className="prewarm-description" role="status">{nextAi.label}</span>
  <button className="listen-trigger" aria-label="Nghe truyện nhanh" aria-pressed={!!pendingAiListen||speech==='playing'||speech==='paused'||speech==='loading'}
   data-state={pendingAiListen?'waiting':speech}
   title={pendingAiListen?'Dừng chờ bản AI':speech==='loading'?'Tạm dừng tải':speech==='playing'?'Tạm dừng nghe':speech==='paused'||cursorResumable?'Tiếp tục nghe':'Nghe sách'}
   data-resume={cursorResumable?'true':undefined} disabled={!canListen} onClick={onListen}>
  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">{pendingAiListen||speech==='loading'?<>
  <circle cx="12" cy="12" r="9"/>
  <path d="M12 6v6l4 2"/>
  </>:speech==='playing'?<>
  <path d="M8 5v14M16 5v14"/>
  </>:speech==='paused'||cursorResumable?<path d="m8 5 11 7-11 7Z"/>:<>
  <path d="M4 14v-3a8 8 0 0 1 16 0v3"/>
  <rect x="3" y="12" width="5" height="9" rx="2"/>
  <rect x="16" y="12" width="5" height="9" rx="2"/>
  </>}</svg>
  </button>
  <button className="settings-trigger" aria-label="Cài đặt đọc truyện"
   aria-expanded={settingsOpen} aria-controls="reader-settings" onClick={onToggleSettings}>⚙</button>
  </div>;
}
