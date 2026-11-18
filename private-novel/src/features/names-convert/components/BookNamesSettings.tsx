import {useMemo,useRef,useState,type SetStateAction} from 'react';
import {useLiveQuery} from 'dexie-react-hooks';
import {db} from '../../../core/db';
import type {Book} from '../../../core/domain';
import NameBatchEditor from './NameBatchEditor';
import {readNameScope,saveScopedBookNames} from '../services/scoped-names';
import {readCommonNames,saveCommonNames2} from '../services/common-names';
import {nameAlbumRoot} from '../services/album-name-schema';
import {formatNameList} from '../services/name-format';
import {ConvertedTitle,type TitlePresentation} from './ConvertedTitle';
import {useConvertBackend} from '../services/convert-server-client';

export default function BookNamesSettings({books,bookId,onSelect}:{books?:Book[];bookId?:string;onSelect:(id:string)=>void}){
  const backend=useConvertBackend();
  const [titles,setTitles]=useState<Record<string,TitlePresentation>>({});
  const converters=useMemo(()=>(books??[]).filter(b=>/\p{Script=Han}/u.test(b.displayTitle??b.title)).map(b=>({
    id:b.id,
    text:b.displayTitle??b.title,
    onReady:(result:TitlePresentation)=>setTitles(old=>old[b.id]?.text===result.text&&old[b.id]?.value===result.value?old:{...old,[b.id]:result}),
  })),[books]);
  const labelFor=(id:string,source:string)=>backend==='local'&&titles[id]?.text===source?titles[id].value:source;

  const groups=useMemo(()=>{
    const map=new Map<string,{id:string;label:string;count:number}>();
    for(const book of books??[]){
      const album=nameAlbumRoot(book.album),key=album?'album:'+album:'book:'+book.id,group=map.get(key);
      const title=labelFor(book.id,book.displayTitle??book.title);
      if(group)group.count++;
      else map.set(key,{id:book.id,label:album??title,count:1});
    }
    return map;
  },[books,titles,backend]);

  const activeId=bookId??books?.[0]?.id??'';
  const book=books?.find(b=>b.id===activeId);
  const album=nameAlbumRoot(book?.album);
  const scopeKey=album?'album:'+album:'book:'+activeId;

  const loadedScope=useLiveQuery(async()=>activeId?{id:activeId,scope:await readNameScope(activeId)}:undefined,[activeId]);
  const scope=loadedScope?.id===activeId&&loadedScope.scope.album===album?loadedScope.scope:undefined;
  const names2Rows=useLiveQuery(()=>readCommonNames('names2'),[]);

  const [scopeDrafts,setScopeDrafts]=useState<Record<string,string>>({});
  const [commonDraft,setCommonDraft]=useState<string>();
  const [saving,setSaving]=useState(false);
  const busy=useRef(false);
  const [showCommon,setShowCommon]=useState(false);

  const currentScopeDraft=scopeDrafts[scopeKey]??(scope?.rows&&scope.rows.length>0?formatNameList(scope.rows):'');
  function setScopeDraft(update:SetStateAction<string>){
    setScopeDrafts(old=>({...old,[scopeKey]:typeof update==='function'?update(old[scopeKey]??currentScopeDraft):update}));
  }

  const currentCommonDraft=commonDraft??(names2Rows&&names2Rows.length>0?formatNameList(names2Rows):'');
  function updateCommonDraft(update:SetStateAction<string>){
    setCommonDraft(old=>typeof update==='function'?update(old??currentCommonDraft):update);
  }

  async function handleSaveScope(text:string){
    if(busy.current||!book||!scope)throw Error('Kho Name chưa sẵn sàng.');
    busy.current=true;setSaving(true);const target=scopeKey;
    try{
      await saveScopedBookNames(activeId,text,album??null);
      setScopeDrafts(old=>{const next={...old};delete next[target];return next;});
    }finally{
      busy.current=false;setSaving(false);
    }
  }

  async function handleSaveCommon(text:string){
    if(busy.current)throw Error('Hệ thống đang bận; thử lại.');
    busy.current=true;setSaving(true);
    try{
      await saveCommonNames2(text);
      setCommonDraft(undefined);
    }finally{
      busy.current=false;setSaving(false);
    }
  }

  return <section className="book-names-settings" aria-label="Kho Name">
    <h2>Kho Name</h2>
    <div className="ai-actions" role="group" aria-label="Phạm vi kho Name">
      <button type="button" aria-pressed={!showCommon} onClick={()=>setShowCommon(false)}>Name riêng</button>
      <button type="button" aria-pressed={showCommon} onClick={()=>setShowCommon(true)}>Name chung 2</button>
    </div>

    {showCommon?(
      <div>
        <p className="muted">Các mục lưu vào bộ Names2, dùng cho Convert của mọi truyện.</p>
        <NameBatchEditor
          key="names2"
          draft={currentCommonDraft}
          setDraft={updateCommonDraft}
          onSave={handleSaveCommon}
          saving={saving}
          exportFilename="Names2.txt"
          ariaLabel="Nội dung Name chung 2"
        />
      </div>
    ):(
      <div>
        {books===undefined?<p role="status">Đang tải kho Name…</p>:!books.length?<p>Chưa có truyện trên thiết bị.</p>:<>
          {converters.map(({id,text,onReady})=><ConvertedTitle key={id} text={text} bookId={id} render={false} onReady={onReady}/>)}
          <label>Album / Truyện
            <select aria-label="Kho Name" value={scopeKey} disabled={saving} onChange={event=>{const group=groups.get(event.target.value);if(group)onSelect(group.id);}}>
              {!book&&<option value={scopeKey}>Truyện không còn trên thiết bị</option>}
              {[...groups].sort((a,b)=>a[1].label.localeCompare(b[1].label,'vi')).map(([key,g])=><option key={key} value={key}>{g.label}{key.startsWith('album:')?` · ${g.count} truyện`:''}</option>)}
            </select>
          </label>
          <p className="muted">{album?`Dùng chung cho ${scope?.members??groups.get(scopeKey)?.count??0} truyện trong Album ${album}, gồm các series.`:'Truyện ngoài Album dùng kho Name riêng.'}</p>
          {!scope?<p role="status">Đang tải Name…</p>:<>
            {scope.conflicts>0&&<p className="name-scope-note">{scope.conflicts} chữ có nghĩa cũ khác nhau giữa các truyện. Tên riêng đang hiện theo truyện “{book?.displayTitle??book?.title}”; lưu lại để dùng chung cho Album.</p>}
            <NameBatchEditor
              key={scopeKey}
              draft={currentScopeDraft}
              setDraft={setScopeDraft}
              onSave={handleSaveScope}
              saving={saving}
              exportFilename={`NameList_${album||book?.displayTitle||book?.title||'album'}.txt`}
              ariaLabel="Nội dung Name riêng"
            />
          </>}
        </>}
      </div>
    )}

    <details className="name-settings-help">
      <summary>Định dạng Name</summary>
      <p>Mỗi dòng: $中文=Việt. Dấu $ là ký hiệu hiển thị và nhập/xuất. Bỏ dòng khỏi bản nháp không xóa Name đã lưu. Name dùng cho Convert và lần dịch AI sau.</p>
      <p>Name ảnh: <code>$可可多拉=[i]URL ảnh[/]Aron</code>, PNG/JPG/WebP từ archives.bulbagarden.net.</p>
    </details>
  </section>;
}
