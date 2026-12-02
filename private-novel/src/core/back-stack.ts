import {useEffect,useRef} from 'react';

export const BACK_PRIORITY={
  CHROME:5,
  SELECTION:10,
  SETTINGS_SUBPAGE:15,
  PANEL:20,
  WORD_POPUP:30,
  MODAL:40,
} as const;

export type BackPriority=typeof BACK_PRIORITY[keyof typeof BACK_PRIORITY];

type BackHandler=()=>boolean|void;

interface BackEntry {
  id:number;
  priority:number;
  seq:number;
  handler:BackHandler;
}

const entries:BackEntry[]=[];
let nextId=0;
let boundDocument:Document|null=null;

function isEditableElement(target:EventTarget|null):boolean{
  const el=target as HTMLElement|null;
  if(!el||typeof el.tagName!=='string')return false;
  const tag=el.tagName.toUpperCase();
  if(tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT')return true;
  return Boolean(el.isContentEditable);
}

function handleDocumentKeyDown(event:KeyboardEvent){
  if(event.key!=='Escape'||event.defaultPrevented||event.isComposing)return;
  if(typeof document==='undefined')return;
  const surface=document.documentElement?.dataset?.surface;
  if(surface&&surface!=='web')return;
  const activeTarget=document.activeElement??event.target;
  const inEditable=isEditableElement(activeTarget);
  const handled=dispatchBack(inEditable?{minPriority:BACK_PRIORITY.CHROME+1}:undefined);
  if(handled)event.preventDefault();
}

export function installEscapeBackHandler(){
  if(typeof document==='undefined'||typeof document.addEventListener!=='function')return;
  if(boundDocument===document)return;
  if(boundDocument&&typeof boundDocument.removeEventListener==='function'){
    boundDocument.removeEventListener('keydown',handleDocumentKeyDown);
  }
  boundDocument=document;
  boundDocument.addEventListener('keydown',handleDocumentKeyDown);
}

installEscapeBackHandler();

/** Register a back handler; higher priority runs first, ties resolve LIFO. */
export function registerBackHandler(priority:number,handler:BackHandler):()=>void{
  installEscapeBackHandler();
  const id=++nextId;
  const entry:BackEntry={id,priority,seq:id,handler};
  entries.push(entry);
  let active=true;
  return()=>{
    if(!active)return;
    active=false;
    const index=entries.indexOf(entry);
    if(index>=0)entries.splice(index,1);
  };
}

/** Dispatch Android hardware/gesture back or Desktop Escape to the topmost active overlay handler. */
export function dispatchBack(options?:{minPriority?:number}):boolean{
  const minPriority=options?.minPriority??-Infinity;
  const ordered=[...entries].sort((a,b)=>(b.priority-a.priority)||(b.seq-a.seq));
  for(const entry of ordered){
    if(!entries.includes(entry))continue;
    if(entry.priority<minPriority)continue;
    if(entry.handler()!==false)return true;
  }
  return false;
}

export function useBackHandler(active:boolean,priority:number,handler:BackHandler){
  const handlerRef=useRef(handler);
  handlerRef.current=handler;
  useEffect(()=>{
    if(!active)return;
    return registerBackHandler(priority,()=>handlerRef.current());
  },[active,priority]);
}

export function clearBackStackForTest(){
  entries.length=0;
  nextId=0;
}
