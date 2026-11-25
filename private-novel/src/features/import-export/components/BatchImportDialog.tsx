import {useEffect,useMemo,useRef,useState} from 'react';
import Dexie from 'dexie';
import {db,deleteBook} from '../../../core/db';
import {batchBookTitle,prepareBatchFiles,prepareBatchDocuments} from '../services/batch-import';
import DocumentPreview from './DocumentPreview';
import {commitAlbumImports,normalizeAlbum} from '../../library/services/albums';
import {throwIfImportAborted} from '../services/importer';
import type {ImportStatus} from '../services/txt-import-progress';
import ImportProgress from './ImportProgress';
import ChapterSplitPreview,{validChapterLimit} from './ChapterSplitPreview';
import {ConvertedTitle} from '../../names-convert/components/ConvertedTitle';
import {Modal,errorText} from '../../../shared/components/common';

export default function BatchImportDialog({
  files,
  encoding,
  pattern,
  initialAlbum,
  initialMaxChars = 0,bookTitles,fixedEncoding,sourceNote,
  onClose,
  onDone
}:{
  files:File[];
  encoding:string;
  pattern:string;
  initialAlbum:string;
  initialMaxChars?:number;
  bookTitles?:string[];fixedEncoding?:string;sourceNote?:string;
  onClose:()=>void;
  onDone:(id:string)=>void;
}){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [status,setStatus]=useState<ImportStatus>();
  const documents=useMemo(()=>files.filter(file=>/\.(pdf|docx)$/i.test(file.name)),[files]);
  const txtFiles=useMemo(()=>files.filter(file=>/\.txt$/i.test(file.name)),[files]),hasTxt=!!txtFiles.length;
  const [previewValid,setPreviewValid]=useState(false);
  const [prepared,setPrepared]=useState<Map<File,File>>(),[previewIndex,setPreviewIndex]=useState(0);
  const selectedEncoding=fixedEncoding??(encoding||'auto');
  const [selectedPattern,setPattern]=useState(pattern);
  const effectiveMaxChars=validChapterLimit(initialMaxChars)?initialMaxChars:0;
  const album=initialAlbum||'';
  const abort=useRef<AbortController|undefined>(undefined);
  const mounted=useRef(true);

  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;abort.current?.abort();};},[]);

  async function run(){
    if(abort.current)return;
    setBusy(true);setError('');setStatus(undefined);const controller=new AbortController();abort.current=controller;
    let ids:string[]=[];let committed=false;
    try{
      normalizeAlbum(album);
      if(hasTxt&&!validChapterLimit(effectiveMaxChars))throw new Error('Giới hạn chương không hợp lệ.');
      if(documents.length&&!prepared){const next=await prepareBatchDocuments(files,setStatus,controller.signal);throwIfImportAborted(controller.signal);if(mounted.current)setPrepared(next);return;}
      if(hasTxt&&!previewValid)throw new Error('Chờ xem trước TXT hoàn tất trước khi nhập.');
      const result=await prepareBatchFiles(files,selectedEncoding,selectedPattern,true,setStatus,controller.signal,effectiveMaxChars,bookTitles,prepared);
      ids=result.ids;throwIfImportAborted(controller.signal);
      if(mounted.current)setStatus({message:'Đang lưu các truyện…',percent:99});
      let rejectCancellation!:(reason:Error)=>void;
      const cancellation=new Promise<never>((_,reject)=>{rejectCancellation=reject;});
      const publication=db.transaction('rw',[db.books,db.importJobs],async()=>{
        const transaction=Dexie.currentTransaction!;const cancel=()=>transaction.abort();
        controller.signal.addEventListener('abort',cancel,{once:true});
        const detach=()=>controller.signal.removeEventListener('abort',cancel);
        transaction.on('complete',detach);transaction.on('abort',()=>{detach();if(controller.signal.aborted)rejectCancellation(new Error('Đã hủy nhập.'));});
        throwIfImportAborted(controller.signal);
        await commitAlbumImports(ids,album);throwIfImportAborted(controller.signal);
      });
      await Promise.race([publication,cancellation]);
      committed=true;if(mounted.current)onDone(ids[0]);
    }catch(e){
      let message=errorText(e);
      const cleanup=committed?[]:await Promise.allSettled(ids.map(id=>deleteBook(id)));
      if(cleanup.some(result=>result.status==='rejected'))message+=' Không xóa được một số bản tạm; mở Cài đặt → Thông tin để xử lý bản nhập chưa hoàn tất.';
      if(mounted.current)setError(message);
    }finally{abort.current=undefined;if(mounted.current)setBusy(false);}
  }

  function close(){if(abort.current){abort.current.abort();return;}onClose();}

  return <Modal title="Nhập nhiều truyện" wide className="batch-import-dialog" onClose={()=>void close()}>
    {sourceNote&&<p className="notice">{sourceNote}</p>}
    {hasTxt&&<label>Regex nhận diện tùy chỉnh (TXT)<input disabled={busy} value={selectedPattern} onChange={event=>{setPreviewValid(false);setPattern(event.target.value);}}/></label>}
    {hasTxt&&<ChapterSplitPreview files={txtFiles} encoding={selectedEncoding} pattern={selectedPattern} maxChars={effectiveMaxChars} onValidity={setPreviewValid}/>}
    <section aria-label="Xem trước nhiều truyện" className="batch-import-preview"><ol>{files.map((file,index)=><li key={index}><ConvertedTitle text={batchBookTitle(file,index,bookTitles)} bookId={`batch-preview:${index}`}/></li>)}</ol></section>
    {!!documents.length&&<p className="notice">PDF/DOCX giữ ảnh và file gốc, chỉ chia theo tiêu đề chương thật. Xem trước cả lô rồi chọn Nhập nhiều truyện; không cần nhập từng file.</p>}
    {prepared&&<><label>Tài liệu xem trước<select aria-label="Tài liệu xem trước" disabled={busy} value={previewIndex} onChange={e=>setPreviewIndex(Number(e.target.value))}>{documents.map((file,i)=><option key={i} value={i}>{file.name}</option>)}</select></label><DocumentPreview key={previewIndex} file={prepared.get(documents[previewIndex])!}/></>}
    <footer>
      {error&&<p className="notice error" role="alert">{error}</p>}
      {busy&&<ImportProgress status={status}/>}
      <button onClick={()=>void close()}>{busy?'Hủy xử lý':'Đóng'}</button>
      <button className="primary" disabled={busy||(hasTxt&&(!validChapterLimit(effectiveMaxChars)||(!previewValid&&(!documents.length||!!prepared))))} onClick={()=>void run()}>{busy?'Đang xử lý…':documents.length&&!prepared?'Xem trước các tài liệu':'Nhập nhiều truyện'}</button>
    </footer>
  </Modal>;
}
