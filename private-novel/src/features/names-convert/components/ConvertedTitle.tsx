import {readEffectiveBookNames} from '../services/scoped-names';
import {useContext,useEffect,useState} from 'react';
import {EffectiveNamesContext} from './EffectiveNamesContext';
import {useLiveQuery} from 'dexie-react-hooks';
import {db} from '../../../core/db';
import {convert,convertTitleLocal} from '../services/language-client';
import {useConvertBackend} from '../services/convert-server-client';
import {CONVERT_NAMES_KEY} from '../services/convert-names';
import {readCachedConvertedTitle,runDeduplicatedTitleConvert,writeCachedConvertedTitle} from '../services/converted-title-cache';
import type {NameEntry} from '../../../core/domain';

// A fresh fallback array would restart the live query on every render.
const emptyNames:NameEntry[]=[];
const HAN_PATTERN=/[\p{Script=Han}]/u;

/** Presentation only: never write translated titles over the original metadata. */
export interface TitlePresentation {bookId:string;text:string;signature:string;value:string}
interface Props {text:string;bookId:string;displayTitle?:string;onReady?:(result:TitlePresentation)=>void;render?:boolean;showOriginal?:boolean;skipConvert?:boolean}
export function ConvertedTitle(props:Props){
  const backend=useConvertBackend();
  if(props.skipConvert)return props.render===false?null:
    <TitleText text={props.text} value={props.displayTitle||props.text} showOriginal={props.showOriginal}/>;
  if(backend==='unset'){
    const cached=HAN_PATTERN.test(props.text)?readCachedConvertedTitle(props.bookId,props.text)?.value:undefined;
    return props.render===false?null:
      <TitleText text={props.text} value={props.displayTitle||cached||props.text} showOriginal={props.showOriginal}/>;
  }
  return <ConvertibleTitle {...props} backend={backend}/>;
}
function TitleText({text,value,showOriginal}:{text:string;value:string;showOriginal?:boolean}){
  return showOriginal?<span className="bilingual-title" title={text}><span className="title-primary">{value}</span>{value.trim()!==text.trim()&&<small className="title-original">{text}</small>}</span>:<span title={text}>{value}</span>;
}
function ConvertibleTitle({text,bookId,displayTitle,onReady,render=true,showOriginal=false,backend}:Props&{backend:'local'|'server'}){
  const sharedNames=useContext(EffectiveNamesContext);
  const localNames=useLiveQuery(()=>sharedNames===undefined?readEffectiveBookNames(bookId):undefined,[bookId,sharedNames===undefined]);
  const names=sharedNames===undefined?localNames:sharedNames===null?undefined:sharedNames.get(bookId)??emptyNames;
  const hasCustomName=Boolean(names?.some(n=>n.key&&text.includes(n.key)));
  const hasHan=HAN_PATTERN.test(text);
  const cached=hasHan?readCachedConvertedTitle(bookId,text):undefined;

  // If persisted displayTitle is already available and no custom Name overrides it, skip worker/server convert.
  useEffect(()=>{
    if(displayTitle&&!hasCustomName){
      onReady?.({bookId,text,signature:'persisted',value:displayTitle});
      return;
    }
    if(cached?.value){
      onReady?.({bookId,text,signature:cached.signature,value:cached.value});
    }
  },[displayTitle,hasCustomName,bookId,text,onReady,cached?.value,cached?.signature]);

  const context=useLiveQuery(async()=>{
    if(!hasHan)return undefined;
    if(names===undefined)return undefined;
    if(displayTitle&&!hasCustomName)return undefined;
    const baseNames=names||await readEffectiveBookNames(bookId);
    const global=(await db.settings.get(CONVERT_NAMES_KEY))?.value;
    const dictionaries=backend==='local'?(await db.dictionaries.toArray()).map(row=>[row.kind,row.sha256,row.updatedAt]):['server'];
    return {names:baseNames,global,dictionaries};
  },[bookId,displayTitle,hasCustomName,names,backend,hasHan]);

  const signature=context?JSON.stringify(context):'';
  const [result,setResult]=useState<{bookId:string;text:string;signature:string;value:string}|undefined>(()=>
    cached?{bookId,text,signature:cached.signature,value:cached.value}:undefined
  );

  useEffect(()=>{
    if(!hasHan||(displayTitle&&!hasCustomName))return;
    if(!context)return;
    if(backend==='local'&&!context.dictionaries.length)return;
    const stored=readCachedConvertedTitle(bookId,text);
    if(stored&&stored.signature===signature){
      const hit={bookId,text,signature,value:stored.value};
      setResult(old=>old?.bookId===hit.bookId&&old.text===hit.text&&old.signature===hit.signature&&old.value===hit.value?old:hit);
      onReady?.(hit);
      return;
    }
    let alive=true;
    const dedupeKey=`${backend}\0${bookId}\0${text}\0${signature}`;
    void runDeduplicatedTitleConvert(dedupeKey,async()=>{
      const tokens=backend==='local'
        ?await convertTitleLocal(text,context.names,{capitalize:true,standardizePunctuation:true})
        :await convert(text,context.names,{capitalize:true,standardizePunctuation:true});
      return tokens.map(token=>token.targetText).join('').trim()||text;
    },backend==='server').then(value=>{
      writeCachedConvertedTitle(bookId,text,value,signature);
      if(alive){const next={bookId,text,signature,value};setResult(next);onReady?.(next);}
    }).catch(()=>{
      if(alive)setResult(old=>old?.bookId===bookId&&old.text===text?old:{bookId,text,signature,value:stored?.value||text});
    });
    return()=>{alive=false;};
  },[text,bookId,signature,onReady,context,displayTitle,hasCustomName,backend,hasHan]);

  if(!render)return null;
  const activeValue=(hasCustomName&&result?.bookId===bookId&&result.text===text?result.value:undefined)
    ||displayTitle
    ||(result?.bookId===bookId&&result.text===text?result.value:undefined)
    ||cached?.value
    ||text;
  return <TitleText text={text} value={activeValue} showOriginal={showOriginal}/>;
}
