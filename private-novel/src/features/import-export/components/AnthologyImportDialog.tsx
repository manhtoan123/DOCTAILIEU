import {useEffect,useMemo,useRef,useState} from 'react';
import {anthologyGroups,deriveAnthologyFiles,type AnthologyOutline} from '../services/anthology';
import {Modal,errorText} from '../../../shared/components/common';
import {formatBytes} from '../../../core/domain';

export default function AnthologyImportDialog({file,encoding,onBack,onPrepared}:{file:File;encoding:string;onBack:()=>void;onPrepared:(files:File[],titles:string[],encoding:string)=>void}){
  const [outline,setOutline]=useState<AnthologyOutline>(),[starts,setStarts]=useState<number[]>([]),[titles,setTitles]=useState<Record<number,string>>({});
  const [pattern,setPattern]=useState(''),[pending,setPending]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const operation=useRef<AbortController|undefined>(undefined),mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;operation.current?.abort();};},[]);
  useEffect(()=>{
    let alive=true;setPending(true);setOutline(undefined);setError('');setTitles({});
    const worker=new Worker(new URL('../../../workers/anthology.worker.ts',import.meta.url),{type:'module'});
    const timer=setTimeout(()=>{worker.terminate();if(alive){setError('Phân tích quá lâu. Kiểm tra Regex hoặc chọn file nhỏ hơn.');setPending(false);}},30000);
    worker.onmessage=event=>{
      if(!alive)return;clearTimeout(timer);worker.terminate();setPending(false);
      if(event.data.error){setError(event.data.error);return;}
      const result=event.data.outline as AnthologyOutline;setOutline(result);setStarts(result.starts);
    };
    worker.onerror=()=>{clearTimeout(timer);worker.terminate();if(alive){setError('Worker phân tích tuyển tập bị lỗi.');setPending(false);}};
    worker.postMessage({file,encoding,pattern});
    return()=>{alive=false;clearTimeout(timer);worker.terminate();};
  },[file,encoding,pattern]);
  const groups=useMemo(()=>{if(!outline)return [];try{return anthologyGroups(outline,starts);}catch{return [];}},[outline,starts]);
  function toggle(index:number){setStarts(current=>current.includes(index)?current.filter(value=>value!==index):[...current,index].sort((left,right)=>left-right));}
  async function prepare(){
    if(!outline||operation.current)return;const controller=new AbortController();operation.current=controller;setBusy(true);setError('');
    try{
      const names=groups.map(group=>(titles[group.markerIndex]??group.title).trim());
      const files=await deriveAnthologyFiles(file,outline,starts,names,controller.signal);controller.signal.throwIfAborted();
      if(mounted.current)onPrepared(files,names,outline.encoding);
    }catch(cause){if(mounted.current)setError(controller.signal.aborted?'Đã hủy tách tuyển tập.':errorText(cause));}
    finally{operation.current=undefined;if(mounted.current)setBusy(false);}
  }
  function back(){if(operation.current){operation.current.abort();return;}onBack();}
  return <Modal title="Tách tuyển tập thành nhiều truyện" wide className="anthology-import-dialog" onClose={back}>
    <p className="anthology-source" title={file.name}>{file.name}</p>
    <p className="muted anthology-hint">Đánh dấu dòng bắt đầu mỗi truyện; mốc không đánh dấu thuộc truyện trước. Giữ nguyên byte, chưa nhập ở bước này.</p>
    <details className="anthology-regex" open={error?true:undefined}>
      <summary>Regex mốc truyện</summary>
      <input aria-label="Mẫu nhận diện mốc" value={pattern} disabled={busy} onChange={event=>setPattern(event.target.value)} placeholder="Ví dụ: ^书名[:：]"/>
      <small className="muted">Để trống để tự dò 书名/作品, 文件N: tên.txt, 《tên》 作者 hoặc 第N章/部/卷/篇. Hỗ trợ Lookbehind (?&lt;=...), (?&lt;!...) xuyên/giữa dòng và /pattern/imsv.</small>
    </details>
    {pending&&<p className="anthology-summary" role="status">Đang phân tích mốc truyện…</p>}
    {outline&&<>
      <p className="anthology-summary" role="status"><strong>{starts.length} truyện dự kiến</strong> · {outline.markers.length} mốc · {outline.encoding}</p>
      {!!outline.warnings.length&&<details className="anthology-warnings" open><summary>Cần kiểm tra ({outline.warnings.length})</summary><ul>{outline.warnings.map((warning,index)=><li key={index}>{warning}</li>)}</ul></details>}
      <div className="anthology-columns">
        <section aria-label="Mốc bắt đầu truyện" className="anthology-panel">
          <h3>Mốc bắt đầu</h3>
          <div className="anthology-markers">{outline.markers.map((marker,index)=><label key={marker.offset}><input type="checkbox" disabled={busy||index===0} checked={starts.includes(index)} onChange={()=>toggle(index)}/><small>Dòng {marker.line}</small><span>{marker.title}</span></label>)}</div>
        </section>
        <section aria-label="Các truyện sẽ nhập" className="anthology-panel">
          <h3>Tên truyện</h3>
          <ol className="anthology-stories">{groups.map((group,index)=><li key={group.markerIndex}>
            <span className="anthology-story-index" aria-hidden="true">{index+1}</span>
            <div><input aria-label={`Tên truyện ${index+1}`} maxLength={300} disabled={busy} value={titles[group.markerIndex]??group.title} onChange={event=>setTitles(current=>({...current,[group.markerIndex]:event.target.value}))}/>
            <small>{group.headingCount} mốc · {formatBytes(group.end-group.start)}</small></div>
          </li>)}</ol>
        </section>
      </div>
    </>}
    <footer>
      {error&&<p className="notice error" role="alert">{error}</p>}
      {starts.length>100&&<p className="notice error" role="alert">Tối đa 100 truyện mỗi lần. Bỏ bớt mốc bắt đầu để gộp các phần cùng truyện.</p>}
      <button onClick={back}>{busy?'Hủy xử lý':'Quay lại'}</button>
      <button className="primary" disabled={pending||busy||groups.length<2} onClick={()=>void prepare()}>{busy?'Đang kiểm tra file…':'Tiếp tục xem trước chương'}</button>
    </footer>
  </Modal>;
}
