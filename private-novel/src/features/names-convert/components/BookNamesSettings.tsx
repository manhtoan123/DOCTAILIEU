import {useMemo,useRef,useState,type SetStateAction} from 'react';
import {useLiveQuery} from 'dexie-react-hooks';
import type {Book} from '../../../core/domain';
import NameBatchEditor from './NameBatchEditor';
import NamePacksPanel from './NamePacksPanel';
import {filterPrivateScopeNames,readCommonNameValueMap,readNameScope,saveScopedBookNames} from '../services/scoped-names';
import {readCommonNames,saveCommonNames2} from '../services/common-names';
import {nameAlbumRoot} from '../services/album-name-schema';
import {formatNameList} from '../services/name-format';
import {ConvertedTitle,type TitlePresentation} from './ConvertedTitle';
import {useConvertBackend} from '../services/convert-server-client';
import {LibrarySearchSelect} from '../../library/components/LibrarySearchSelect';

export default function BookNamesSettings({books,bookId,onSelect}:{books?:Book[];bookId?:string;onSelect:(id:string)=>void}){
  const backend=useConvertBackend();
  const [titles,setTitles]=useState<Record<string,TitlePresentation>>({});
  const converters=useMemo(()=>{
    const entries=new Map<string,{text:string;bookId:string}>();
    for(const book of books??[]){
      const album=nameAlbumRoot(book.album);
      entries.set('book:'+book.id,{text:book.displayTitle??book.title,bookId:book.id});
      if(album)entries.set('album:'+album,{text:album,bookId:''});
    }
    return [...entries].filter(([,entry])=>/\p{Script=Han}/u.test(entry.text)).map(([id,entry])=>({
      id,...entry,onReady:(result:TitlePresentation)=>setTitles(old=>old[id]?.text===result.text&&old[id]?.value===result.value?old:{...old,[id]:result}),
    }));
  },[books]);
  const labelFor=(id:string,source:string)=>backend==='local'&&titles[id]?.text===source?titles[id].value:source;

  const groups=useMemo(()=>{
    const map=new Map<string,{id:string;label:string;count:number;keywords:string[]}>();
    for(const book of books??[]){
      const album=nameAlbumRoot(book.album),key=album?'album:'+album:'book:'+book.id,group=map.get(key);
      const title=labelFor('book:'+book.id,book.displayTitle??book.title);
      const keywords=[book.title,title,book.album??''];
      if(group){group.count++;group.keywords.push(...keywords);}
      else map.set(key,{id:book.id,label:album?labelFor(key,album):title,count:1,keywords});
    }
    return map;
  },[books,titles,backend]);

  const activeId=bookId??books?.[0]?.id??'';
  const book=books?.find(b=>b.id===activeId);
  const album=nameAlbumRoot(book?.album);
  const scopeKey=album?'album:'+album:'book:'+activeId;

  const loadedScope=useLiveQuery(async()=>activeId?{id:activeId,scope:await readNameScope(activeId)}:undefined,[activeId]);
  const scope=loadedScope?.id===activeId&&loadedScope.scope.album===album?loadedScope.scope:undefined;
  const commonNameMap=useLiveQuery(()=>readCommonNameValueMap(),[]);
  const privateScope=useMemo(()=>scope&&commonNameMap?filterPrivateScopeNames(scope.rows,commonNameMap):undefined,[scope,commonNameMap]);
  const names2Rows=useLiveQuery(()=>readCommonNames('names2'),[]);

  const [scopeDrafts,setScopeDrafts]=useState<Record<string,string>>({});
  const [commonDraft,setCommonDraft]=useState<string>();
  const [saving,setSaving]=useState(false);
  const busy=useRef(false);
  const [tab,setTab]=useState<'scope'|'common2'|'packs'>('scope');

  const currentScopeDraft=scopeDrafts[scopeKey]??(privateScope?.rows.length?formatNameList(privateScope.rows):'');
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
      <button type="button" aria-pressed={tab==='scope'} onClick={()=>setTab('scope')}>Name riêng</button>
      <button type="button" aria-pressed={tab==='common2'} onClick={()=>setTab('common2')}>Name chung 2</button>
      <button type="button" aria-pressed={tab==='packs'} onClick={()=>setTab('packs')}>Tập Name</button>
    </div>

    {tab==='common2'?(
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
    ):tab==='packs'?(
      <NamePacksPanel/>
    ):(
      <div>
        {books===undefined?<p role="status">Đang tải kho Name…</p>:!books.length?<p>Chưa có truyện trên thiết bị.</p>:<>
          {converters.map(({id,bookId,text,onReady})=><ConvertedTitle key={id} text={text} bookId={bookId} render={false} onReady={onReady}/>)}
          <LibrarySearchSelect label="Album / Truyện" ariaLabel="Kho Name" value={scopeKey} disabled={saving} onChange={value=>{const group=groups.get(value);if(group)onSelect(group.id);}}
            options={[...(!book?[{value:scopeKey,label:'Truyện không còn trên thiết bị',always:true}]:[]),
              ...[...groups].sort((a,b)=>a[1].label.localeCompare(b[1].label,'vi')).map(([value,g])=>({value,label:g.label+(value.startsWith('album:')?` · ${g.count} truyện`:''),keywords:g.keywords.join(' ')}))]}/>
          <p className="muted">{album?`Dùng chung cho ${scope?.members??groups.get(scopeKey)?.count??0} truyện trong Album ${album}, gồm các series.`:'Truyện ngoài Album dùng kho Name riêng.'}</p>
          {!privateScope?<p role="status">Đang tải Name…</p>:<>
            {scope&&scope.conflicts>0&&<p className="name-scope-note">{scope.conflicts} chữ có nghĩa cũ khác nhau giữa các truyện. Tên riêng đang hiện theo truyện “{book?.displayTitle??book?.title}”; lưu lại để dùng chung cho Album.</p>}
            {privateScope.hiddenCommonCount>0&&<p className="muted">Đã ẩn {privateScope.hiddenCommonCount} mục trùng Name chung (Name chung vẫn tự áp dụng khi Convert).</p>}
            <NameBatchEditor
              key={scopeKey}
              draft={currentScopeDraft}
              setDraft={setScopeDraft}
              onSave={handleSaveScope}
              saving={saving}
              maxFileBytes={2*1048576}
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
