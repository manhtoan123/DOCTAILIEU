import {useCallback,useEffect,useState} from 'react';
import {useLiveQuery} from 'dexie-react-hooks';
import {apiUrl} from '../../../core/runtime-origin';
import {errorText} from '../../../shared/components/common';
import {
  getStv17ExtensionInfo,
  subscribeStv17ExtensionInfo,
  type Stv17ExtensionInfo,
} from '../../names-convert/services/stv17-bridge';
import {
  formatStv17ExcludesText,
  readStv17Excludes,
  saveStv17Excludes,
} from '../../names-convert/services/stv17-excludes';

interface Stv17ReleaseEntry {
  version:string;
  buildId:string;
  bytes:number;
  sha256:string;
  downloadPath:string;
  notes?:string;
}

interface Stv17ReleaseResponse {
  version:1;
  updatedAt:string|null;
  release:Stv17ReleaseEntry|null;
}

function compareSemver(a:string,b:string):number{
  const pa=a.split('-')[0].split('.').map(n=>parseInt(n,10)||0);
  const pb=b.split('-')[0].split('.').map(n=>parseInt(n,10)||0);
  for(let i=0;i<Math.max(pa.length,pb.length);i++){
    const diff=(pa[i]||0)-(pb[i]||0);
    if(diff!==0)return diff;
  }
  return 0;
}

function formatBytes(bytes:number):string{
  if(bytes<1024)return `${bytes} B`;
  if(bytes<1048576)return `${(bytes/1024).toFixed(1)} KB`;
  return `${(bytes/1048576).toFixed(2)} MB`;
}

export function Stv17ExtensionPanel({
  onOpenNames,
  notify,
}:{
  onOpenNames:()=>void;
  notify:(message:string)=>void;
}){
  const [extInfo,setExtInfo]=useState<Stv17ExtensionInfo>(()=>getStv17ExtensionInfo());
  const [manifest,setManifest]=useState<Stv17ReleaseResponse|null>(null);
  const [checking,setChecking]=useState(false);
  const [checkError,setCheckError]=useState('');

  const storedExcludes=useLiveQuery(()=>readStv17Excludes(),[]);
  const [excludesDraft,setExcludesDraft]=useState('');
  const [excludesDirty,setExcludesDirty]=useState(false);
  const [savingExcludes,setSavingExcludes]=useState(false);
  const [excludesStatus,setExcludesStatus]=useState('');
  const [excludesError,setExcludesError]=useState('');

  useEffect(()=>subscribeStv17ExtensionInfo(setExtInfo),[]);

  useEffect(()=>{
    if(!excludesDirty&&storedExcludes){
      setExcludesDraft(formatStv17ExcludesText(storedExcludes.domains));
    }
  },[storedExcludes,excludesDirty]);

  const checkRelease=useCallback(async()=>{
    setChecking(true);
    setCheckError('');
    try{
      const response=await fetch(apiUrl('/api/stv17/release'),{
        cache:'no-store',
        credentials:'same-origin',
      });
      if(!response.ok)throw new Error(`Không kiểm tra được bản phát hành STV17 (HTTP ${response.status}).`);
      const data=await response.json() as Stv17ReleaseResponse;
      setManifest(data);
    }catch(cause){
      setCheckError(errorText(cause));
    }finally{
      setChecking(false);
    }
  },[]);

  useEffect(()=>{
    void checkRelease();
  },[checkRelease]);

  const release=manifest?.release??null;
  const hasUpdate=Boolean(
    release&&extInfo.installed&&extInfo.version&&compareSemver(release.version,extInfo.version)>0,
  );

  async function handleSaveExcludes(){
    if(savingExcludes)return;
    setSavingExcludes(true);
    setExcludesError('');
    setExcludesStatus('');
    try{
      const saved=await saveStv17Excludes(excludesDraft);
      setExcludesDraft(formatStv17ExcludesText(saved.domains));
      setExcludesDirty(false);
      const msg=`Đã lưu ${saved.domains.length} tên miền ngoại lệ STV17.`;
      setExcludesStatus(msg);
      notify(msg);
    }catch(cause){
      setExcludesError(errorText(cause));
    }finally{
      setSavingExcludes(false);
    }
  }

  return <section className="panel" aria-label="Tiện ích trình duyệt STV17">
    <h2>Tiện ích trình duyệt STV17</h2>
    <p className="muted">
      {extInfo.installed
        ? <>Đang cài trên trình duyệt: <strong>v{extInfo.version||'?'}</strong>{hasUpdate&&release?` · Đã có bản mới v${release.version}!`:' · Đã kết nối đồng bộ.'}</>
        : 'Chưa phát hiện STV17 trên trình duyệt này (hoặc đang dùng trên điện thoại). Tải gói ZIP để cài/cập nhật trên Chrome hoặc Edge máy tính.'}
    </p>
    {release?(
      <div className="notice" style={{margin:'10px 0'}} role="status">
        <p style={{margin:'0 0 6px'}}>
          <strong>Phiên bản STV17 mới nhất: v{release.version}</strong> · {formatBytes(release.bytes)}
          {manifest?.updatedAt?` · ${new Date(manifest.updatedAt).toLocaleDateString('vi-VN')}`:''}
        </p>
        {release.notes&&<p style={{margin:'0 0 6px',whiteSpace:'pre-wrap'}}>{release.notes}</p>}
        <p className="muted" style={{margin:'0 0 8px',fontSize:'12px'}}>
          SHA-256: <code>{release.sha256.slice(0,16)}…</code>
        </p>
        <div style={{display:'flex',flexWrap:'wrap',gap:'8px'}}>
          <a
            className="primary"
            href={apiUrl(release.downloadPath)}
            download={`stv17-${release.version}.zip`}
            style={{display:'inline-flex',alignItems:'center',minHeight:'40px',padding:'8px 14px',borderRadius:'8px',textDecoration:'none',fontWeight:600}}
          >
            Tải STV17 v{release.version} (.zip)
          </a>
          <button type="button" disabled={checking} onClick={()=>void checkRelease()}>
            {checking?'Đang kiểm tra…':'Kiểm tra bản mới'}
          </button>
        </div>
      </div>
    ):(
      <div style={{display:'flex',flexWrap:'wrap',gap:'8px',margin:'8px 0'}}>
        <button type="button" disabled={checking} onClick={()=>void checkRelease()}>
          {checking?'Đang kiểm tra…':'Kiểm tra bản STV17 mới'}
        </button>
        {!checking&&!checkError&&<span className="muted">Chưa có gói STV17 nào được tải lên kho.</span>}
      </div>
    )}
    {checkError&&<p className="notice error" role="alert">{checkError}</p>}

    <details style={{marginTop:'10px'}}>
      <summary>Hướng dẫn cài đặt &amp; cập nhật STV17</summary>
      <ol style={{margin:'8px 0 0',paddingLeft:'20px',lineHeight:1.6}}>
        <li>Tải file <code>stv17-….zip</code> ở trên và giải nén đè vào thư mục tiện ích STV17.</li>
        <li>Mở <code>chrome://extensions</code> hoặc <code>edge://extensions</code> (bật Developer mode nếu cài mới).</li>
        <li>Bấm nút <strong>Tải lại (Reload)</strong> — toàn bộ Quản Lý Name và Ngoại Lệ sẽ tự động đồng bộ giữ nguyên.</li>
      </ol>
    </details>

    <details style={{marginTop:'10px'}}>
      <summary>Quản lý đồng bộ Tập Name STV17 &amp; Ngoại Lệ</summary>
      <div style={{display:'grid',gap:'10px',marginTop:'10px'}}>
        <div>
          <button type="button" onClick={onOpenNames}>Mở Kho Name → Tập Name (STV17)</button>
        </div>
        <label style={{display:'grid',gap:'6px'}}>
          <span>Danh sách Ngoại Lệ STV17 (tắt tự động dịch, mỗi dòng một tên miền)</span>
          <textarea
            aria-label="Danh sách Ngoại Lệ STV17"
            rows={5}
            disabled={savingExcludes}
            value={excludesDraft}
            placeholder={'google.com\ngithub.com'}
            onChange={event=>{setExcludesDraft(event.target.value);setExcludesDirty(true);setExcludesError('');setExcludesStatus('');}}
          />
        </label>
        <div style={{display:'flex',flexWrap:'wrap',gap:'8px',alignItems:'center'}}>
          <button type="button" className="primary" disabled={savingExcludes} onClick={()=>void handleSaveExcludes()}>
            {savingExcludes?'Đang lưu…':'Lưu Ngoại Lệ STV17'}
          </button>
          {excludesStatus&&<span className="muted" role="status">{excludesStatus}</span>}
          {excludesError&&<span className="notice error" role="alert">{excludesError}</span>}
        </div>
      </div>
    </details>
  </section>;
}
