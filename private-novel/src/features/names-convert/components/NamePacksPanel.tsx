import {useRef,useState,type FormEvent,type SetStateAction} from 'react';
import {useLiveQuery} from 'dexie-react-hooks';
import {errorText} from '../../../shared/components/common';
import NameBatchEditor from './NameBatchEditor';
import {
  createNamePack,
  NAME_PACK_MAX_CHARS,
  NAME_PACK_MAX_TITLE,
  parsePackEntries,
  readNamePacks,
  saveNamePackContent,
  type NamePack,
} from '../services/name-packs';

interface NamePacksPanelProps {
  onApplyPack?: (pack: NamePack) => void;
  applyDisabled?: boolean;
  onNotify?: (message: string) => void;
}

export default function NamePacksPanel({onApplyPack,applyDisabled=false,onNotify}:NamePacksPanelProps){
  const packs=useLiveQuery(()=>readNamePacks(),[]);
  const [packDrafts,setPackDrafts]=useState<Record<string,string>>({});
  const [selectedPackId,setSelectedPackId]=useState('');
  const [newPackTitle,setNewPackTitle]=useState('');
  const [packStatus,setPackStatus]=useState('');
  const [packError,setPackError]=useState('');
  const [creatingPack,setCreatingPack]=useState(false);
  const [saving,setSaving]=useState(false);
  const busy=useRef(false);

  const activePack=packs?.find(pack=>pack.id===selectedPackId)??packs?.[0];
  const currentPackDraft=activePack?(packDrafts[activePack.id]??activePack.content):'';

  function updatePackDraft(update:SetStateAction<string>){
    if(!activePack)return;
    const packId=activePack.id;
    setPackDrafts(old=>({...old,[packId]:typeof update==='function'?update(old[packId]??currentPackDraft):update}));
  }

  async function handleCreatePack(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy.current||creatingPack)return;
    busy.current=true;setCreatingPack(true);setPackError('');setPackStatus('');
    try{
      const created=await createNamePack(newPackTitle);
      setNewPackTitle('');
      setSelectedPackId(created.id);
      setPackStatus(`Đã tạo Tập Name “${created.title}”.`);
    }catch(err){
      setPackError(errorText(err));
    }finally{
      busy.current=false;setCreatingPack(false);
    }
  }

  async function handleSavePack(text:string){
    if(busy.current||!activePack)throw Error('Tập Name chưa sẵn sàng.');
    busy.current=true;setSaving(true);const targetId=activePack.id;
    try{
      await saveNamePackContent(targetId,text);
      setPackDrafts(old=>{const next={...old};delete next[targetId];return next;});
    }finally{
      busy.current=false;setSaving(false);
    }
  }

  return <div>
    <p className="muted">Tạo Tập Name theo chủ đề để tái sử dụng trên các thiết bị. Tập Name chỉ áp dụng vào truyện khi bạn nạp rồi lưu trong Reader.</p>
    <div className="name-packs-layout">
      <div className="name-packs-sidebar">
        <form className="name-packs-create" onSubmit={event=>void handleCreatePack(event)}>
          <label htmlFor="name-pack-title">Tạo tập mới</label>
          <div className="name-packs-create-row">
            <input id="name-pack-title" type="text" maxLength={NAME_PACK_MAX_TITLE} disabled={creatingPack||saving}
              placeholder="Ví dụ: Nhân vật Tam Quốc" value={newPackTitle}
              onChange={e=>{setNewPackTitle(e.target.value);setPackError('');setPackStatus('');}}/>
            <button type="submit" className="primary" disabled={creatingPack||saving||!newPackTitle.trim()}>Tạo tập</button>
          </div>
          {packError&&<p className="name-manager-feedback" role="alert">{packError}</p>}
          {packStatus&&<p className="name-manager-feedback" role="status">{packStatus}</p>}
        </form>
        {packs===undefined?<p role="status">Đang tải Tập Name…</p>:!packs.length?<p className="muted">Chưa có Tập Name nào. Tạo tập mới để bắt đầu.</p>:(
          <div className="name-packs-list" role="group" aria-label="Danh sách Tập Name">
            {packs.map(pack=>(
              <button key={pack.id} type="button" className="name-pack-item" aria-pressed={activePack?.id===pack.id}
                onClick={()=>{setSelectedPackId(pack.id);setPackError('');setPackStatus('');}}>
                <span>{pack.title}</span>
                <small>{parsePackEntries(pack.content).length} mục</small>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="name-packs-editor">
        {activePack?(
          <>
            <div className="name-packs-editor-head">
              <h3>{activePack.title}</h3>
              {onApplyPack&&<button type="button" className="primary" disabled={saving||applyDisabled} onClick={()=>onApplyPack(activePack)}>Nạp vào Name riêng</button>}
            </div>
            <NameBatchEditor
              key={activePack.id}
              draft={currentPackDraft}
              setDraft={updatePackDraft}
              onSave={handleSavePack}
              saving={saving}
              maxFileBytes={NAME_PACK_MAX_CHARS}
              allowEmptySave
              saveLabel="Lưu"
              guide="Mỗi dòng: $中文=Việt. Lưu cập nhật nội dung của Tập Name này; không tự thay đổi Name của các truyện."
              savedMessage={count=>`Đã lưu Tập Name (${count} dòng).`}
              exportFilename={`TapName_${activePack.title.replace(/[<>:"/\\|?*]+/g,'_')}.txt`}
              ariaLabel="Nội dung Tập Name"
              onNotify={onNotify}
            />
          </>
        ):packs?.length===0?null:<p role="status">Đang chọn Tập Name…</p>}
      </div>
    </div>
  </div>;
}
