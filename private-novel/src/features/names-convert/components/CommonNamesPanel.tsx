import {installDefaultDictionaries} from '../../sync-cloud/services/cloud-dictionaries';
import {useEffect,useState} from 'react';
import {useLiveQuery} from 'dexie-react-hooks';
import {readCommonNames,editCommonName} from '../services/common-names';
import {errorText} from '../../../shared/components/common';
import {displayNameKey,formatNameEntry} from '../services/name-format';
import {normalizeLibrarySearch} from '../../library/services/library-search';

const pageSize=50;

export default function CommonNamesPanel({kind='names'}:{kind?:'names'|'names2'}){
  useEffect(()=>{void installDefaultDictionaries(()=>{},[kind]).catch(()=>{});},[kind]);
  const rows=useLiveQuery(()=>readCommonNames(kind),[kind]);
  const label=kind==='names2'?'Name chung 2':'Name chung';
  const [query,setQuery]=useState(''),[key,setKey]=useState(''),[value,setValue]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [page,setPage]=useState(1);
  const needle=normalizeLibrarySearch(query).replace(/^\$/,'');
  const selected=needle?(rows??[]).filter(row=>normalizeLibrarySearch(`${row.key} ${row.value}`).includes(needle)):rows??[];
  const pageCount=Math.max(1,Math.ceil(selected.length/pageSize)),current=Math.min(page,pageCount);
  async function save(source:string,replacement:string|null){if(busy)return;setBusy(true);setError('');try{await editCommonName(source,replacement,kind);if(replacement!==null){setKey('');setValue('');}}catch(e){setError(errorText(e));}finally{setBusy(false);}}
  return <section aria-label={kind==='names2'?'Sửa Name chung 2':'Sửa Names chung'}><p>{kind==='names2'?'Các mục lưu vào bộ Names2, dùng cho Convert của mọi truyện.':'Names chung dùng cho Convert của mọi truyện. Các mục lưu bằng nút Lưu Name chung cho AI trong Trau chuốt Convert cũng dùng khi Dịch AI. Định dạng $中文=Việt.'}</p>
    {error&&<p role="alert">{error}</p>}
    <label>Tìm Names chung<input type="search" value={query} onChange={e=>{setQuery(e.target.value);setPage(1);}}/></label>
    <fieldset disabled={busy}><label>Chữ nguồn chung<input value={key} onChange={e=>setKey(e.target.value)} maxLength={256}/></label><label>Tên Việt chung<input value={value} onChange={e=>setValue(e.target.value)} maxLength={4096}/></label><button disabled={!key.trim()||!value.trim()} onClick={()=>void save(key.trim(),value.trim())}>Lưu {label}</button></fieldset>
    <p>{rows===undefined?'Đang đọc Names chung…':`${rows.length} tên · ${selected.length} tìm thấy`}</p>
    {selected.slice((current-1)*pageSize,current*pageSize).map(row=><div key={row.key} className="name-entry"><button disabled={busy} onClick={()=>{setKey(displayNameKey(row.key));setValue(row.value);}}>{formatNameEntry(row.key,row.value)}</button><button disabled={busy} aria-label={`Xóa Name chung ${displayNameKey(row.key)}`} onClick={()=>void save(row.key,null)}>×</button></div>)}
    {pageCount>1&&<nav className="ai-actions" aria-label="Phân trang Name chung">
      <button type="button" disabled={current===1} onClick={()=>setPage(current-1)}>Trang trước</button>
      <span aria-live="polite">Trang {current}/{pageCount}</span>
      <button type="button" disabled={current===pageCount} onClick={()=>setPage(current+1)}>Trang sau</button>
    </nav>}
  </section>;
}
