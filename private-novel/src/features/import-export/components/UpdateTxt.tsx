import {useEffect,useMemo,useRef,useState,type DragEvent} from 'react';
import {prepareTxtAppend,commitTxtAppend,discardAppendPreview,appendEligibleChapters,type AppendPreview,type AppendMode} from '../services/chapter-append';
import {textEncodingLabel} from '../services/text-encoding';
import ChapterSplitPreview,{ChapterLimit,validChapterLimit} from './ChapterSplitPreview';
import {ORIGINAL_TXT_DRAG_TYPE,readOriginalTxtForPreview,exportOriginalTxt} from '../services/original-txt-preview';
import {txtProgressFraction,txtPhaseLabel} from '../services/txt-import-progress';
import UpdateTxtPreview from './UpdateTxtPreview';
import '../styles/txt-update.css';
export function UpdateTxt({bookId}:{bookId:string}){
 const [file,setFile]=useState<File>(),[encoding,setEncoding]=useState('auto'),[maxChars,setMaxChars]=useState(0),[pattern,setPattern]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[preview,setPreview]=useState<AppendPreview>();
 const [selected,setSelected]=useState<string[]>([]);
 const fileInput=useRef<HTMLInputElement>(null);
 const [mode,setMode]=useState<AppendMode>('full');
 const [original,setOriginal]=useState<File>();
 const controller=useRef<AbortController|undefined>(undefined),current=useRef<AppendPreview|undefined>(undefined),alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;controller.current?.abort();if(current.current)void discardAppendPreview(current.current);};},[bookId]);
 const clear=async()=>{const previous=current.current;current.current=undefined;if(alive.current)setPreview(undefined);if(previous)await discardAppendPreview(previous);};
 const prepare=async()=>{
  if(!file||busy)return;if(!validChapterLimit(maxChars)){setMessage('Giới hạn phải là số nguyên từ 100 đến 128.000 ký tự hoặc chọn giữ nguyên chương.');return;}const stop=new AbortController();controller.current=stop;setBusy(true);setMessage('Đang đọc và đối chiếu chương…');
  try{await clear();const result=await prepareTxtAppend(bookId,file,encoding,maxChars,pattern,s=>{if(alive.current&&!stop.signal.aborted)setMessage(s.message);},stop.signal,mode);if(!alive.current||stop.signal.aborted){await discardAppendPreview(result);return;}current.current=result;setPreview(result);setSelected(result.match==='exact'?appendEligibleChapters(result).map(c=>c.id):[]);setMessage(result.match==='title'?'Tìm thấy mốc theo tiêu đề nhưng nội dung khác. Hãy xem và tích chọn chương muốn thêm; chưa tích sẵn chương nào.':result.match==='manual'?'Chưa xác định được mốc duy nhất. Danh sách hiển thị từ cuối file; hãy xem và tự tích chọn chương mới. Chương nhận diện trùng đã được khóa.':mode==='full'?'Đã đối chiếu mốc cuối. Chỉ các chương mới dưới đây sẽ được thêm.':'File chỉ có chương mới: kiểm tra tiêu đề và thứ tự dưới đây trước khi thêm vào cuối truyện.');}
  catch(error){if(alive.current)setMessage(stop.signal.aborted?'Đã hủy; truyện được giữ nguyên.':error instanceof Error?error.message:'Không thể kiểm tra file.');}
  finally{if(alive.current)setBusy(false);}
 };
 const commit=async()=>{const candidate=current.current;if(!candidate||busy||!selected.length)return;const stop=new AbortController();controller.current=stop;setBusy(true);
  try{const count=await commitTxtAppend(candidate,stop.signal,selected);current.current=undefined;if(alive.current){setPreview(undefined);setSelected([]);setFile(undefined);if(fileInput.current)fileInput.current.value='';setMessage(`Đã thêm ${count.toLocaleString('vi-VN')} chương mới. Tiến độ đọc và bản dịch cũ được giữ.`);}}
  catch(error){if(alive.current)setMessage(stop.signal.aborted?'Đã hủy; truyện được giữ nguyên.':error instanceof Error?error.message:'Chưa cập nhật được chương.');}
  finally{if(alive.current)setBusy(false);}
 };
 const eligible=preview?appendEligibleChapters(preview):[];
 const step=preview?2:file?1:0;
 const acceptsOriginal=(event:DragEvent)=>!busy&&!preview&&!original&&event.dataTransfer.types.includes(ORIGINAL_TXT_DRAG_TYPE);
 async function dropOriginal(event:DragEvent<HTMLDetailsElement>){
  if(!event.dataTransfer.types.includes(ORIGINAL_TXT_DRAG_TYPE))return;
  event.preventDefault();
  if(!acceptsOriginal(event))return;
  const [dragBookId,sourceId,extra]=event.dataTransfer.getData(ORIGINAL_TXT_DRAG_TYPE).split(':');
  if(dragBookId!==bookId||!sourceId||extra!==undefined)return;
  event.currentTarget.open=true;
  const stop=new AbortController();controller.current=stop;setBusy(true);setMessage('Đang đọc file TXT gốc…');
  try{
   const next=await readOriginalTxtForPreview(bookId,sourceId,stop.signal);
   if(alive.current&&!stop.signal.aborted){setOriginal(next);setMessage('');}
  }catch(error){
   if(alive.current)setMessage(stop.signal.aborted?'Đã hủy xem trước.':error instanceof Error?error.message:'Không đọc được file gốc.');
  }finally{if(alive.current)setBusy(false);}
 }
 return <details className="panel txt-update" onDragOver={event=>{
  if(acceptsOriginal(event)){event.preventDefault();event.dataTransfer.dropEffect='copy';}
 }} onDrop={event=>void dropOriginal(event)}><summary>Cập nhật chương từ file TXT</summary>
  {original?<OriginalTxtSplitPreview file={original} busy={busy} message={message}
   onClose={()=>{setOriginal(undefined);setMessage('');}}
   onCancel={()=>controller.current?.abort()}
   onDownload={async(pattern,maxChars)=>{
    if(busy)return;
    const stop=new AbortController();controller.current=stop;
    setBusy(true);setMessage('Đang tạo ZIP…');
    try{
     const zip=await exportOriginalTxt(original,pattern,maxChars,stop.signal,event=>{
      if(alive.current&&!stop.signal.aborted)setMessage(`${txtPhaseLabel(event.phase)} · ${Math.round(txtProgressFraction(event)*100)}%`);
     });
     if(!alive.current||stop.signal.aborted)return;
     const url=URL.createObjectURL(zip);
     const link=document.createElement('a');
     link.href=url;
     link.download=original.name.replace(/\.txt$/iu,'')+'-chuong.zip';
     document.body.append(link);
     try{link.click();}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),60_000);}
     setMessage('Đã tạo ZIP chứa các chương.');
    }catch(error){
     if(alive.current)setMessage(stop.signal.aborted?'Đã hủy xuất ZIP.':error instanceof Error?error.message:'Không tạo được tệp ZIP.');
    }finally{if(alive.current)setBusy(false);}
   }}/> : <>
  <ol className="txt-update-steps" aria-label="Các bước cập nhật chương">
   {['Chọn file','Kiểm tra chương','Xác nhận thêm'].map((label,index)=><li key={label} aria-current={step===index?'step':undefined} data-complete={index<step||undefined}><span aria-hidden="true">{index+1}</span>{label}</li>)}
  </ol>
  <div className="txt-update-inputs">
   <label>Loại file cập nhật<select value={mode} disabled={busy||!!preview} onChange={e=>{setMode(e.target.value as AppendMode);setMessage('');}}><option value="full">File TXT đầy đủ</option><option value="new-only">File chỉ có chương mới</option></select></label>
   <label>{mode==='full'?'File TXT đầy đủ':'File chỉ có chương mới'}<input ref={fileInput} type="file" accept=".txt,text/plain" disabled={busy||!!preview} onChange={e=>{setFile(e.target.files?.[0]);setMessage('');}}/></label>
  </div>
  <p className="txt-update-help">{mode==='full'?'File có cả chương cũ và chương mới. Web đối chiếu mốc cuối để tìm phần cần thêm.':'File chỉ chứa chương mới, theo đúng thứ tự. Hãy kiểm tra kỹ bản xem trước vì không có chương cũ để đối chiếu.'}</p>
  <details className="txt-update-options">
   <summary><span>Cách đọc file</span><small>{encoding==='auto'?'Tự nhận diện':textEncodingLabel(encoding)}</small></summary>
   <div className="txt-update-options-body">
    <p className="txt-update-help">Tự nhận diện encoding và tiêu đề chương. Mặc định giữ nguyên chương; chỉ chỉnh bên dưới nếu chữ hoặc cách chia chưa đúng.</p>
    <label>Encoding cập nhật<select value={encoding} disabled={busy||!!preview} onChange={e=>{setEncoding(e.target.value);setMessage('');}}><option value="auto">Tự nhận diện theo file</option><option value="utf-8">UTF-8</option><option value="gb18030">GB18030 / GBK</option><option value="utf-16le">UTF-16 LE</option><option value="utf-16be">UTF-16 BE</option></select></label>
    <ChapterLimit value={maxChars} onChange={setMaxChars} disabled={busy||!!preview}/>
    <label>Regex nhận diện chương cập nhật<input value={pattern} disabled={busy||!!preview} onChange={e=>setPattern(e.target.value)} placeholder="Để trống để tự nhận diện"/></label>
   </div>
  </details>
  {message&&<p className="txt-update-status" role="status">{message}</p>}
  {preview&&<>
   <div className="txt-update-result">
    <p><strong>{eligible.length.toLocaleString('vi-VN')}</strong> {preview.match==='manual'||preview.match==='title'?'chương cần kiểm tra':'chương mới'}</p>
    <p className="txt-update-help">Đã đọc file bằng {textEncodingLabel(preview.source.encoding)}. Chỉ lưu chương sau khi bạn xác nhận bên dưới.</p>
    {!!eligible.length&&<p className="txt-update-range">Từ “{eligible[0].displayTitle||eligible[0].title}” đến “{eligible.at(-1)!.displayTitle||eligible.at(-1)!.title}”.</p>}
   </div>
   {!!preview.inferredHeadings&&<p className="txt-update-caution">Đề xuất {preview.inferredHeadings.toLocaleString('vi-VN')} mốc chương nằm giữa dòng. Kiểm tra tiêu đề và thứ tự trong bản xem trước; số chương không tự chứng minh mốc nối.</p>}
   <UpdateTxtPreview key={preview.stageId} preview={preview} mode={mode} selected={selected} onChange={setSelected} disabled={busy}/>
  </>}
  <div className="txt-update-actions">
   {preview?<>
    <button className="txt-update-primary" disabled={busy||!selected.length} onClick={()=>void commit()}>Thêm các chương mới</button>
    <button disabled={busy} onClick={()=>{void clear();setMessage('Đã bỏ bản xem trước; truyện được giữ nguyên.');}}>Bỏ bản xem trước</button>
   </>:<button className="txt-update-primary" disabled={!file||busy} onClick={()=>void prepare()}>Kiểm tra chương mới</button>}
   {busy?<button onClick={()=>controller.current?.abort()}>Hủy cập nhật</button>:!preview&&<span className="txt-update-help">Xem trước, rồi xác nhận thêm.</span>}
  </div>
  </>}
 </details>;
}

function OriginalTxtSplitPreview({file,busy,message,onClose,onCancel,onDownload}:{
 file:File;busy:boolean;message:string;onClose:()=>void;onCancel:()=>void;onDownload:(pattern:string,maxChars:number)=>Promise<void>;
}){
 const files=useMemo(()=>[file],[file]);
 const [pattern,setPattern]=useState(''),[maxChars,setMaxChars]=useState(0);
 const [valid,setValid]=useState(false);
 return <section aria-label="Chia lại chương từ TXT gốc">
  <h3>Xem trước chia lại chương</h3>
  <p className="txt-update-help">{file.name}</p>
  <label>Regex nhận diện chương<input value={pattern} disabled={busy} onChange={event=>{setValid(false);setPattern(event.target.value);}} placeholder="Để trống để tự nhận diện"/></label>
  <ChapterLimit value={maxChars} disabled={busy} onChange={value=>{setValid(false);setMaxChars(value);}}/>
  <ChapterSplitPreview files={files} encoding="auto" pattern={pattern} maxChars={maxChars} onValidity={setValid}/>
  {message&&<p className="txt-update-status" role="status">{message}</p>}
  <div className="txt-update-actions">
   <button type="button" disabled={!valid||busy} onClick={()=>void onDownload(pattern,maxChars)}>Tải các chương (.zip)</button>
   {busy?<button type="button" onClick={onCancel}>Hủy xuất ZIP</button>:<button type="button" onClick={onClose}>Đóng bản xem trước</button>}
  </div>
 </section>;
}
