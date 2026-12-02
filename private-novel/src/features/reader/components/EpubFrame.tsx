import {useEffect,useMemo,useRef,useState} from 'react';
import {attachEpubOriginal,buildEpubFrame,consumePrebuiltEpubFrame,epubContentFingerprint,epubFrameContent,loadEpubArchive} from '../../import-export/services/epub-render';
import type {EpubAppearance,EpubWordRange} from '../../import-export/services/epub-render';
import type {NameImage} from '../../names-convert/services/name-images';
import type {EpubLayout} from '../../import-export/services/epub-layout-schema';
interface Props {bookId:string;sourceKey?:string;layout:EpubLayout;nodes:string[];sentence?:{start:number;end:number};highlightColor?:string;selectedRange?:{start:number;end:number};words?:EpubWordRange[];nameImages?:NameImage[];appearance?:EpubAppearance;onReady?:(renderKey:string)=>void;onBridgeUnavailable?:()=>void;onNavigate?:(key:' '|'PageUp'|'PageDown'|'Home'|'End',shift:boolean)=>void;onWordSelect?:(start:number,end:number,anchor:{left:number;top:number;right:number;bottom:number})=>void}
const EMPTY_WORDS:EpubWordRange[]=[],EMPTY_NAME_IMAGES:NameImage[]=[];
export default function EpubFrame({bookId,sourceKey='',layout,nodes,sentence,highlightColor,selectedRange,words=EMPTY_WORDS,nameImages=EMPTY_NAME_IMAGES,appearance,onWordSelect,onNavigate,onReady,onBridgeUnavailable}:Props){
 const frame=useRef<HTMLIFrameElement>(null),[{html,frameKey},setFrameDocument]=useState({html:'',frameKey:''}),[height,setHeight]=useState(500),[error,setError]=useState(''),[retry,setRetry]=useState(0);
 const token=useRef(''),ready=useRef(false),sequence=useRef(0),pending=useRef<{id:number;key:string}|undefined>(undefined);
 const baked=useRef<{signature:string;key:string}>({signature:'',key:''}),lastSentSignature=useRef('');
 const [measuredFrame,setMeasuredFrame]=useState('');
 const unavailable=useRef(onBridgeUnavailable);
 unavailable.current=onBridgeUnavailable;
 const layoutSignature=useMemo(()=>JSON.stringify(layout),[layout]),contentSignature=useMemo(()=>epubContentFingerprint(nodes,words,nameImages),[nodes,words,nameImages]),appearanceSignature=useMemo(()=>JSON.stringify(appearance),[appearance]);
 const contentSignatureRef=useRef(contentSignature);
 contentSignatureRef.current=contentSignature;
 const interaction=useRef({appearance,onWordSelect,onNavigate,onReady,sentence,highlightColor,selectedRange,words,layout,nodes,nameImages,bookId,sourceKey});
 interaction.current={appearance,onWordSelect,onNavigate,onReady,sentence,highlightColor,selectedRange,words,layout,nodes,nameImages,bookId,sourceKey};
 const pushContent=useRef(()=>{});
 pushContent.current=()=>{
  if(!ready.current||!frame.current?.contentWindow)return;
  const current=interaction.current,signature=contentSignatureRef.current;
  try{const rows=epubFrameContent(current.layout,current.nodes,current.words,current.nameImages),id=++sequence.current;lastSentSignature.current=signature;pending.current={id,key:JSON.stringify([current.bookId,current.sourceKey,current.layout,current.nodes])};frame.current.contentWindow.postMessage({epub:token.current,content:{version:1,id,rows},appearance:current.appearance,range:current.sentence??null,highlightColor:current.highlightColor,selectedRange:current.selectedRange},'*');}
  catch(e){setError(e instanceof Error?e.message:'Không cập nhật được EPUB.');}
 };
 useEffect(()=>{
  setFrameDocument({html:'',frameKey:''});setError('');ready.current=false;pending.current=undefined;lastSentSignature.current='';
  const initial=interaction.current;
  const prebuildKey=`${bookId}\0${sourceKey}\0${initial.layout.path}\0${initial.layout.body.length}\0${contentSignatureRef.current}`;
  const prebuilt=retry===0?consumePrebuiltEpubFrame(prebuildKey):undefined;
  const controller=new AbortController(),nonce=prebuilt?.nonce??btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));token.current=nonce;
  let dispose=prebuilt?.dispose??(()=>{}),resources:{id:string;mime:string;bytes:ArrayBuffer}[]=prebuilt?.resources??[],sent=false;
  const message=(event:MessageEvent)=>{
   if(event.source!==frame.current?.contentWindow||event.data?.epub!==nonce)return;
   const current=interaction.current;
   if(event.data.ready&&!sent){
    sent=true;ready.current=true;
    frame.current!.contentWindow!.postMessage({epub:nonce,resources,documentImageHeight:documentImageHeight(),appearance:current.appearance,range:current.sentence??null,highlightColor:current.highlightColor,selectedRange:current.selectedRange},'*',resources.map(asset=>asset.bytes));
    resources=[];
    if(contentSignatureRef.current===baked.current.signature){
     lastSentSignature.current=baked.current.signature;
     current.onReady?.(baked.current.key);
    }else{
     pushContent.current();
    }
   }
   if(event.data.contentReady===pending.current?.id&&pending.current)current.onReady?.(pending.current.key);
   if(event.data.contentError===pending.current?.id&&pending.current)setError('Không cập nhật được nội dung tại chỗ. Hãy thử mở lại EPUB.');
   if([' ','PageUp','PageDown','Home','End'].includes(event.data.navigation?.key)&&typeof event.data.navigation.shift==='boolean')current.onNavigate?.(event.data.navigation.key,event.data.navigation.shift);
   if(event.data.word){const word=event.data.word;if((()=>{const ranges=current.words.filter(range=>range.sourceStart>=word.start&&range.sourceEnd<=word.end);return ranges.length>0&&ranges[0].sourceStart===word.start&&ranges[ranges.length-1].sourceEnd===word.end&&ranges.every((range,index)=>!index||range.sourceStart===ranges[index-1].sourceEnd);})()&&[word.left,word.top,word.right,word.bottom].every(value=>Number.isFinite(value)&&Math.abs(value)<=2000000)){const rect=frame.current!.getBoundingClientRect();current.onWordSelect?.(word.start,word.end,{left:rect.left+word.left,top:rect.top+word.top,right:rect.left+word.right,bottom:rect.top+word.bottom});}}
   if(event.data.paintReady===true&&Number.isFinite(event.data.height)&&event.data.height>0&&event.data.height<=2000000){
    setHeight(Math.ceil(event.data.height));setMeasuredFrame(nonce);
   }
  };
  const documentImageHeight=()=>Math.max(1,Math.floor((window.visualViewport?.height??window.innerHeight)-80));
  const resizeImages=()=>{if(ready.current)frame.current?.contentWindow?.postMessage({epub:nonce,documentImageHeight:documentImageHeight()},'*');};
  const viewport=window.visualViewport;
  (viewport??window).addEventListener('resize',resizeImages);
  window.addEventListener('message',message);
  baked.current={signature:contentSignatureRef.current,key:JSON.stringify([initial.bookId,initial.sourceKey,initial.layout,initial.nodes])};
  if(prebuilt){
   setFrameDocument({html:prebuilt.html,frameKey:nonce});
  }else{
   void loadEpubArchive(bookId,controller.signal).then(pkg=>buildEpubFrame(pkg,initial.layout,initial.nodes,nonce,controller.signal,initial.words,initial.nameImages)).then(result=>{if(controller.signal.aborted){result.dispose();return;}dispose=result.dispose;resources=result.resources;setFrameDocument({html:result.html,frameKey:nonce});}).catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Không mở được EPUB.');});
  }
  return()=>{controller.abort();ready.current=false;dispose();(viewport??window).removeEventListener('resize',resizeImages);window.removeEventListener('message',message);};
 },[bookId,sourceKey,layoutSignature,retry]);
 useEffect(()=>{
  if(!frameKey||measuredFrame===frameKey||error)return;
  const timeout=setTimeout(()=>unavailable.current?.(),10_000);
  return()=>clearTimeout(timeout);
 },[frameKey,measuredFrame,error]);
 useEffect(()=>{if(!ready.current||contentSignature===lastSentSignature.current)return;pushContent.current();},[contentSignature]);
 useEffect(()=>{if(!ready.current)return;frame.current?.contentWindow?.postMessage({epub:token.current,range:sentence??null,highlightColor,appearance,selectedRange},'*');},[sentence,html,highlightColor,selectedRange,appearanceSignature]);
 return error?<div><p role="alert">{error}</p><button onClick={()=>setRetry(n=>n+1)}>Thử mở lại EPUB</button><button onClick={()=>unavailable.current?.()}>Đọc dạng văn bản</button><label>Chọn lại tệp EPUB gốc nếu thiếu ảnh<input type="file" accept=".epub" onChange={e=>{const file=e.target.files?.[0];if(file)void attachEpubOriginal(bookId,file).then(()=>setRetry(n=>n+1)).catch(error=>setError(error instanceof Error?error.message:'Không lưu được EPUB.'));}}/></label></div>:html?<><iframe key={frameKey} ref={frame} title="Nội dung EPUB giữ bố cục" sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={html} onLoad={()=>frame.current?.contentWindow?.postMessage({epub:token.current,range:sentence??null,highlightColor,appearance,selectedRange},'*')} className="epub-frame" style={{height:measuredFrame===frameKey?height:1,opacity:measuredFrame===frameKey?undefined:0}}/>{measuredFrame!==frameKey&&<p role="status">Đang mở bố cục EPUB…</p>}</>:<p role="status">Đang mở bố cục EPUB…</p>;
}
