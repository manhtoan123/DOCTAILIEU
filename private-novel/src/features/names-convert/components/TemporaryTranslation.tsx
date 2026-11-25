import {LibrarySearchSelect} from '../../library/components/LibrarySearchSelect';
import {useEffect,useMemo,useRef,useState,type CSSProperties,type MouseEvent} from 'react';
import {useLiveQuery} from 'dexie-react-hooks';
import {defaults,paragraphRanges,type NameEntry,type ReaderSettings} from '../../../core/domain';
import {db} from '../../../core/db';
import {errorText} from '../../../shared/components/common';
import {NavigationLink} from '../../../shared/components/NavigationLink';
import {download} from '../../import-export/services/backup';
import {applyReaderWordEdits,expandReaderSelection,type ReaderWordEdit} from '../../reader/services/reader-word-edit';
import {installDefaultDictionaries} from '../../sync-cloud/services/cloud-dictionaries';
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
import {mergeEntriesIntoNameDraft} from '../services/name-packs';
import {filterPrivateScopeNames,readCommonNameValueMap,readNameScope,saveScopedBookNames} from '../services/scoped-names';
import {saveCommonNames2} from '../services/common-names';
import {nameAlbumRoot} from '../services/album-name-schema';
import '../styles/temporary-translation.css';

const maxText=1_000_000;
const maxNames=256_000;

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

export default function TemporaryTranslation({onDictionary}:{onDictionary:()=>void}){
  const backend=useConvertBackend();
  const books=useLiveQuery(()=>db.books.toArray());
  const [selectedBookId,setSelectedBookId]=useState('');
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

  const [source,setSource]=useState(''),[nameDraft,setNameDraft]=useState('');
  const [tokens,setTokens]=useState<Token[]>(),[edits,setEdits]=useState<ReaderWordEdit[]>([]);
  const [selected,setSelected]=useState<Token>(),[selectedSource,setSelectedSource]=useState(''),[meaning,setMeaning]=useState('');
  const [wordLookup,setWordLookup]=useState<LanguageLookup>({meanings:[],hanviet:''}),[lookupBusy,setLookupBusy]=useState(false),[lookupError,setLookupError]=useState('');
  const [busy,setBusy]=useState<'convert'|'file'>(),[status,setStatus]=useState(''),[error,setError]=useState('');
  const [discoveryOpen,setDiscoveryOpen]=useState(false),[sourceVersion,setSourceVersion]=useState(0);
  const [discoveryBaseline,setDiscoveryBaseline]=useState<NameEntry[]>([]);
  const lookupRun=useRef(0),nameMap=useMemo(()=>temporaryNameMap(nameDraft),[nameDraft]);
  const aiControl=useRef<AiPartsControl>({throttled:false,waitUntil:0});
  const alive=useRef(true),sourceVersionRef=useRef(0);
  sourceVersionRef.current=sourceVersion;
  const savedSettings=useLiveQuery(()=>db.settings.get('reader'));
  const savedAiSettings=useLiveQuery(()=>db.settings.get(AI_COMMON_SETTINGS_KEY));
  const savedWordLookup=useLiveQuery(()=>db.settings.get(WORD_LOOKUP_SETTINGS_KEY));
  const wordLookupSettings=useMemo(()=>normalizeWordLookupSettings(savedWordLookup?.value),[savedWordLookup]);
  const defaultAiModel=useMemo(()=>automaticAiSettings(savedAiSettings?.value).model||DEFAULT_AI_MODEL,[savedAiSettings]);
  const settings={...defaults,...savedSettings?.value as Partial<ReaderSettings>};
  const inputs=useRef<HTMLDetailsElement>(null), preview=useRef<HTMLElement>(null);
  const [editor,setEditor]=useState(false);
  const [anchor,setAnchor]=useState({left:20,top:20,right:20,bottom:20});
  const wordElement=useRef<HTMLButtonElement>(null);
  const display=useMemo(()=>tokens?(edits.length?applyReaderWordEdits(source,tokens,edits):tokens):undefined,[source,tokens,edits]);
  const output=useMemo(()=>display?.map(token=>token.targetText).join('')??'',[display]);
  const paragraphs=useMemo(()=>paragraphRanges(output),[output]);
  const blocks=useMemo(()=>readerTokenBlocks(display??[]),[display]);

  useEffect(()=>{
    alive.current=true;
    return ()=>{alive.current=false;};
  },[]);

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

  function changeSource(value:string){
    const nextVersion=sourceVersionRef.current+1;
    sourceVersionRef.current=nextVersion;
    setSourceVersion(nextVersion);
    setDiscoveryOpen(false);
    setSource(value);setTokens(undefined);setEdits([]);setSelected(undefined);setStatus('');setError('');
  }
  async function importFile(file:File,kind:'source'|'names'){
    setBusy('file');setError('');setStatus('');
    try{
      const limit=kind==='source'?maxText:maxNames;
      if(file.size>limit*4)throw new Error('Tệp TXT vượt dung lượng của ô nhập.');
      const value=(await file.text()).replace(/^\uFEFF/,'');
      if(value.length>limit)throw new Error(`Tệp TXT vượt ${limit.toLocaleString('vi-VN')} ký tự.`);
      if(kind==='source')changeSource(value);
      else setNameDraft(value);
      setStatus(`Đã mở ${file.name}.`);
    }catch(err){setError(errorText(err));}
    finally{setBusy(undefined);}
  }
  async function translate(draft=nameDraft,scroll=false){
    if(busy||!source.trim()||backend==='unset')return;
    const versionAtStart=sourceVersionRef.current;
    setBusy('convert');setStatus('');setError('');
    try{
      const names=temporaryNames(draft);
      if(selectedBookId){
        const scope=await readNameScope(selectedBookId);
        const existingKeys=new Set(names.map(n=>n.key));
        for(const sn of scope.rows){
          if(!existingKeys.has(sn.key))names.push({key:sn.key,value:sn.value});
        }
      }
      if(backend==='local'){
        const dictCount=await db.dictionaries.count();
        if(dictCount===0){
          setStatus('Đang tải từ điển mặc định…');
          await installDefaultDictionaries(msg=>setStatus(msg)).catch(()=>{});
        }
      }
      const result=await convertTemporary(source,names,{
        mode:'vietphrase',
        multipleMeanings:false,
        standardizePunctuation:true,
        capitalize:true,
      });
      if(!alive.current||sourceVersionRef.current!==versionAtStart)return;
      setTokens(result);setEdits([]);setSelected(undefined);
      setStatus('Đã Convert.');
      if(scroll){
        if(inputs.current)inputs.current.open=false;
        requestAnimationFrame(()=>preview.current?.scrollIntoView({block:'start'}));
      }
    }catch(err){
      if(alive.current&&sourceVersionRef.current===versionAtStart)setError(errorText(err));
    }
    finally{if(alive.current)setBusy(undefined);}
  }
  async function copy(){
    try{await navigator.clipboard.writeText(output);setStatus('Đã sao chép bản Convert.');setError('');}
    catch(err){setError(errorText(err));}
  }
  function openNameEditor(token:Token){
    const key=token.source.trim(),saved=nameMap.get(key);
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

  async function applyMeaning(dest:'temporary'|'album'|'names2'|'inplace',input=meaning){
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
    if(dest==='album'){
      if(!selectedBookId){setError('Hãy chọn Album / truyện ở trên trước khi lưu vào Album.');return;}
      setBusy('convert');
      try{
        const book=books?.find(b=>b.id===selectedBookId);
        const album=nameAlbumRoot(book?.album);
        await saveScopedBookNames(selectedBookId,`$${key}=${value}`,album??null);
        setSelected(undefined);
        setStatus(`Đã lưu $${key}=${value} vào Album.`);
        void translate(nameDraft);
      }catch(err){setError(errorText(err));}
      finally{setBusy(undefined);}
      return;
    }
    if(dest==='names2'){
      setBusy('convert');
      try{
        await saveCommonNames2(`$${key}=${value}`);
        setSelected(undefined);
        setStatus(`Đã lưu $${key}=${value} vào Name chung 2.`);
        void translate(nameDraft);
      }catch(err){setError(errorText(err));}
      finally{setBusy(undefined);}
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
    if(!source.trim()||busy==='file')return;
    const versionAtStart=sourceVersionRef.current;
    const baseline:NameEntry[]=[];
    const seen=new Set<string>();
    for(const [key,value]of nameMap){
      const clean=canonicalNameKey(key);
      if(!clean||seen.has(clean))continue;
      seen.add(clean);
      baseline.push({id:'temp:'+clean,bookId:'temporary-translation',key:clean,value});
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

  return <section className="temporary-translation" aria-labelledby="temporary-title">
    <h1 id="temporary-title">Dịch tạm</h1>
    <p className="muted">Văn bản và Name tạm được giữ trong trang đến khi bạn rời trang hoặc tải lại.</p>
    {backend==='unset'&&<p className="ui-note">Hãy chọn đích Convert trong <NavigationLink href="/settings/dictionary" onNavigate={onDictionary}>Cài đặt → Từ điển</NavigationLink>.</p>}
    <form onSubmit={event=>{event.preventDefault();void translate(nameDraft,true);}}>
      <details className="temporary-inputs" ref={inputs} open>
        <summary>Văn bản và tùy chọn dịch</summary>
      {books&&books.length>0&&<div className="temporary-options">
        <div className="temporary-book-option">
          <LibrarySearchSelect label="Áp dụng Name riêng:" value={selectedBookId} disabled={!!busy} onChange={setSelectedBookId}
            options={[{value:'',label:'(Không nạp Name riêng)',always:true},
              ...[...albumGroups.values()].sort((a,b)=>a.label.localeCompare(b.label,'vi')).map(g=>({
                value:g.id,label:g.label+(g.isAlbum?` · ${g.count} truyện`:''),keywords:g.keywords.join(' '),
              }))]}/>
          {selectedBookId&&<button type="button" disabled={!!busy} onClick={()=>void loadBookNamesIntoDraft()}>Nạp vào ô Name tạm</button>}
        </div>
      </div>}
      <div className="temporary-columns">
        <div className="panel temporary-panel">
          <label htmlFor="temporary-source">Văn bản gốc</label>
          <textarea id="temporary-source" value={source} maxLength={maxText} disabled={!!busy} onChange={event=>changeSource(event.target.value)} placeholder="Dán văn bản tiếng Trung"/>
          <div className="temporary-actions">
            <button type="submit" className="primary" disabled={!!busy||backend==='unset'||!source.trim()}>Dịch</button>
            {fileInput('source','Mở TXT')}
            <button type="button" disabled={!!busy||!source} onClick={()=>changeSource('')}>Xóa văn bản</button>
          </div>
        </div>
        <section className="panel temporary-panel temporary-names" aria-labelledby="temporary-names-title">
          <h2 id="temporary-names-title">Name tạm</h2>
          <textarea aria-label="Danh sách Name tạm" value={nameDraft} maxLength={maxNames} disabled={!!busy} placeholder="$张三=Trương Tam" onChange={event=>setNameDraft(event.target.value)}/>
          <div className="temporary-actions">
            <button type="button" className="primary" disabled={!source.trim()||!!busy||backend==='unset'} onClick={()=>void translate()}>Áp dụng Name</button>
            {fileInput('names','Mở file Name')}
            <button type="button" disabled={!nameDraft||!!busy} onClick={()=>exportText(nameDraft,'name-tam.txt')}>Tải file Name</button>
            <button type="button" disabled={!nameDraft||!!busy} onClick={()=>setNameDraft('')}>Xóa Name tạm</button>
          </div>
        </section>
      </div>
      </details>
    </form>
    <section ref={preview} className={`reader theme-${settings.theme} temporary-preview`} aria-label="Đọc thử" style={{
      ...(settings.background?{'--paper':settings.background}:{}),
      ...(settings.textColor?{'--ink':settings.textColor}:{})
    } as CSSProperties}>
      <div className="temporary-preview-tools">
        <div className="temporary-actions temporary-preview-actions">
          <button type="button" disabled={!output||!!busy} onClick={()=>void copy()}>Sao chép</button>
          <button type="button" disabled={!output||!!busy} onClick={()=>exportText(output,'ban-convert.txt')}>Tải bản Convert TXT</button>
          <button type="button" className="temporary-discover-btn" disabled={!source.trim()||busy==='file'} onClick={()=>void openNameDiscovery()}>Tìm và dịch Name</button>
        </div>
        {(busy||status)&&<p role="status">{busy==='convert'?'Đang Convert…':busy==='file'?'Đang đọc tệp…':status}</p>}
        {error&&!selected&&<p role="alert">{error}</p>}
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
      <ReaderProse settings={settings}>
        <h1>Chương đọc thử</h1>
        {tokens?<ReaderParagraphs paragraphs={paragraphs} blocks={blocks} chapterKey="temporary" mode="convert"
          readerClick={clickWord} selected={selected} waitingForConvert={!!busy} imageMatches={[]} highlightColor={settings.highlightColor}/>:
          !busy&&<p>Dán văn bản tiếng Trung và bấm Dịch để đọc thử.</p>}
      </ReaderProse>
      {selected&&!editor&&<WordPopup source={selectedSource} hanviet={wordLookup.hanviet} meanings={wordLookup.meanings}
        translated={selected.targetText.trim()} custom={meaning} loading={lookupBusy} busy={!!busy} error={lookupError||error}
        anchor={anchor} canExpandLeft={selected.sourceStart>0} canExpandRight={selected.sourceEnd<source.length} canSelectRange
        onSourceChange={setSelectedSource} onCustomChange={setMeaning} onExpand={expandSelected}
        onApply={(value,persistent)=>void applyMeaning(persistent?'temporary':'inplace',value)}
        onClose={closeWord} onManage={()=>{closeWord();if(inputs.current){inputs.current.open=true;inputs.current.querySelector('textarea[aria-label="Danh sách Name tạm"]')?.scrollIntoView({block:'center'});}}}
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
        meanings={wordLookup.meanings} stored={nameMap.has(canonicalNameKey(selectedSource))?[nameMap.get(canonicalNameKey(selectedSource))!]:[]}
        loading={lookupBusy} busy={!!busy} error={lookupError||error} canDelete={nameMap.has(canonicalNameKey(selectedSource))}
        onSourceChange={setSelectedSource} onApply={value=>void applyMeaning('temporary',value)}
        onDelete={deleteSelectedName} onClose={closeWord} saveLabel="Lưu Name tạm"
        extraSaveActions={[
          ...(selectedBookId?[{label:'Lưu vào Album',onApply:(value:string)=>void applyMeaning('album',value)}]:[]),
          {label:'Lưu vào Name chung 2',onApply:value=>void applyMeaning('names2',value)}
        ]}/>}
    </section>
  </section>;
}
