import {LibrarySearchSelect} from '../../library/components/LibrarySearchSelect';
import {memo,useCallback,useEffect,useMemo,useRef,useState,type ClipboardEvent,type CSSProperties,type MouseEvent} from 'react';
import {useLiveQuery} from 'dexie-react-hooks';
import {BACK_PRIORITY,useBackHandler} from '../../../core/back-stack';
import {defaults,paragraphRanges,type NameEntry,type ReaderSettings} from '../../../core/domain';
import {db} from '../../../core/db';
import {apiUrl} from '../../../core/runtime-origin';
import {errorText} from '../../../shared/components/common';
import {NavigationLink} from '../../../shared/components/NavigationLink';
import {useSurface} from '../../../shared/surface/SurfaceContext';
import {download} from '../../import-export/services/backup';
import {
  DEFAULT_PIXIV_ALBUM,
  inferTemporaryBookTitle,
  saveTemporaryBookToAlbum,
  type SaveTemporaryBookResult,
} from '../../import-export/services/save-temporary-book';
import {applyReaderWordEdits,expandReaderSelection,type ReaderWordEdit} from '../../reader/services/reader-word-edit';
import {installDefaultDictionaries} from '../../sync-cloud/services/cloud-dictionaries';
import {syncSharedState} from '../../sync-cloud/services/shared-state-sync';
import {useConvertBackend} from '../services/convert-server-client';
import {convertTemporary,lookup,type LanguageLookup} from '../services/language-client';
import type {Token} from '../services/language';
import {ReaderParagraphs,ReaderProse,readerTokenBlocks,readerClickedWord} from '../../reader/components/ReaderProse';
import WordPopup from '../../reader/components/WordPopup';
import NameDiscoveryPanel from '../../reader/components/NameDiscoveryPanel';
import type {AiPartsControl} from '../../ai/services/ai-parts';
import {DEFAULT_AI_MODEL} from '../../ai/types/ai-models';
import {AI_COMMON_SETTINGS_KEY,automaticAiSettings} from '../../ai/types/ai-reader-settings';
import {readerRangeSource,readerTextRange} from '../../reader/services/reader-text-selection';
import {WORD_LOOKUP_SETTINGS_KEY,collectRelatedWordNames,extractWordLookupContext,googleTranslationUrl,normalizeWordLookupSettings,runWordLookup,wordLookupButtonTitle} from '../../reader/services/word-tools';
import NameEditDialog from './NameEditDialog';
import {canonicalNameKey,formatNameEntry,parseNameEntry} from '../services/name-format';
import {
  ensureStv17NamePack,
  findStv17NamePack,
  isStv17NamePack,
  mergeEntriesIntoNameDraft,
  parsePackEntries,
  readNamePacks,
  STV17_NAME_PACK_ID,
  STV17_NAME_PACK_TITLE,
  upsertNamePackEntries,
  type NamePack,
} from '../services/name-packs';
import {filterPrivateScopeNames,readCommonNameValueMap,readNameScope,saveScopedBookNames} from '../services/scoped-names';
import {saveCommonNames2} from '../services/common-names';
import {nameAlbumRoot} from '../services/album-name-schema';
import {
  announceDichTamReady,
  getStv17ExtensionInfo,
  requestStv17WebFetch,
  subscribeStv17ExtensionInfo,
  subscribeStv17Incoming,
  type Stv17ExtensionInfo,
} from '../services/stv17-bridge';
import {
  buildTemporaryPreviewChunks,
  normalizeIncomingTemporaryImages,
  parsePastedHtmlWithImages,
  resolveTemporaryImageSrc,
  stripImageMarkers,
  TEMPORARY_IMAGE_MAX_BYTES,
  TEMPORARY_IMAGE_MAX_COUNT,
  type TemporaryImage,
} from '../services/temporary-images';
import '../styles/temporary-translation.css';

const maxText=1_000_000;
const maxNames=256_000;
const EMPTY_IMAGE_MATCHES:never[]=[];
const numFmt=new Intl.NumberFormat('vi-VN');

function temporaryNames(draft:string){
  const names=new Map<string,string>();
  for(const [index,line] of draft.split(/\r?\n/).entries()){
    if(!line.trim()||line.trim().startsWith('#'))continue;
    const entry=parseNameEntry(line);
    if(!entry||entry[0].length>256||entry[1].length>2048)throw new Error(`Dòng Name ${index+1} không hợp lệ. Dùng dạng $chữ Trung=nghĩa Việt.`);
    names.set(...entry);
  }
  return [...names].map(([key,value])=>({key,value}));
}

function temporaryNameMap(draft:string){
  const names=new Map<string,string>();
  for(const line of draft.split(/\r?\n/)){
    const entry=parseNameEntry(line);if(entry)names.set(...entry);
  }
  return names;
}

function setTemporaryName(draft:string,key:string,value?:string){
  const next:string[]=[];let replaced=false;
  for(const line of draft.split(/\r?\n/)){
    const entry=parseNameEntry(line);
    if(!entry||entry[0]!==key){next.push(line);continue;}
    if(value!==undefined&&!replaced){next.push(formatNameEntry(key,value));replaced=true;}
  }
  if(value!==undefined&&!replaced)next.push(formatNameEntry(key,value));
  return next.join('\n').replace(/^\n+|\n+$/g,'');
}

const exportText=(value:string,name:string)=>download(new Blob([value],{type:'text/plain;charset=utf-8'}),name);

interface PreviewCanvasProps {
  settings:ReaderSettings;
  heading:string;
  images:TemporaryImage[];
  tokens:Token[]|undefined;
  previewChunks:ReturnType<typeof buildTemporaryPreviewChunks>;
  selected:Token|undefined;
  waitingForConvert:boolean;
  isApp:boolean;
  onClickWord:(event:MouseEvent<HTMLParagraphElement>,start:number,pieces:Parameters<typeof readerClickedWord>[1])=>void;
}

/**
 * Isolated memoized reading canvas so typing in URL, Name draft, or Save metadata
 * never re-renders hundreds/thousands of converted paragraph token spans.
 */
const TemporaryPreviewCanvas=memo(function TemporaryPreviewCanvas({
  settings,
  heading,
  images,
  tokens,
  previewChunks,
  selected,
  waitingForConvert,
  isApp,
  onClickWord,
}:PreviewCanvasProps){
  return (
    <ReaderProse settings={settings}>
      <h1>{heading}</h1>
      {previewChunks.leadingCovers.map(img=><figure key={img.id} className="temporary-inline-image temporary-cover-image">
        <img src={resolveTemporaryImageSrc(img)} alt={img.alt||'Ảnh bìa'} loading="lazy" referrerPolicy="no-referrer"/>
      </figure>)}
      {tokens?(
        <>
          {previewChunks.chunks.map((chunk,chunkIdx)=>chunk.kind==='image'?(
            <figure key={chunk.key} className="temporary-inline-image">
              <img src={resolveTemporaryImageSrc(chunk.image)} alt={chunk.image.alt||'Ảnh minh họa'} loading="lazy" referrerPolicy="no-referrer"/>
            </figure>
          ):(
            <ReaderParagraphs
              key={`chunk-${chunkIdx}-${chunk.startIndex}`}
              paragraphs={chunk.paragraphs}
              blocks={chunk.blocks}
              chapterKey={`temporary-${chunk.startIndex}`}
              mode="convert"
              readerClick={onClickWord}
              selected={selected}
              waitingForConvert={waitingForConvert}
              imageMatches={EMPTY_IMAGE_MATCHES}
              highlightColor={settings.highlightColor}
            />
          ))}
        </>
      ):(
        <>
          {images.filter(img=>img.kind!=='cover').map(img=><figure key={img.id} className="temporary-inline-image">
            <img src={resolveTemporaryImageSrc(img)} alt={img.alt||'Ảnh đính kèm'} loading="lazy" referrerPolicy="no-referrer"/>
          </figure>)}
          {!waitingForConvert&&(
            <div className="temporary-empty-state">
              <p>Dán văn bản tiếng Trung và bấm Dịch để đọc thử.</p>
              <p className="temporary-empty-hint">
                {isApp
                  ?'Chuyển sang tab Nguồn & Name để dán chữ, lấy link Pixiv hoặc chỉnh Name; bấm vào từ bất kỳ trong bản dịch để tra nghĩa nhanh.'
                  :'Dán chữ hoặc link ở cột bên trái. Sau khi dịch, bấm vào từ bất kỳ để tra nghĩa, sửa Name tạm hoặc lưu vào tập STV17.'}
              </p>
            </div>
          )}
        </>
      )}
      {tokens&&previewChunks.trailingImages.map(img=><figure key={img.id} className="temporary-inline-image">
        <img src={resolveTemporaryImageSrc(img)} alt={img.alt||'Ảnh đính kèm'} loading="lazy" referrerPolicy="no-referrer"/>
      </figure>)}
    </ReaderProse>
  );
});

export default function TemporaryTranslation({
  onDictionary,
  onAbout,
  onOpenBook,
  onOpenAlbum,
  onBookSaved,
}:{
  onDictionary:()=>void;
  onAbout?:()=>void;
  onOpenBook?:(bookId:string)=>void;
  onOpenAlbum?:(album:string)=>void;
  onBookSaved?:()=>void;
}){
  const {surface,isApp}=useSurface();
  const [appTab,setAppTab]=useState<'input'|'result'>('input');
  const isAppRef=useRef(isApp);
  isAppRef.current=isApp;
  const backend=useConvertBackend();
  const books=useLiveQuery(()=>db.books.toArray());
  const packs=useLiveQuery(()=>readNamePacks(),[]);
  const [selectedPackId,setSelectedPackId]=useState<string>(STV17_NAME_PACK_ID);
  const [selectedBookId,setSelectedBookId]=useState('');
  const [extInfo,setExtInfo]=useState<Stv17ExtensionInfo>(()=>getStv17ExtensionInfo());
  const [fetchUrl,setFetchUrl]=useState('');
  const [sourceUrl,setSourceUrl]=useState('');
  const [saveTitle,setSaveTitle]=useState('');
  const [saveAuthor,setSaveAuthor]=useState('');
  const [saveAlbum,setSaveAlbum]=useState(DEFAULT_PIXIV_ALBUM);
  const [images,setImages]=useState<TemporaryImage[]>([]);
  const [savedResult,setSavedResult]=useState<SaveTemporaryBookResult|null>(null);

  const albumSuggestions=useMemo(()=>{
    const set=new Set<string>([DEFAULT_PIXIV_ALBUM]);
    for(const book of books??[]){
      if(book.album)set.add(book.album);
    }
    return [...set].sort((a,b)=>a.localeCompare(b,'vi'));
  },[books]);

  const albumGroups=useMemo(()=>{
    const map=new Map<string,{id:string;label:string;count:number;isAlbum:boolean;keywords:string[]}>();
    for(const book of books??[]){
      const album=nameAlbumRoot(book.album),key=album?'album:'+album:'book:'+book.id,group=map.get(key);
      const keywords=[book.title,book.displayTitle??'',book.album??''];
      if(group){group.count++;group.keywords.push(...keywords);}
      else map.set(key,{id:book.id,label:album??book.displayTitle??book.title,count:1,isAlbum:!!album,keywords});
    }
    return map;
  },[books]);

  const libraryBookOptions=useMemo(()=>[
    {value:'',label:'(Không nạp Name riêng)',always:true},
    ...[...albumGroups.values()]
      .sort((a,b)=>a.label.localeCompare(b.label,'vi'))
      .map(g=>({
        value:g.id,
        label:g.label+(g.isAlbum?` · ${g.count} truyện`:''),
        keywords:g.keywords.join(' '),
      })),
  ],[albumGroups]);

  const stv17Pack=useMemo(()=>findStv17NamePack(packs),[packs]);
  const activePack=useMemo(()=>{
    if(selectedPackId==='')return undefined;
    return packs?.find(p=>p.id===selectedPackId)??(selectedPackId===STV17_NAME_PACK_ID?stv17Pack:undefined);
  },[packs,selectedPackId,stv17Pack]);

  const sortedPacks=useMemo(()=>{
    const list=[...(packs??[])];
    return list.sort((a,b)=>{
      const aStv=isStv17NamePack(a)?0:1;
      const bStv=isStv17NamePack(b)?0:1;
      if(aStv!==bStv)return aStv-bStv;
      return a.title.localeCompare(b.title,'vi');
    });
  },[packs]);

  /** Pre-parse pack counts once per packs update instead of on every keystroke. */
  const packEntryCounts=useMemo(()=>{
    const map=new Map<string,number>();
    for(const pack of sortedPacks){
      map.set(pack.id,parsePackEntries(pack.content).length);
    }
    return map;
  },[sortedPacks]);

  const activePackCount=activePack?(packEntryCounts.get(activePack.id)??0):0;

  const [source,setSource]=useState(''),[nameDraft,setNameDraft]=useState('');
  const [tokens,setTokens]=useState<Token[]>(),[edits,setEdits]=useState<ReaderWordEdit[]>([]);
  const [selected,setSelected]=useState<Token>(),[selectedSource,setSelectedSource]=useState(''),[meaning,setMeaning]=useState('');
  const [wordLookup,setWordLookup]=useState<LanguageLookup>({meanings:[],hanviet:''}),[lookupBusy,setLookupBusy]=useState(false),[lookupError,setLookupError]=useState('');
  const [busy,setBusy]=useState<'convert'|'file'|'fetch'|'save'>(),[status,setStatus]=useState(''),[error,setError]=useState('');
  const [discoveryOpen,setDiscoveryOpen]=useState(false),[sourceVersion,setSourceVersion]=useState(0);
  const [discoveryBaseline,setDiscoveryBaseline]=useState<NameEntry[]>([]);
  useBackHandler(discoveryOpen,BACK_PRIORITY.PANEL,()=>{setDiscoveryOpen(false);return true;});
  const lookupRun=useRef(0),nameMap=useMemo(()=>temporaryNameMap(nameDraft),[nameDraft]);
  const packNameMap=useMemo(()=>{
    const map=new Map<string,string>();
    if(activePack){
      for(const row of parsePackEntries(activePack.content))map.set(canonicalNameKey(row.key),row.value);
    }
    return map;
  },[activePack]);
  const stv17NameMap=useMemo(()=>{
    const map=new Map<string,string>();
    if(stv17Pack){
      for(const row of parsePackEntries(stv17Pack.content))map.set(canonicalNameKey(row.key),row.value);
    }
    return map;
  },[stv17Pack]);

  const aiControl=useRef<AiPartsControl>({throttled:false,waitUntil:0});
  const alive=useRef(true),sourceVersionRef=useRef(0),fetchAbortRef=useRef<AbortController|undefined>(undefined);
  const imagesRef=useRef<TemporaryImage[]>(images);
  const packsRef=useRef<NamePack[]|undefined>(packs);
  const sourceTextareaRef=useRef<HTMLTextAreaElement>(null);
  const namesTextareaRef=useRef<HTMLTextAreaElement>(null);
  const sourceRef=useRef(source),nameDraftRef=useRef(nameDraft),selectedPackIdRef=useRef(selectedPackId),selectedBookIdRef=useRef(selectedBookId);
  const pendingImportTranslateRef=useRef<string|null>(null),handledImportIds=useRef(new Set<string>());
  imagesRef.current=images;
  packsRef.current=packs;
  sourceVersionRef.current=sourceVersion;
  sourceRef.current=source;
  nameDraftRef.current=nameDraft;
  selectedPackIdRef.current=selectedPackId;
  selectedBookIdRef.current=selectedBookId;

  const replaceImages=useCallback((next:TemporaryImage[])=>{
    const nextUrls=new Set(next.map(img=>img.objectUrl).filter((u):u is string=>!!u));
    for(const old of imagesRef.current){
      if(old.objectUrl&&!nextUrls.has(old.objectUrl)){
        URL.revokeObjectURL(old.objectUrl);
      }
    }
    imagesRef.current=next;
    setImages(next);
  },[]);

  const savedSettings=useLiveQuery(()=>db.settings.get('reader'));
  const savedAiSettings=useLiveQuery(()=>db.settings.get(AI_COMMON_SETTINGS_KEY));
  const savedWordLookup=useLiveQuery(()=>db.settings.get(WORD_LOOKUP_SETTINGS_KEY));
  const wordLookupSettings=useMemo(()=>normalizeWordLookupSettings(savedWordLookup?.value),[savedWordLookup]);
  const defaultAiModel=useMemo(()=>automaticAiSettings(savedAiSettings?.value).model||DEFAULT_AI_MODEL,[savedAiSettings]);
  const settings=useMemo<ReaderSettings>(
    ()=>({...defaults,...savedSettings?.value as Partial<ReaderSettings>}),
    [savedSettings?.value],
  );
  const previewStyle=useMemo<CSSProperties>(()=>({
    ...(settings.background?{'--paper':settings.background}:{}),
    ...(settings.textColor?{'--ink':settings.textColor}:{}),
  } as CSSProperties),[settings.background,settings.textColor]);

  const preview=useRef<HTMLElement>(null);
  const [editor,setEditor]=useState(false);
  const [anchor,setAnchor]=useState({left:20,top:20,right:20,bottom:20});
  const wordElement=useRef<HTMLButtonElement>(null);
  const display=useMemo(()=>tokens?(edits.length?applyReaderWordEdits(source,tokens,edits):tokens):undefined,[source,tokens,edits]);
  const output=useMemo(()=>display?.map(token=>token.targetText).join('')??'',[display]);
  const cleanOutput=useMemo(()=>stripImageMarkers(output),[output]);
  const paragraphs=useMemo(()=>paragraphRanges(output),[output]);
  const blocks=useMemo(()=>readerTokenBlocks(display??[]),[display]);
  const previewChunks=useMemo(()=>buildTemporaryPreviewChunks(paragraphs,blocks,images),[paragraphs,blocks,images]);
  const inferredTitle=useMemo(()=>source.trim()?inferTemporaryBookTitle(source.slice(0,2000)):'',[source]);

  useEffect(()=>{
    alive.current=true;
    return ()=>{
      alive.current=false;
      fetchAbortRef.current?.abort();
      for(const img of imagesRef.current){
        if(img.objectUrl)URL.revokeObjectURL(img.objectUrl);
      }
    };
  },[]);

  useEffect(()=>subscribeStv17ExtensionInfo(setExtInfo),[]);

  useEffect(()=>{
    if(backend==='local'){
      void installDefaultDictionaries().catch(()=>{});
    }
  },[backend]);

  useEffect(()=>{
    if(!selected||!selectedSource.trim())return;
    const run=++lookupRun.current,timer=setTimeout(()=>{
      setLookupBusy(true);setLookupError('');
      void lookup(selectedSource.trim()).then(result=>{
        if(run!==lookupRun.current)return;
        setWordLookup(result);
      }).catch(err=>{if(run===lookupRun.current)setLookupError(errorText(err));})
        .finally(()=>{if(run===lookupRun.current)setLookupBusy(false);});
    },250);
    return ()=>clearTimeout(timer);
  },[selected,selectedSource]);

  function changeSource(value:string,options:{keepImages?:boolean}={}){
    const nextVersion=sourceVersionRef.current+1;
    sourceVersionRef.current=nextVersion;
    setSourceVersion(nextVersion);
    setDiscoveryOpen(false);
    setSavedResult(null);
    if(options.keepImages===false)replaceImages([]);
    setSource(value);setTokens(undefined);setEdits([]);setSelected(undefined);setStatus('');setError('');
  }

  function clearAllSource(){
    changeSource('',{keepImages:false});
    setSourceUrl('');
    setSaveTitle('');
    setSaveAuthor('');
  }

  function insertTextAtCursor(currentSource:string,snippet:string):string{
    const el=sourceTextareaRef.current;
    if(!el||typeof el.selectionStart!=='number'){
      return (currentSource?currentSource.trimEnd()+'\n\n':'')+snippet;
    }
    const start=el.selectionStart;
    const end=el.selectionEnd??start;
    const before=currentSource.slice(0,start);
    const after=currentSource.slice(end);
    const prefix=before&&!before.endsWith('\n')?'\n\n':'';
    const suffix=after&&!after.startsWith('\n')?'\n\n':'';
    return (before+prefix+snippet+suffix+after).slice(0,maxText);
  }

  function addImageFiles(fileList:FileList|readonly File[]){
    const selectedFiles=Array.from(fileList);
    if(!selectedFiles.length)return;
    setError('');
    const existing=imagesRef.current;
    const additions:TemporaryImage[]=[];
    let skippedReason='';
    for(const file of selectedFiles){
      if(existing.length+additions.length>=TEMPORARY_IMAGE_MAX_COUNT){
        skippedReason=`Tối đa ${TEMPORARY_IMAGE_MAX_COUNT} ảnh.`;
        break;
      }
      if(!/^image\/(?:png|jpeg|jpg|webp|gif)$/i.test(file.type)){
        skippedReason='Chỉ hỗ trợ ảnh PNG, JPG, WEBP hoặc GIF.';
        continue;
      }
      if(!file.size||file.size>TEMPORARY_IMAGE_MAX_BYTES){
        skippedReason='Mỗi ảnh tối đa 8 MiB.';
        continue;
      }
      const id=`tmp-img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,6)}`;
      additions.push({
        id,
        objectUrl:URL.createObjectURL(file),
        alt:file.name.replace(/\.[^.]+$/,'').slice(0,120),
        kind:'uploaded',
      });
    }
    if(!additions.length){
      if(skippedReason)setError(skippedReason);
      return;
    }
    replaceImages([...existing,...additions]);
    const markers=additions.map(img=>`[[IMG:${img.id}]]`).join('\n\n');
    const nextSource=insertTextAtCursor(sourceRef.current,markers);
    changeSource(nextSource,{keepImages:true});
    setStatus(`Đã thêm ${additions.length} ảnh vào Dịch tạm.${skippedReason?' '+skippedReason:''}`);
  }

  function handleSourcePaste(event:ClipboardEvent<HTMLTextAreaElement>){
    const dt=event.clipboardData;
    if(!dt)return;
    const imageFiles=Array.from(dt.files??[]).filter(f=>/^image\//i.test(f.type));
    if(imageFiles.length>0){
      event.preventDefault();
      addImageFiles(imageFiles);
      return;
    }
    const html=dt.getData('text/html');
    if(html&&/<img\b/i.test(html)){
      const parsed=parsePastedHtmlWithImages(
        html,
        ()=>`paste-img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,6)}`,
      );
      if(parsed.images.length>0){
        event.preventDefault();
        const combined=[...imagesRef.current,...parsed.images].slice(0,TEMPORARY_IMAGE_MAX_COUNT);
        replaceImages(combined);
        const nextSource=insertTextAtCursor(sourceRef.current,parsed.text);
        changeSource(nextSource,{keepImages:true});
        setStatus(`Đã dán ${parsed.images.length} ảnh kèm văn bản.`);
      }
    }
  }

  function removeTemporaryImage(imageId:string){
    const nextImages=imagesRef.current.filter(img=>img.id!==imageId);
    replaceImages(nextImages);
    const cleanedLines=sourceRef.current
      .split('\n')
      .filter(line=>line.trim().toLowerCase()!==`[[img:${imageId.toLowerCase()}]]`);
    changeSource(cleanedLines.join('\n'),{keepImages:true});
  }

  async function importFile(file:File,kind:'source'|'names'){
    setBusy('file');setError('');setStatus('');
    try{
      const limit=kind==='source'?maxText:maxNames;
      if(file.size>limit*4)throw new Error('Tệp TXT vượt dung lượng của ô nhập.');
      const value=(await file.text()).replace(/^\uFEFF/,'');
      if(value.length>limit)throw new Error(`Tệp TXT vượt ${limit.toLocaleString('vi-VN')} ký tự.`);
      if(kind==='source'){
        changeSource(value,{keepImages:false});
        setSourceUrl('');
        setSaveTitle(file.name.replace(/\.[^.]+$/,''));
        setSaveAuthor('');
      }
      else setNameDraft(value);
      setStatus(`Đã mở ${file.name}.`);
    }catch(err){setError(errorText(err));}
    finally{setBusy(undefined);}
  }

  const runConvert=useCallback(async(
    targetSource:string,
    draft:string,
    scroll=false,
    overridePack?:NamePack,
    packIdOverride?:string,
    customStatus?:string,
  )=>{
    if(!targetSource.trim()||backend==='unset')return;
    const versionAtStart=sourceVersionRef.current;
    setBusy('convert');setStatus('');setError('');
    try{
      const names=temporaryNames(draft);
      const existingKeys=new Set(names.map(n=>n.key));

      const effectivePackId=packIdOverride??selectedPackIdRef.current;
      let packToUse=overridePack;
      if(!packToUse&&effectivePackId!==''){
        const allPacks=await readNamePacks().catch(()=>[]);
        packToUse=allPacks.find(p=>p.id===effectivePackId)??(effectivePackId===STV17_NAME_PACK_ID?findStv17NamePack(allPacks):undefined);
      }
      if(packToUse){
        for(const entry of parsePackEntries(packToUse.content)){
          if(!existingKeys.has(entry.key)){
            existingKeys.add(entry.key);
            names.push({key:entry.key,value:entry.value});
          }
        }
      }

      if(selectedBookIdRef.current){
        const scope=await readNameScope(selectedBookIdRef.current);
        for(const sn of scope.rows){
          if(!existingKeys.has(sn.key)){
            existingKeys.add(sn.key);
            names.push({key:sn.key,value:sn.value});
          }
        }
      }
      if(backend==='local'){
        const dictCount=await db.dictionaries.count();
        if(dictCount===0){
          setStatus('Đang tải từ điển mặc định…');
          await installDefaultDictionaries(msg=>setStatus(msg)).catch(()=>{});
        }
      }
      const result=await convertTemporary(targetSource,names,{
        mode:'vietphrase',
        multipleMeanings:false,
        standardizePunctuation:true,
        capitalize:true,
      });
      if(!alive.current||sourceVersionRef.current!==versionAtStart)return;
      setTokens(result);setEdits([]);setSelected(undefined);
      setStatus(customStatus??'Đã Convert.');
      if(isAppRef.current){
        setAppTab('result');
      }else if(scroll){
        requestAnimationFrame(()=>preview.current?.scrollIntoView({block:'start'}));
      }
    }catch(err){
      if(alive.current&&sourceVersionRef.current===versionAtStart)setError(errorText(err));
    }finally{
      if(alive.current)setBusy(undefined);
    }
  },[backend]);

  async function translate(draft=nameDraft,scroll=false,overridePack?:NamePack){
    if(busy)return;
    await runConvert(source,draft,scroll,overridePack);
  }

  useEffect(()=>{
    if(backend!=='unset'&&pendingImportTranslateRef.current){
      const statusMsg=pendingImportTranslateRef.current;
      pendingImportTranslateRef.current=null;
      const stv=findStv17NamePack(packsRef.current);
      void runConvert(sourceRef.current,nameDraftRef.current,true,stv,stv?.id??STV17_NAME_PACK_ID,statusMsg);
    }
  },[backend,runConvert]);

  useEffect(()=>{
    const unsub=subscribeStv17Incoming({
      onImportText:payload=>{
        if(payload.id){
          if(handledImportIds.current.has(payload.id))return;
          handledImportIds.current.add(payload.id);
        }
        const incomingImages=normalizeIncomingTemporaryImages(payload.images);
        replaceImages(incomingImages);
        const clipped=payload.text.slice(0,maxText);
        changeSource(clipped,{keepImages:true});
        setSourceUrl(payload.sourceUrl||'');
        if(payload.sourceUrl)setFetchUrl(payload.sourceUrl);
        setSaveTitle(payload.title||'');
        setSaveAuthor(payload.authorName||'');
        const stv=findStv17NamePack(packsRef.current);
        const targetPackId=stv?.id??STV17_NAME_PACK_ID;
        setSelectedPackId(targetPackId);
        const imgNote=incomingImages.length>0?` · ${incomingImages.length} ảnh`:'';
        const label=payload.title?`Đã nhận từ STV17: ${payload.title}${imgNote}`:`Đã nhận nội dung từ STV17${imgNote}`;
        if(payload.autoTranslate===false||!clipped.trim()){
          setStatus(label);
          if(isAppRef.current&&incomingImages.length>0)setAppTab('result');
          return;
        }
        if(backend==='unset'){
          pendingImportTranslateRef.current=label+' — Đã Convert.';
          setStatus(label+'. Hãy chọn đích Convert để dịch.');
          return;
        }
        void runConvert(clipped,nameDraftRef.current,true,stv,targetPackId,label+' — Đã Convert.');
      },
      onSyncPullNeeded:()=>{
        void syncSharedState().catch(()=>{});
      },
    });
    announceDichTamReady();
    return unsub;
  },[backend,runConvert,replaceImages]);

  async function fetchUrlAndTranslate(){
    if(busy)return;
    const raw=fetchUrl.trim();
    if(!raw)return;
    let parsed:URL;
    try{
      parsed=new URL(raw);
      if(parsed.protocol!=='http:'&&parsed.protocol!=='https:')throw new Error('bad');
    }catch{
      setError('Link cần bắt đầu bằng https:// hoặc http://.');
      return;
    }

    const controller=new AbortController();
    fetchAbortRef.current=controller;
    setBusy('fetch');setError('');setStatus('Đang lấy văn bản từ link…');
    try{
      let fetchedTitle='';
      let fetchedAuthor='';
      let fetchedFinalUrl=parsed.href;
      let fetchedText='';
      let fetchedImages:TemporaryImage[]=[];
      let extError='';

      if(getStv17ExtensionInfo().installed){
        try{
          const extRes=await requestStv17WebFetch(parsed.href,controller.signal);
          if(extRes.ok&&(extRes.text?.trim()||(extRes.images&&extRes.images.length>0))){
            fetchedText=extRes.text||'';
            fetchedTitle=extRes.title||'';
            fetchedAuthor=extRes.authorName||'';
            fetchedFinalUrl=extRes.finalUrl||parsed.href;
            fetchedImages=normalizeIncomingTemporaryImages(extRes.images);
          }else if(extRes.message){
            extError=extRes.message;
          }
        }catch(cause){
          if(cause instanceof DOMException&&cause.name==='AbortError')throw cause;
          if(cause instanceof Error)extError=cause.message;
        }
      }

      if(!fetchedText&&fetchedImages.length===0){
        const response=await fetch(apiUrl('/api/web-fetch'),{
          method:'POST',
          headers:{'Content-Type':'application/json'},
          credentials:'same-origin',
          body:JSON.stringify({url:parsed.href}),
          signal:controller.signal,
        });
        const data=await response.json().catch(()=>({})) as {
          ok?:boolean;
          title?:string;
          authorName?:string;
          finalUrl?:string;
          text?:string;
          images?:import('../services/stv17-bridge').Stv17IncomingImage[];
          message?:string;
        };
        if(!response.ok||!data.ok||(!data.text?.trim()&&!(data.images&&data.images.length>0))){
          const serverMsg=data.message||`Không tải được nội dung từ link (HTTP ${response.status}).`;
          throw new Error(extError&&extError!==serverMsg?`${extError} (${serverMsg})`:serverMsg);
        }
        fetchedText=data.text||'';
        fetchedTitle=data.title||'';
        fetchedAuthor=data.authorName||'';
        fetchedFinalUrl=data.finalUrl||parsed.href;
        fetchedImages=normalizeIncomingTemporaryImages(data.images);
      }

      if(!alive.current||controller.signal.aborted)return;
      replaceImages(fetchedImages);
      const clipped=fetchedText.slice(0,maxText);
      const truncatedNote=fetchedText.length>maxText?' (đã cắt tại giới hạn 1.000.000 ký tự)':'';
      changeSource(clipped,{keepImages:true});
      setSourceUrl(fetchedFinalUrl);
      setSaveTitle(fetchedTitle);
      setSaveAuthor(fetchedAuthor);
      const imgNote=fetchedImages.length>0?` · ${fetchedImages.length} ảnh`:'';
      const doneMsg=`Đã tải${fetchedTitle?`: ${fetchedTitle}`:''}${imgNote}${truncatedNote}`;
      if(backend==='unset'||!clipped.trim()){
        setStatus(doneMsg);
        return;
      }
      await runConvert(clipped,nameDraftRef.current,true,activePack,undefined,doneMsg+' — Đã Convert.');
    }catch(cause){
      if(alive.current){
        if(cause instanceof DOMException&&cause.name==='AbortError'){
          setStatus('Đã hủy lấy văn bản từ link.');
        }else{
          setError(errorText(cause));
          setStatus('');
        }
      }
    }finally{
      if(alive.current)setBusy(current=>current==='fetch'?undefined:current);
    }
  }

  async function saveToAlbum(){
    if(busy||(!source.trim()&&images.length===0))return;
    setBusy('save');setError('');setSavedResult(null);
    setStatus('Đang lưu vào Phòng tối…');
    try{
      const result=await saveTemporaryBookToAlbum({
        text:source,
        title:saveTitle.trim()||inferredTitle||inferTemporaryBookTitle(source),
        author:saveAuthor,
        album:saveAlbum.trim()||DEFAULT_PIXIV_ALBUM,
        sourceUrl,
        images,
        onProgress:progress=>{
          if(alive.current)setStatus(progress.message);
        },
      });
      if(!alive.current)return;
      setSavedResult(result);
      onBookSaved?.();
      const formatLabel=result.format==='epub'?`EPUB · ${result.imageCount} ảnh`:'TXT';
      const skippedNote=result.failedImageCount>0?` · bỏ qua ${result.failedImageCount} ảnh lỗi/chặn CORS`:'';
      setStatus(`Đã lưu "${result.title}" vào Phòng tối → Album "${result.album}" (${formatLabel}${skippedNote}).`);
    }catch(cause){
      if(alive.current){
        setError(errorText(cause));
        setStatus('');
      }
    }finally{
      if(alive.current)setBusy(current=>current==='save'?undefined:current);
    }
  }

  async function copy(){
    try{await navigator.clipboard.writeText(cleanOutput);setStatus('Đã sao chép bản Convert.');setError('');}
    catch(err){setError(errorText(err));}
  }

  function openNameEditor(token:Token){
    const key=token.source.trim();
    const canonical=canonicalNameKey(key);
    const saved=nameMap.get(key)??packNameMap.get(canonical)??stv17NameMap.get(canonical);
    setEditor(false);
    lookupRun.current++;setSelected(token);setSelectedSource(key);
    setWordLookup({meanings:token.meanings,hanviet:token.hanviet});
    setMeaning(saved??token.targetText.trim());setLookupBusy(false);setLookupError('');setError('');
  }

  function closeWord(){lookupRun.current++;setSelected(undefined);setEditor(false);}

  function clickWord(event:MouseEvent<HTMLParagraphElement>,_start:number,pieces:Parameters<typeof readerClickedWord>[1]){
    const {word,token}=readerClickedWord(event,pieces);
    if(busy||!word||!token)return;
    const range=window.getSelection()?.isCollapsed===false?window.getSelection()?.getRangeAt(0):undefined;
    const picked=range&&readerRangeSource(event.currentTarget,range,source);
    wordElement.current=word;
    setAnchor(word.getBoundingClientRect());
    openNameEditor(picked?{...token,sourceStart:picked.start,sourceEnd:picked.end,source:source.slice(picked.start,picked.end)}:token);
  }
  const clickWordRef=useRef(clickWord);
  clickWordRef.current=clickWord;
  const stableClickWord=useCallback((event:MouseEvent<HTMLParagraphElement>,start:number,pieces:Parameters<typeof readerClickedWord>[1])=>{
    clickWordRef.current(event,start,pieces);
  },[]);

  function expandSelected(direction:'left'|'right',count:number){
    if(!selected||!tokens)return;
    try{
      const word=wordElement.current, paragraph=word?.closest<HTMLElement>('[data-paragraph]');
      const rect=word?.getBoundingClientRect();
      const range=count>1&&paragraph&&rect?readerTextRange(paragraph,count>=3,(rect.left+rect.right)/2,(rect.top+rect.bottom)/2):undefined;
      const picked=range&&paragraph&&readerRangeSource(paragraph,range,source);
      const next=count===1?expandReaderSelection(source,tokens,selected.sourceStart,selected.sourceEnd,direction):
        picked?{sourceStart:picked.start,sourceEnd:picked.end,source:source.slice(picked.start,picked.end)}:undefined;
      if(next){setSelected({...selected,...next});setSelectedSource(next.source);}
    }catch(err){setLookupError(errorText(err));}
  }

  async function applyMeaning(dest:'temporary'|'stv17'|'pack'|'album'|'names2'|'inplace',input=meaning){
    if(!selected||!tokens||busy)return;
    const value=input.trim(),key=canonicalNameKey(selectedSource),{sourceStart,sourceEnd}=selected;
    if(!key||!value||key.length>256||value.length>2048||/[\r\n=]/.test(key)||/[\r\n]/.test(value)){
      setLookupError('Chữ Trung và nghĩa cần nằm trên một dòng, tối đa 256 / 2.048 ký tự.');return;
    }

    if(dest==='temporary'){
      const draft=setTemporaryName(nameDraft,key,value);
      if(draft.length>maxNames){setError('Danh sách Name tạm đã đầy.');return;}
      setNameDraft(draft);closeWord();void translate(draft);return;
    }
    if(dest==='stv17'||dest==='pack'){
      setBusy('convert');
      try{
        const targetPack=dest==='stv17'?await ensureStv17NamePack():activePack;
        if(!targetPack)throw new Error('Hãy chọn Tập Name trước khi lưu.');
        const saved=await upsertNamePackEntries(targetPack.id,[{key,value}],{overwrite:true});
        setSelected(undefined);
        setEditor(false);
        void syncSharedState().catch(()=>{});
        await runConvert(
          source,
          nameDraft,
          false,
          saved.pack,
          undefined,
          `Đã lưu $${key}=${value} vào tập "${targetPack.title}"${isStv17NamePack(targetPack)?' (đồng bộ STV17)':''}.`,
        );
      }catch(err){
        setError(errorText(err));
        setBusy(undefined);
      }
      return;
    }
    if(dest==='album'){
      if(!selectedBookId){setError('Hãy chọn Album / truyện ở trên trước khi lưu vào Album.');return;}
      setBusy('convert');
      try{
        const book=books?.find(b=>b.id===selectedBookId);
        const album=nameAlbumRoot(book?.album);
        await saveScopedBookNames(selectedBookId,`$${key}=${value}`,album??null);
        setSelected(undefined);
        setEditor(false);
        await runConvert(source,nameDraft,false,undefined,undefined,`Đã lưu $${key}=${value} vào Album.`);
      }catch(err){
        setError(errorText(err));
        setBusy(undefined);
      }
      return;
    }
    if(dest==='names2'){
      setBusy('convert');
      try{
        await saveCommonNames2(`$${key}=${value}`);
        setSelected(undefined);
        setEditor(false);
        await runConvert(source,nameDraft,false,undefined,undefined,`Đã lưu $${key}=${value} vào Name chung 2.`);
      }catch(err){
        setError(errorText(err));
        setBusy(undefined);
      }
      return;
    }
    const next=[...edits.filter(edit=>edit.sourceEnd<=sourceStart||edit.sourceStart>=sourceEnd),{sourceStart,sourceEnd,value}];
    try{applyReaderWordEdits(source,tokens,next);setEdits(next);closeWord();setError('');}
    catch(err){setError(errorText(err));}
  }

  function deleteSelectedName(){
    const key=canonicalNameKey(selectedSource);if(!key||!nameMap.has(key))return;
    const draft=setTemporaryName(nameDraft,key);setNameDraft(draft);closeWord();void translate(draft);
  }
  function fileInput(kind:'source'|'names',label:string){
    return <label className="temporary-file">{label}<input aria-label={label} type="file" accept=".txt,text/plain" disabled={!!busy} onChange={event=>{
      const file=event.target.files?.[0];event.target.value='';if(file)void importFile(file,kind);
    }}/></label>;
  }

  async function loadPackIntoDraft(){
    if(!activePack)return;
    const entries=parsePackEntries(activePack.content);
    if(!entries.length){setStatus(`Tập "${activePack.title}" chưa có Name nào.`);return;}
    const merged=mergeEntriesIntoNameDraft(nameDraft,entries,[],maxNames);
    setNameDraft(merged.draft);
    setStatus(
      merged.added>0
        ?`Đã nạp ${merged.added} Name từ tập "${activePack.title}" vào ô Name tạm.`
        :`Tất cả Name của tập "${activePack.title}" đã có trong ô Name tạm.`,
    );
  }

  async function saveDraftToTargetPack(){
    if(busy||!nameDraft.trim())return;
    setError('');
    try{
      const entries=temporaryNames(nameDraft);
      if(!entries.length){setError('Chưa có dòng Name hợp lệ trong ô Name tạm.');return;}
      const targetPack=activePack??await ensureStv17NamePack();
      const saved=await upsertNamePackEntries(targetPack.id,entries,{overwrite:true});
      void syncSharedState().catch(()=>{});
      if(source.trim()&&backend!=='unset'){
        await runConvert(
          source,
          nameDraft,
          false,
          saved.pack,
          undefined,
          `Đã lưu ${entries.length} Name vào tập "${targetPack.title}"${isStv17NamePack(targetPack)?' (đồng bộ STV17)':''}.`,
        );
      }else{
        setStatus(`Đã lưu ${entries.length} Name vào tập "${targetPack.title}"${isStv17NamePack(targetPack)?' (đồng bộ STV17)':''}.`);
      }
    }catch(cause){
      setError(errorText(cause));
    }
  }

  async function loadBookNamesIntoDraft(){
    if(!selectedBookId)return;
    const [scope,commonMap]=await Promise.all([readNameScope(selectedBookId),readCommonNameValueMap()]);
    const filtered=filterPrivateScopeNames(scope.rows,commonMap);
    if(!filtered.rows.length){setStatus('Mục này chưa có Name riêng.');return;}
    const lines=filtered.rows.map(n=>`$${n.key}=${n.value}`).join('\n');
    setNameDraft(prev=>prev?prev+'\n'+lines:lines);
    setStatus(`Đã nạp ${filtered.rows.length} Name vào ô Name tạm.`);
  }

  async function openNameDiscovery(){
    if(!source.trim()||busy==='file'||busy==='fetch')return;
    const versionAtStart=sourceVersionRef.current;
    const baseline:NameEntry[]=[];
    const seen=new Set<string>();
    for(const [key,value]of nameMap){
      const clean=canonicalNameKey(key);
      if(!clean||seen.has(clean))continue;
      seen.add(clean);
      baseline.push({id:'temp:'+clean,bookId:'temporary-translation',key:clean,value});
    }
    if(activePack){
      for(const row of parsePackEntries(activePack.content)){
        const clean=canonicalNameKey(row.key);
        if(!clean||seen.has(clean))continue;
        seen.add(clean);
        baseline.push({id:'pack:'+clean,bookId:'temporary-translation',key:clean,value:row.value});
      }
    }
    if(selectedBookId){
      try{
        const scope=await readNameScope(selectedBookId);
        for(const row of scope.rows){
          const clean=canonicalNameKey(row.key);
          if(!clean||seen.has(clean))continue;
          seen.add(clean);
          baseline.push(row);
        }
      }catch{/* Ignore optional book scope failures on temporary screen. */}
    }
    if(!alive.current||sourceVersionRef.current!==versionAtStart)return;
    setDiscoveryBaseline(baseline);
    setDiscoveryOpen(true);
  }

  async function applyDiscoveredToTemporary(selectedRows:{key:string;value:string}[]){
    for(const row of selectedRows){
      const key=canonicalNameKey(row.key),value=row.value.trim();
      if(!key||!value||key.length>256||value.length>2048||/[\r\n=]/.test(key)||/[\r\n]/.test(value)){
        throw new Error('Chữ Trung và nghĩa cần nằm trên một dòng, tối đa 256 / 2.048 ký tự.');
      }
    }
    const merged=mergeEntriesIntoNameDraft(nameDraft,selectedRows,[],maxNames);
    setNameDraft(merged.draft);
    if(backend!=='unset')await translate(merged.draft);
    return {
      message:merged.skipped>0
        ?`Đã thêm ${merged.added} Name vào Name tạm, giữ nguyên ${merged.skipped} khóa đã có.`
        :`Đã thêm ${merged.added} Name vào Name tạm.`,
      appliedKeys:selectedRows.map(row=>row.key),
    };
  }

  const selectedCanonical=canonicalNameKey(selectedSource);
  const storedChoices=useMemo(()=>{
    const vals=new Set<string>();
    const tempVal=nameMap.get(selectedCanonical);
    const packVal=packNameMap.get(selectedCanonical);
    const stvVal=stv17NameMap.get(selectedCanonical);
    if(tempVal)vals.add(tempVal);
    if(packVal)vals.add(packVal);
    if(stvVal)vals.add(stvVal);
    return [...vals];
  },[nameMap,packNameMap,stv17NameMap,selectedCanonical]);

  const savePackButtonTitle=activePack?.title??STV17_NAME_PACK_TITLE;
  const targetAlbumLabel=saveAlbum.trim()||DEFAULT_PIXIV_ALBUM;
  const activePackLabel=activePack?.title??(selectedPackId===''?'Không dùng':STV17_NAME_PACK_TITLE);
  const hasContent=Boolean(source.trim()||images.length>0);
  const statusText=busy==='convert'?'Đang Convert…':busy==='fetch'?'Đang tải văn bản từ link…':busy==='file'?'Đang đọc tệp…':status;

  return <section className="temporary-translation" data-surface={surface} aria-labelledby="temporary-title">
    <header className="temporary-header">
      <div className="temporary-header-title">
        <h1 id="temporary-title">Dịch tạm</h1>
        <span className="temporary-pack-badge" title="Tập Name đang áp dụng">
          Tập: {activePackLabel}
        </span>
      </div>
      <NavigationLink
        className="temporary-stv17-pill"
        data-connected={extInfo.installed?true:undefined}
        href="/settings/about"
        onNavigate={()=>{
          if(onAbout){onAbout();return;}
          window.history.pushState(null,'','/settings/about');
          window.dispatchEvent(new PopStateEvent('popstate'));
        }}
      >
        {extInfo.installed?`STV17 v${extInfo.version||'?'} · Đã nối`:'Tải / Cập nhật STV17'}
      </NavigationLink>
    </header>
    {backend==='unset'&&<p className="ui-note temporary-backend-note">Hãy chọn đích Convert trong <NavigationLink href="/settings/dictionary" onNavigate={onDictionary}>Cài đặt → Từ điển</NavigationLink>.</p>}
    {isApp&&(
      <div className="temporary-tabs segmented" role="tablist" aria-label="Chế độ xem Dịch tạm" data-ptr-block="true">
        <button
          type="button"
          role="tab"
          aria-selected={appTab==='input'}
          className={appTab==='input'?'active':''}
          onClick={()=>setAppTab('input')}
        >
          Nguồn &amp; Name
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={appTab==='result'}
          className={appTab==='result'?'active':''}
          onClick={()=>setAppTab('result')}
        >
          Đọc kết quả{tokens&&<span className="temporary-tab-dot" aria-hidden="true"/>}
        </button>
      </div>
    )}
    <div className="temporary-split">
    <form className="temporary-workspace" hidden={isApp&&appTab!=='input'} onSubmit={event=>{event.preventDefault();void translate(nameDraft,true);}}>
      {isApp&&appTab==='input'&&statusText&&<p className="temporary-inline-status" role="status">{statusText}</p>}
      {isApp&&appTab==='input'&&error&&!selected&&<p className="notice error" role="alert">{error}</p>}

      {/* 1. Primary Source Card: Link fetch + Paste text + Primary Dịch CTA */}
      <div className="panel temporary-card temporary-source-card">
        <div className="temporary-url-bar">
          <input
            type="url"
            aria-label="Link văn bản cần tải"
            value={fetchUrl}
            disabled={!!busy}
            placeholder="Dán link Pixiv hoặc trang web tiếng Trung…"
            onChange={event=>setFetchUrl(event.target.value)}
            onKeyDown={event=>{
              if(event.key==='Enter'){
                event.preventDefault();
                void fetchUrlAndTranslate();
              }
            }}
          />
          {busy==='fetch'?(
            <button type="button" onClick={()=>fetchAbortRef.current?.abort()}>Hủy tải link</button>
          ):(
            <button type="button" disabled={!!busy||!fetchUrl.trim()} onClick={()=>void fetchUrlAndTranslate()}>Lấy text &amp; Dịch</button>
          )}
        </div>

        <div className="temporary-section-head">
          <label htmlFor="temporary-source">Văn bản gốc</label>
          {source.length>0&&<span className="temporary-counter">{numFmt.format(source.length)} ký tự</span>}
        </div>
        <textarea
          id="temporary-source"
          className="temporary-source-input"
          ref={sourceTextareaRef}
          value={source}
          maxLength={maxText}
          disabled={!!busy}
          onChange={event=>changeSource(event.target.value)}
          onPaste={handleSourcePaste}
          placeholder="Dán văn bản tiếng Trung (hoặc dán ảnh kèm chữ)"
        />
        {images.length>0&&<div className="temporary-image-tray" aria-label="Ảnh đính kèm trong Dịch tạm">
          <div className="temporary-image-tray-head">
            <span>Đã đính kèm {images.length} ảnh</span>
            <button type="button" disabled={!!busy} onClick={()=>{
              const nextLines=source.split('\n').filter(line=>!images.some(img=>line.trim().toLowerCase()===`[[img:${img.id.toLowerCase()}]]`));
              changeSource(nextLines.join('\n'),{keepImages:false});
            }}>Xóa hết ảnh</button>
          </div>
          <div className="temporary-image-thumbs">
            {images.map((img,idx)=><div key={img.id} className="temporary-image-chip">
              <img src={resolveTemporaryImageSrc(img)} alt={img.alt||`Ảnh ${idx+1}`} loading="lazy" referrerPolicy="no-referrer"/>
              <button type="button" aria-label={`Bỏ ảnh ${idx+1}`} disabled={!!busy} onClick={()=>removeTemporaryImage(img.id)}>×</button>
            </div>)}
          </div>
        </div>}

        <div className="temporary-actions temporary-source-actions">
          <button type="submit" className="primary temporary-submit-btn" disabled={!!busy||backend==='unset'||!source.trim()}>
            {busy==='convert'?'Đang dịch…':'Dịch'}
          </button>
          <div className="temporary-secondary-group">
            {fileInput('source','Mở TXT')}
            <label className="temporary-file">Thêm ảnh<input aria-label="Thêm ảnh" type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple disabled={!!busy} onChange={event=>{
              if(event.target.files?.length)addImageFiles(event.target.files);
              event.target.value='';
            }}/></label>
            <button type="button" className="temporary-ghost-btn" disabled={!!busy||!hasContent} onClick={clearAllSource}>Xóa văn bản</button>
          </div>
        </div>
      </div>

      {/* 2. Unified Names Card: Tập Name + Name riêng + Name tạm */}
      <section className="panel temporary-card temporary-names" aria-labelledby="temporary-names-title">
        <div className="temporary-section-head">
          <h2 id="temporary-names-title">Name tạm</h2>
          {nameMap.size>0&&<span className="temporary-counter">{numFmt.format(nameMap.size)} mục</span>}
        </div>

        <div className="temporary-name-sources">
          <div className="temporary-source-row">
            <label className="temporary-inline-field">
              <span>Tập Name</span>
              <select
                aria-label="Tập Name"
                value={activePack?.id??(selectedPackId===''?'':STV17_NAME_PACK_ID)}
                disabled={!!busy}
                onChange={event=>setSelectedPackId(event.target.value)}
              >
                <option value="">(Không dùng Tập Name)</option>
                {!sortedPacks.some(isStv17NamePack)&&<option value={STV17_NAME_PACK_ID}>STV17 (mặc định)</option>}
                {sortedPacks.map(pack=>{
                  const count=packEntryCounts.get(pack.id)??0;
                  return <option key={pack.id} value={pack.id}>
                    {pack.title}{isStv17NamePack(pack)?` (mặc định · ${count} mục)`:` (${count} mục)`}
                  </option>;
                })}
              </select>
            </label>
            {activePack&&activePackCount>0&&(
              <button type="button" className="temporary-compact-btn" disabled={!!busy} onClick={()=>void loadPackIntoDraft()}>Nạp vào ô Name tạm</button>
            )}
          </div>

          {books&&books.length>0&&<div className="temporary-source-row temporary-book-row">
            <LibrarySearchSelect label="Áp dụng Name riêng:" value={selectedBookId} disabled={!!busy} onChange={setSelectedBookId} options={libraryBookOptions}/>
            {selectedBookId&&<button type="button" className="temporary-compact-btn" disabled={!!busy} onClick={()=>void loadBookNamesIntoDraft()}>Nạp vào ô Name tạm</button>}
          </div>}
        </div>

        <textarea
          ref={namesTextareaRef}
          className="temporary-names-input"
          aria-label="Danh sách Name tạm"
          value={nameDraft}
          maxLength={maxNames}
          disabled={!!busy}
          placeholder="$张三=Trương Tam"
          onChange={event=>setNameDraft(event.target.value)}
        />

        <div className="temporary-actions">
          <button type="button" className="temporary-accent-btn" disabled={!source.trim()||!!busy||backend==='unset'} onClick={()=>void translate()}>Áp dụng Name</button>
          <button type="button" disabled={!nameDraft.trim()||!!busy} onClick={()=>void saveDraftToTargetPack()}>Lưu vào tập {savePackButtonTitle}</button>
          <div className="temporary-secondary-group">
            {fileInput('names','Mở file Name')}
            <button type="button" className="temporary-ghost-btn" disabled={!nameDraft||!!busy} onClick={()=>exportText(nameDraft,'name-tam.txt')}>Tải file Name</button>
            <button type="button" className="temporary-ghost-btn" disabled={!nameDraft||!!busy} onClick={()=>setNameDraft('')}>Xóa Name tạm</button>
          </div>
        </div>
      </section>

      {/* 3. Progressive Disclosure: Save-to-Album Metadata (collapsed by default) */}
      <details className="panel temporary-save-details">
        <summary className="temporary-save-summary">
          <span>Thông tin lưu vào Phòng tối</span>
          <span className="temporary-save-summary-meta">
            {saveTitle.trim()?`${saveTitle.trim()} · `:''}Album: {targetAlbumLabel}
          </span>
        </summary>
        <div className="temporary-save-meta">
          <label>
            Tiêu đề lưu
            <input
              type="text"
              aria-label="Tiêu đề lưu vào Phòng tối"
              maxLength={300}
              value={saveTitle}
              disabled={!!busy}
              placeholder={inferredTitle||'Tự lấy theo tên truyện'}
              onChange={event=>{setSaveTitle(event.target.value);setSavedResult(null);}}
            />
          </label>
          <label>
            Tác giả
            <input
              type="text"
              aria-label="Tác giả lưu vào Phòng tối"
              maxLength={200}
              value={saveAuthor}
              disabled={!!busy}
              placeholder="Tùy chọn"
              onChange={event=>{setSaveAuthor(event.target.value);setSavedResult(null);}}
            />
          </label>
          <label>
            Album (Phòng tối)
            <input
              type="text"
              aria-label="Album lưu trong Phòng tối"
              list="temporary-album-options"
              maxLength={120}
              value={saveAlbum}
              disabled={!!busy}
              placeholder={DEFAULT_PIXIV_ALBUM}
              onChange={event=>{setSaveAlbum(event.target.value);setSavedResult(null);}}
            />
            <datalist id="temporary-album-options">
              {albumSuggestions.map(item=><option key={item} value={item}/>)}
            </datalist>
          </label>
        </div>
      </details>
    </form>

    <section ref={preview} hidden={isApp&&appTab!=='result'} className={`reader theme-${settings.theme} temporary-preview`} aria-label="Đọc thử" style={previewStyle}>
      <div className="temporary-preview-tools">
        <div className="temporary-preview-bar">
          <div className="temporary-preview-group">
            <button type="button" className="temporary-discover-btn" disabled={!source.trim()||busy==='file'||busy==='fetch'||busy==='save'} onClick={()=>void openNameDiscovery()}>Tìm và dịch Name</button>
            <button type="button" disabled={!cleanOutput||!!busy} onClick={()=>void copy()}>Sao chép</button>
            <button type="button" disabled={!cleanOutput||!!busy} onClick={()=>exportText(cleanOutput,'ban-convert.txt')}>Tải bản Convert TXT</button>
          </div>
          <button
            type="button"
            className={hasContent?'primary temporary-save-album-btn':'temporary-save-album-btn'}
            disabled={!hasContent||!!busy}
            onClick={()=>void saveToAlbum()}
          >
            {busy==='save'?'Đang lưu…':`Lưu vào album "${targetAlbumLabel}"`}
          </button>
        </div>
        {statusText&&<p className="temporary-preview-status" role="status">{statusText}</p>}
        {savedResult&&<div className="temporary-saved-banner">
          <button type="button" className="primary" onClick={()=>{
            if(onOpenBook){onOpenBook(savedResult.bookId);return;}
            window.history.pushState(null,'',`/read/${savedResult.bookId}`);
            window.dispatchEvent(new PopStateEvent('popstate'));
          }}>Mở đọc ngay</button>
          <button type="button" onClick={()=>{
            if(onOpenAlbum){onOpenAlbum(savedResult.album);return;}
            window.history.pushState(null,'',`/phong-toi?album=${encodeURIComponent(savedResult.album)}`);
            window.dispatchEvent(new PopStateEvent('popstate'));
          }}>Mở Album {savedResult.album}</button>
        </div>}
        {error&&!selected&&<p className="temporary-preview-error" role="alert">{error}</p>}
      </div>
      {discoveryOpen&&source.trim()&&<NameDiscoveryPanel
        key={sourceVersion}
        input={{bookId:'temporary-translation',chapterId:'temporary-session',revision:sourceVersion,source,title:'Dịch tạm',model:defaultAiModel,album:null,names:discoveryBaseline}}
        control={aiControl.current}
        maxConcurrency={2}
        actionLabel="Thêm vào Name tạm"
        destinationLabel="Gộp vào ô Name tạm (chỉ giữ trong phiên trang)"
        idleHint="Quét văn bản tiếng Trung gốc. Bạn duyệt đề xuất trước khi thêm vào Name tạm."
        onApplySelected={applyDiscoveredToTemporary}
        onClose={()=>setDiscoveryOpen(false)}
      />}
      <TemporaryPreviewCanvas
        settings={settings}
        heading={saveTitle.trim()||'Chương đọc thử'}
        images={images}
        tokens={tokens}
        previewChunks={previewChunks}
        selected={selected}
        waitingForConvert={!!busy}
        isApp={isApp}
        onClickWord={stableClickWord}
      />
      {selected&&!editor&&<WordPopup source={selectedSource} hanviet={wordLookup.hanviet} meanings={wordLookup.meanings}
        translated={selected.targetText.trim()} custom={meaning} loading={lookupBusy} busy={!!busy} error={lookupError||error}
        anchor={anchor} canExpandLeft={selected.sourceStart>0} canExpandRight={selected.sourceEnd<source.length} canSelectRange
        onSourceChange={setSelectedSource} onCustomChange={setMeaning} onExpand={expandSelected}
        onApply={(value,persistent)=>void applyMeaning(persistent?'temporary':'inplace',value)}
        onClose={closeWord} onManage={()=>{closeWord();setAppTab('input');requestAnimationFrame(()=>{namesTextareaRef.current?.scrollIntoView({block:'center'});namesTextareaRef.current?.focus();});}}
        onRun={()=>{closeWord();void translate();}} onAddName={()=>setEditor(true)} onEditMeaning={()=>setEditor(true)}
        onCopy={()=>void navigator.clipboard.writeText(selectedSource).catch(err=>setLookupError(errorText(err)))}
        onTranslate={()=>window.open(googleTranslationUrl(selectedSource),'_blank','noopener,noreferrer')}
        onSearch={()=>{
          const contextText=extractWordLookupContext(source,selectedSource,selected?.sourceStart,selected?.sourceEnd);
          const selectedBook=selectedBookId?books?.find(item=>item.id===selectedBookId):undefined;
          const tempNames=[...nameMap.entries()].map(([key,value])=>({key,value}));
          runWordLookup({
            source:selectedSource,
            hanviet:wordLookup.hanviet,
            meanings:wordLookup.meanings,
            translated:selected.targetText.trim(),
            bookTitle:selectedBook?.displayTitle||selectedBook?.title,
            context:contextText,
            relatedNames:collectRelatedWordNames(tempNames,selectedSource,contextText),
          },wordLookupSettings,{
            onCopied:()=>setStatus('Đã sao chép câu hỏi phân tích từ và mở Gemini. Dán vào ô chat để xem giải thích.'),
            onCopyError:err=>setLookupError(errorText(err)),
          });
        }}
        searchTitle={wordLookupButtonTitle(wordLookupSettings)}
        saveTitle="Lưu vào Name tạm"/>}
      {selected&&editor&&<NameEditDialog bookOnly source={selectedSource} hanviet={meaning||wordLookup.hanviet}
        meanings={wordLookup.meanings} stored={storedChoices}
        loading={lookupBusy} busy={!!busy} error={lookupError||error} canDelete={nameMap.has(selectedCanonical)}
        onSourceChange={setSelectedSource} onApply={value=>void applyMeaning('temporary',value)}
        onDelete={deleteSelectedName} onClose={closeWord} saveLabel="Lưu Name tạm"
        extraSaveActions={[
          {label:`Lưu vào tập "${STV17_NAME_PACK_TITLE}"`,onApply:value=>void applyMeaning('stv17',value)},
          ...(activePack&&!isStv17NamePack(activePack)?[{label:`Lưu vào tập "${activePack.title}"`,onApply:(value:string)=>void applyMeaning('pack',value)}]:[]),
          ...(selectedBookId?[{label:'Lưu vào Album',onApply:(value:string)=>void applyMeaning('album',value)}]:[]),
          {label:'Lưu vào Name chung 2',onApply:value=>void applyMeaning('names2',value)}
        ]}/>}
    </section>
    </div>
  </section>;
}
