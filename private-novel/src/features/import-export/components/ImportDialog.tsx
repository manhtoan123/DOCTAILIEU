import {cleanImportedTitle} from '../services/import-advertising';
import {prepareDocument,importDocument} from '../services/document-convert';
import DocumentPreview from './DocumentPreview';
import {DuplicateEpubStagingError,importEpub,importEpubAnthology} from '../services/epub-import';
import {openEpubPackage,type EpubPackage} from '../services/epub-package';
import {epubSplitLevels,planEpubAnthology,planEpubBooks,type EpubAnthologyBook} from '../services/epub-anthology';
import {useEffect,useMemo,useRef,useState} from 'react';
import Dexie from 'dexie';
import {db,deleteBook} from '../../../core/db';
import {importFiles,throwIfImportAborted} from '../services/importer';
import type {ImportStatus} from '../services/txt-import-progress';
import ImportProgress from './ImportProgress';
import {cleanTitle,formatBytes} from '../../../core/domain';
import {commitAlbumImports,commitMappedAlbumImports,normalizeAlbum} from '../../library/services/albums';
import {readStoredAlbumRegistry} from '../../library/services/album-registry';
import ChapterSplitPreview,{ChapterLimit,validChapterLimit} from './ChapterSplitPreview';
import {Modal,errorText} from '../../../shared/components/common';
import FolderImportDialog from './FolderImportDialog';
import BatchImportDialog from './BatchImportDialog';
import AnthologyImportDialog from './AnthologyImportDialog';
import '../styles/import-dialog.css';

export default function ImportDialog({initialAlbum='',onClose,onDone}:{initialAlbum?:string;onClose:()=>void;onDone:(id:string)=>void}){
  const [folderMode,setFolderMode]=useState(false);
  const [anthologyMode,setAnthologyMode]=useState(false),[anthologyParts,setAnthologyParts]=useState<{files:File[];titles:string[];encoding:string}>();
  const [files,setFiles]=useState<File[]>([]);const isEpub=files.length===1&&/\.epub$/i.test(files[0].name);
  const isDocument=files.length===1&&/\.(pdf|docx)$/i.test(files[0].name);const isLayout=isEpub||isDocument;
  const [autoEpubPlan,setEpubPlan]=useState<EpubAnthologyBook[]>([]),[epubPlanError,setEpubPlanError]=useState('');
  const [epubPackage,setEpubPackage]=useState<EpubPackage>();
  const [epubDepth,setEpubDepth]=useState<number>();
  const [levelPlan,setLevelPlan]=useState<{pkg:EpubPackage;depth:number;books:EpubAnthologyBook[];error?:string}>();
  const chosenLevel=levelPlan?.pkg===epubPackage&&levelPlan?.depth===epubDepth?levelPlan:undefined;
  const epubPlan=epubDepth===undefined?autoEpubPlan:chosenLevel?.books??[];
  const [singleEpubPlan,setSingleEpubPlan]=useState<EpubAnthologyBook[]>([]);
  const [splitEpub,setSplitEpub]=useState(false),[epubBookIndex,setEpubBookIndex]=useState(0);
  const epubFile=isEpub?files[0]:undefined;
  const [prepared,setPrepared]=useState<File>();
  const [title,setTitle]=useState('');const autoTitle=useRef<string|undefined>(undefined);
  const [paste,setPaste]=useState('');
  const [pasteExpanded,setPasteExpanded]=useState(false);
  const [encoding,setEncoding]=useState('auto');
  const [pattern,setPattern]=useState('');
  const [effectiveMaxChars,setMaxChars]=useState(0);
  const [previewValid,setPreviewValid]=useState(false);
  const previewFiles=useMemo(()=>files.length?files:paste.trim()?[new File([paste],`${title||'Truyện mới'}.txt`)]:[],[files,paste,title]);
  const [album,setAlbum]=useState(initialAlbum||'');
  const [albumList,setAlbumList]=useState<string[]>([]);
  const [status,setStatus]=useState<ImportStatus>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [stagedDuplicates,setStagedDuplicates]=useState<string[]>([]);
  const abort=useRef<AbortController|undefined>(undefined);
  const mounted=useRef(true);

  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;abort.current?.abort();};},[]);
  useEffect(()=>{
    void readStoredAlbumRegistry().then(async reg=>{
      const fromReg=reg?.albums.map(a=>a.name)||[];
      const books=await db.books.toArray().catch(()=>[]);
      const fromBooks=books.map(b=>b.album).filter((a):a is string=>!!a);
      const combined=[...new Set([...fromReg,...fromBooks])].sort((a,b)=>a.localeCompare(b,'vi'));
      if(mounted.current)setAlbumList(combined);
    }).catch(()=>{});
  },[]);

  useEffect(()=>{
    setEpubPackage(undefined);setSingleEpubPlan([]);setEpubPlan([]);setEpubPlanError('');setSplitEpub(false);setEpubDepth(undefined);setEpubBookIndex(0);
    if(!epubFile)return;
    const controller=new AbortController();
    void openEpubPackage(epubFile,controller.signal).then(async pkg=>{
      const plan=await planEpubBooks(pkg,controller.signal);
      const single=plan.some(book=>book.groupTitle)?await planEpubBooks(pkg,controller.signal,false):plan;
      if(controller.signal.aborted)return;
      setEpubPackage(pkg);setEpubPlan(plan);setSingleEpubPlan(single);
    }).catch(cause=>{if(!controller.signal.aborted)setEpubPlanError(errorText(cause));});
    return()=>controller.abort();
  },[epubFile]);

  useEffect(()=>{
    if(!epubPackage||epubDepth===undefined)return;
    const controller=new AbortController();
    void planEpubAnthology(epubPackage,controller.signal,epubDepth).then(books=>{
      if(!controller.signal.aborted)setLevelPlan({pkg:epubPackage,depth:epubDepth,books});
    }).catch(cause=>{
      if(!controller.signal.aborted)setLevelPlan({pkg:epubPackage,depth:epubDepth,books:[],error:errorText(cause)});
    });
    return()=>controller.abort();
  },[epubPackage,epubDepth]);
  const splitLevels=useMemo(()=>epubPackage?epubSplitLevels(epubPackage):[],[epubPackage]);

  function choose(input:File[]){
    setPrepared(undefined);setStagedDuplicates([]);
    if(input.some(file=>!/\.(txt|epub|pdf|docx)$/i.test(file.name))){
      setFiles([]);
      setError('Chọn TXT, EPUB, PDF hoặc DOCX.');
      return;
    }
    setFiles(input);
    if(input.length===1&&(!title||title===autoTitle.current)){
      const next=cleanImportedTitle(cleanTitle(input[0].name));
      autoTitle.current=next;
      setTitle(next);
    }
    setError(input.length?'':'Chọn TXT, EPUB, PDF hoặc DOCX. Mỗi file là một truyện.');
  }

  async function run(){
    if(abort.current)return;
    setError('');setStagedDuplicates([]);setStatus(undefined);setBusy(true);const controller=new AbortController();abort.current=controller;
    let staged:string[]=[];let committed=false;
    try{
      const destination=normalizeAlbum(album);
      if(splitEpub&&!destination)throw Error('Chọn hoặc nhập Album cho tuyển tập EPUB.');
      const storyAlbums=splitEpub?epubPlan.map(book=>normalizeAlbum(book.groupTitle?`${destination}/${book.groupTitle.replaceAll('/','／')}`:destination!)!):[];
      if(!isLayout&&!validChapterLimit(effectiveMaxChars))throw new Error('Giới hạn chương không hợp lệ.');
      const selected=files.length?files:[new File([paste],`${title||'Truyện mới'}.txt`,{type:'text/plain'})];
      if(isDocument&&!prepared){const next=await prepareDocument(selected[0],controller.signal,setStatus);throwIfImportAborted(controller.signal);if(mounted.current)setPrepared(next);return;}
      staged=splitEpub&&epubFile?await importEpubAnthology(epubFile,setStatus,controller.signal,epubDepth):[(isDocument?await importDocument(selected[0],prepared!,title,setStatus,controller.signal):isEpub?await importEpub(selected[0],title,setStatus,controller.signal):await importFiles(selected,title,files.length?encoding:'utf-8',pattern,true,setStatus,controller.signal,{maxChars:effectiveMaxChars})).id];
      throwIfImportAborted(controller.signal);
      if(mounted.current)setStatus({message:'Đang lưu truyện…',percent:99});
      // Keep cancellation live through the atomic publication boundary.
      let rejectCancellation!:(reason:Error)=>void;
      const cancellation=new Promise<never>((_,reject)=>{rejectCancellation=reject;});
      const publication=db.transaction('rw',[db.books,db.importJobs],async()=>{
        const transaction=Dexie.currentTransaction!;const cancel=()=>transaction.abort();
        controller.signal.addEventListener('abort',cancel,{once:true});
        const detach=()=>controller.signal.removeEventListener('abort',cancel);
        transaction.on('complete',detach);transaction.on('abort',()=>{detach();if(controller.signal.aborted)rejectCancellation(new Error('Đã hủy nhập.'));});
        throwIfImportAborted(controller.signal);
        if(splitEpub)await commitMappedAlbumImports(staged.map((id,index)=>({id,album:storyAlbums[index]})));
        else await commitAlbumImports(staged,destination??'');
        throwIfImportAborted(controller.signal);
      });
      await Promise.race([publication,cancellation]);
      committed=true;if(mounted.current)onDone(staged[0]);
    }catch(e){
      let message=errorText(e);
      if(staged.length&&!committed){
        const cleanup=await Promise.allSettled(staged.map(id=>deleteBook(id)));
        if(cleanup.some(result=>result.status==='rejected'))message+=' Không xóa được bản tạm; mở Cài đặt → Thông tin để xử lý bản nhập chưa hoàn tất.';
      }
      if(mounted.current){
        setStagedDuplicates(e instanceof DuplicateEpubStagingError?e.bookIds:[]);
        setError(message);
      }
    }finally{abort.current=undefined;if(mounted.current)setBusy(false);}
  }

  async function clearStagedDuplicates(){
    if(!stagedDuplicates.length||busy)return;
    setBusy(true);
    try{
      for(const id of stagedDuplicates){
        await deleteBook(id,book=>{if(book&&book.status!=='staging')throw Error('Chỉ xóa được bản tạm chưa hoàn tất.');});
      }
      if(mounted.current){setStagedDuplicates([]);setError('');}
    }catch(cause){
      if(mounted.current)setError(errorText(cause));
    }finally{
      if(mounted.current)setBusy(false);
    }
  }

  function close(){if(abort.current){abort.current.abort();return;}onClose();}
  const selectedEpubBook=splitEpub?epubPlan[epubBookIndex]:undefined;
  const previewSections=useMemo(()=>{
    const chapters=selectedEpubBook?.chapters??singleEpubPlan.flatMap(book=>book.chapters);
    return chapters.flatMap(chapter=>chapter.sections.filter(section=>!section.hiddenInPreview).map((section,index)=>({...section,title:index?section.title:chapter.title})));
  },[selectedEpubBook,singleEpubPlan]);
  const epubStoryOptions=epubPlan.map((book,index)=><option key={index} value={index}>{index+1}. {book.title} · {book.chapterCount} chương</option>);
  const epubGroups=new Map<string,typeof epubStoryOptions>();
  for(const [index,book] of epubPlan.entries()){
    const name=book.groupTitle??'';
    const options=epubGroups.get(name)??[];
    options.push(epubStoryOptions[index]);epubGroups.set(name,options);
  }
  if(folderMode)return <FolderImportDialog initialAlbum={album} onClose={onClose} onDone={onDone}/>;
  if(anthologyParts)return <BatchImportDialog files={anthologyParts.files} bookTitles={anthologyParts.titles} fixedEncoding={anthologyParts.encoding} sourceNote="Các file dưới đây là những phần tách từ tuyển tập, giữ nguyên byte nguồn; từng phần được lưu riêng theo truyện." encoding={anthologyParts.encoding} pattern={pattern} initialAlbum={album} initialMaxChars={effectiveMaxChars} onClose={onClose} onDone={onDone}/>;
  if(anthologyMode&&files.length===1)return <AnthologyImportDialog file={files[0]} encoding={encoding} onBack={()=>setAnthologyMode(false)} onPrepared={(files,titles,encoding)=>setAnthologyParts({files,titles,encoding})}/>;
  if(files.length>1)return <BatchImportDialog files={files} encoding={encoding} pattern={pattern} initialAlbum={album} initialMaxChars={effectiveMaxChars} onClose={onClose} onDone={onDone}/>;

  return <Modal title="Thêm truyện" onClose={()=>void close()} wide className="import-dialog">
   <div className="import-dialog-body">
    {error&&<div className="notice error" role="alert"><p style={{margin:0}}>{error}</p>{stagedDuplicates.length>0&&<button type="button" style={{marginTop:'8px'}} disabled={busy} onClick={()=>void clearStagedDuplicates()}>Xóa bản tạm này</button>}</div>}
    <div className="import-source-card" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!busy)choose([...e.dataTransfer.files]);}}>
      {files.length>0&&<strong>{files[0].name}</strong>}
      <div className="import-source-actions">
        <label className="import-file-picker"><span>{files.length?'Đổi file':'Chọn file'}</span><input type="file" aria-describedby={files.length?undefined:'import-formats'} accept=".txt,.epub,.pdf,.docx" multiple disabled={busy} onChange={e=>choose(Array.from(e.target.files||[]))}/></label>
        {files.length>0&&<button disabled={busy} onClick={()=>{setFiles([]);setPrepared(undefined);setStagedDuplicates([]);if(title===autoTitle.current){autoTitle.current=undefined;setTitle('');}}}>Bỏ chọn</button>}
        {!busy&&<button onClick={()=>setFolderMode(true)}>Nhập folder truyện</button>}
      </div>
      {!files.length&&<p id="import-formats">TXT, EPUB, PDF, DOCX</p>}
    </div>
    <div className="import-book-fields">
     {!splitEpub&&<label>Tên truyện<input value={title} onChange={e=>{autoTitle.current=undefined;setTitle(e.target.value);}} maxLength={300} placeholder="Tự điền theo tên file" disabled={busy}/></label>}
     <label>{splitEpub?'Album đích':'Album (không bắt buộc)'}
      <input
        list="album-list-options"
        value={album}
        onChange={e => setAlbum(e.target.value)}
        maxLength={120}
        disabled={busy}
        placeholder="Chọn hoặc nhập tên Album..."
      />
      <datalist id="album-list-options">
        {albumList.map(a => <option key={a} value={a}/>)}
        {initialAlbum && !albumList.includes(initialAlbum) && <option value={initialAlbum}/>}
      </datalist>
     </label>
    </div>
    {!files.length&&<details className="import-disclosure import-paste" open={pasteExpanded} onToggle={event=>setPasteExpanded(event.currentTarget.open)}><summary>Dán nội dung truyện</summary><label>Hoặc dán nội dung<textarea value={paste} onChange={e=>setPaste(e.target.value)} rows={4} placeholder="Chương 1…" disabled={busy}/></label></details>}

    {!isLayout&&<><details className="import-disclosure"><summary>Cách đọc TXT</summary><div className="import-options-body">
      <label>Encoding
        <select value={encoding} onChange={e=>setEncoding(e.target.value)} disabled={busy}>
          <option value="auto">Tự nhận diện theo file</option>
          <option value="utf-8">UTF-8 (thường dùng)</option>
          <option value="gb18030">GB18030 / GBK (tiếng Trung)</option>
          <option value="utf-16le">UTF-16 LE</option>
          <option value="utf-16be">UTF-16 BE</option>
        </select>
      </label>
      <ChapterLimit value={effectiveMaxChars} onChange={setMaxChars} disabled={busy}/>
    <details className="import-regex-options">
      <summary>Regex nhận diện tùy chỉnh</summary>
      <input aria-label="Regex nhận diện chương" value={pattern} onChange={e=>setPattern(e.target.value)} disabled={busy} placeholder="Ví dụ: ^第[0-9一二三十百]+章"/>
      <small className="muted">Hỗ trợ Lookbehind (?&lt;=...), (?&lt;!...) xuyên dòng/giữa dòng và cờ /pattern/imsv (mặc định imu, tự hỗ trợ cờ v).</small>
    </details>
    </div></details>

    <ChapterSplitPreview files={previewFiles} encoding={files.length?encoding:'utf-8'} pattern={pattern} maxChars={effectiveMaxChars} onValidity={setPreviewValid}/></>}
    {!isLayout&&files.length===1&&<button className="import-anthology" disabled={busy} onClick={()=>setAnthologyMode(true)}>Tách tuyển tập thành nhiều truyện</button>}

    {isDocument&&<p className="notice">PDF cần có lớp chữ. Kiểm tra thứ tự đoạn văn trong bản xem trước nếu trang có nhiều cột.</p>}
    {epubPlanError&&<p className="notice" role="status">Không mở được EPUB để kiểm tra mục lục: {epubPlanError}</p>}
    {epubPlan[0]?.warning&&<p className="notice" role="status">{epubPlan[0].warning}</p>}
    {epubPlan.some(book=>book.sections.some(section=>section.mergeWithNext))&&<p className="notice" role="status">Trang tiêu đề sẽ được ghép vào đầu chương 1 của truyện tương ứng.</p>}
    {isEpub&&!epubPackage&&!epubPlanError&&<p className="import-storage-note" role="status">Đang đọc mục lục EPUB…</p>}
    {selectedEpubBook&&<div className="epub-story-settings">
      <label>Truyện xem trước<select value={epubBookIndex} disabled={busy} onChange={event=>setEpubBookIndex(Number(event.target.value))}>
        {[...epubGroups].map(([group,options])=>group?<optgroup key={group} label={group}>{options}</optgroup>:options)}
      </select></label>
      <p className="import-storage-note">File gốc dùng chung · {formatBytes(epubFile?.size??0)}</p>
    </div>}
    {(epubFile&&epubPackage?.blob===epubFile||prepared)&&<DocumentPreview key={splitEpub?`${epubDepth??'auto'}:${epubBookIndex}`:'whole'} file={epubFile??prepared!} epubPackage={epubPackage} sections={epubFile?previewSections:undefined} coverSections={selectedEpubBook?.sections}/>}
    {isEpub&&(autoEpubPlan.length>1||splitLevels.length>0)&&<>
      {!splitEpub?<button type="button" className="import-anthology" disabled={busy} onClick={()=>{setEpubDepth(autoEpubPlan.length>1?undefined:splitLevels[0].depth);setEpubBookIndex(0);setSplitEpub(true);}}>Tách EPUB thành nhiều truyện</button>:
        <div className="epub-story-settings">
          <label>Tách EPUB theo<select value={epubDepth??'auto'} disabled={busy} onChange={event=>{setEpubDepth(event.target.value==='auto'?undefined:Number(event.target.value));setEpubBookIndex(0);}}>
            {autoEpubPlan.length>1&&<option value="auto">Tự nhận diện · {autoEpubPlan.length} truyện</option>}
            {splitLevels.map(({depth,markerCount})=><option key={depth} value={depth}>Cấp {depth} · {markerCount} mốc mục lục</option>)}
          </select></label>
          {epubDepth!==undefined&&!chosenLevel&&<p role="status">Đang kiểm tra cấp mục lục…</p>}
          {chosenLevel?.error&&<p className="notice error" role="alert">{chosenLevel.error}</p>}
          <button type="button" className="import-anthology" disabled={busy} onClick={()=>{setSplitEpub(false);setEpubDepth(undefined);}}>Quay lại nhập nguyên cuốn</button>
        </div>}
    </>}
   </div>
    <footer>
     {busy&&<ImportProgress status={status}/>}
     {(files.length>0||!!paste.trim())&&<p className="import-storage-note">Truyện tự đồng bộ nếu đã cấu hình kho chung.</p>}
     <div className="import-submit-actions">
      <button onClick={()=>void close()}>{busy?'Hủy xử lý':'Đóng'}</button>
      <button className="primary" disabled={busy||(isEpub&&epubPackage?.blob!==epubFile)||(splitEpub&&(!album.trim()||epubPlan.length<2))||(!isLayout&&(!previewValid||!validChapterLimit(effectiveMaxChars)))||(!files.length&&!paste.trim())} onClick={()=>void run()}>
        {busy?'Đang xử lý…':isDocument&&!prepared?'Xem trước tài liệu':splitEpub?`Nhập ${epubPlan.length} truyện`:'Nhập truyện'}
      </button>
     </div>
    </footer>
  </Modal>;
}
