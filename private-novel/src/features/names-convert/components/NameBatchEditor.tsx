import {useEffect,useRef,useState,type Dispatch,type SetStateAction} from 'react';
import {canonicalNameKey,formatNameDraft,parseNameEntry} from '../services/name-format';
import {download} from '../../import-export/services/backup';
import {errorText} from '../../../shared/components/common';
import '../styles/name-manager.css';

export interface NameBatchEditorProps {
  draft:string;
  setDraft:Dispatch<SetStateAction<string>>;
  onSave:(text:string)=>Promise<void>;
  saving?:boolean;
  exportFilename:string;
  placeholder?:string;
  ariaLabel?:string;
  guide?:string;
  saveLabel?:string;
  maxFileBytes?:number;
  allowEmptySave?:boolean;
  importInputLabel?:string;
  onNotify?:(message:string)=>void;
  savedMessage?:(count:number)=>string;
}

const DEFAULT_MAX_FILE_BYTES=80*1048576;

export default function NameBatchEditor({
  draft,
  setDraft,
  onSave,
  saving=false,
  exportFilename,
  placeholder='$张三=Trương Tam',
  ariaLabel='Nội dung Name',
  guide='Mỗi dòng: $中文=Việt. Lưu gộp các dòng được nhập. Bỏ dòng ở đây không xóa Name đã lưu.',
  saveLabel='Lưu nhiều dòng',
  maxFileBytes=DEFAULT_MAX_FILE_BYTES,
  allowEmptySave=false,
  importInputLabel='Nhập file Name',
  onNotify,
  savedMessage,
}:NameBatchEditorProps){
  const [error,setError]=useState('');
  const [status,setStatus]=useState('');
  const [working,setWorking]=useState(false);
  const [importing,setImporting]=useState(false);
  const alive=useRef(true);
  const importGen=useRef(0);
  const draftRef=useRef(draft);
  draftRef.current=draft;

  useEffect(()=>{
    alive.current=true;
    return()=>{
      alive.current=false;
      importGen.current++;
    };
  },[]);

  const disabled=saving||working;

  async function handleSave(){
    if(disabled)return;
    const entries=draft.split(/\r?\n/).map(parseNameEntry).filter((v):v is [string,string]=>!!v);
    if(draft.trim()&&!entries.length){
      setError('Không có dòng Name hợp lệ dạng $chữ nguồn=tên Việt.');return;
    }
    if(!allowEmptySave&&(!draft.trim()||!entries.length)){
      setError('Chưa có dòng Name hợp lệ dạng $chữ nguồn=tên Việt.');return;
    }
    setWorking(true);setError('');setStatus('');
    try{
      await onSave(draft);
      if(alive.current){
        const uniqueCount=new Set(entries.map(([key])=>canonicalNameKey(key))).size;
        setStatus(savedMessage?savedMessage(uniqueCount):`Đã lưu gộp ${uniqueCount} Name.`);
      }
    }catch(err){
      if(alive.current)setError(errorText(err));
    }finally{
      if(alive.current)setWorking(false);
    }
  }

  async function handleImportFile(file:File){
    const req=++importGen.current;
    setImporting(true);setError('');setStatus('');
    try{
      if(file.size>maxFileBytes){
        throw Error(maxFileBytes<=2*1048576?'Name List tối đa 2 MB.':`File vượt ${Math.round(maxFileBytes/1048576)} MB.`);
      }
      const text=formatNameDraft(await file.text());
      if(!alive.current||req!==importGen.current)return;
      const sep=draftRef.current&&!draftRef.current.endsWith('\n')&&text?1:0;
      if(draftRef.current.length+sep+text.length>maxFileBytes){
        throw Error(maxFileBytes<=2*1048576?'Bản nháp sau nhập vượt 2 MB.':`Bản nháp sau nhập vượt ${Math.round(maxFileBytes/1048576)} MB.`);
      }
      setDraft(old=>old?(old.endsWith('\n')?old+text:old+'\n'+text):text);
      const lines=text.split(/\r?\n/).filter(line=>line.trim());
      const valid=lines.filter(line=>parseNameEntry(line)).length;
      const message=`Đã đưa file vào bản nháp: ${valid} dòng hợp lệ. Bấm ${saveLabel} để áp dụng.`;
      setStatus(message);
      onNotify?.(message);
    }catch(err){
      if(alive.current&&req===importGen.current)setError(errorText(err));
    }finally{
      if(alive.current&&req===importGen.current)setImporting(false);
    }
  }

  function handleExport(){
    download(new Blob([formatNameDraft(draft)],{type:'text/plain;charset=utf-8'}),exportFilename);
  }

  return <div className="name-batch-editor" aria-busy={disabled}>
    <p className="name-batch-guide">{guide}</p>
    <textarea className="name-batch-textarea" aria-label={ariaLabel} disabled={disabled} value={draft} onChange={e=>{setDraft(e.target.value);setError('');setStatus('');}} placeholder={placeholder} rows={10}/>
    <div className="name-batch-actions">
      <button className="primary" type="button" disabled={disabled} onClick={()=>void handleSave()}>{working||saving?'Đang lưu…':saveLabel}</button>
      <button type="button" disabled={disabled} onClick={handleExport}>Xuất bản nháp</button>
      <label className="name-batch-file-btn"><span>Nhập file</span><input type="file" accept=".txt,text/plain" aria-label={importInputLabel} disabled={disabled} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void handleImportFile(f);}}/></label>
    </div>
    {error&&<p className="name-manager-feedback" role="alert">{error}</p>}
    {status&&<p className="name-manager-feedback" role="status">{status}</p>}
    {importing&&<p role="status">Đang đọc file Name… Bạn vẫn có thể sửa bản nháp.</p>}
  </div>;
}
