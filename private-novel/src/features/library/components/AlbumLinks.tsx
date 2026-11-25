import {apiUrl} from '../../../core/runtime-origin';
import {useEffect,useId,useState,type FormEvent} from 'react';
import {albumAvatarSource,albumLinkSite,validateAlbumLinks,type AlbumAvatar} from '../services/album-links';
import {attachAlbumAvatar,saveAlbumLinks} from '../services/album-registry';
import {storeSharedImage} from '../../sync-cloud/services/shared-images';
import {useSharedImage} from '../../../shared/components/SharedImage';

export function AlbumProfileImage({links,avatar,showFolder=false}:{links:string[];avatar?:AlbumAvatar;showFolder?:boolean}){
  const profile=albumAvatarSource(links);
  const sharedUrl=useSharedImage(avatar&&avatar.userId===profile?.id?avatar.image:undefined);
  const src=profile?.local?`${import.meta.env.BASE_URL}album-links/${profile.local}`:sharedUrl;
  if(!src)return showFolder?<span aria-hidden="true">📁</span>:null;
  return <span className="album-preview-cover" aria-hidden="true">📁
    <img key={src} src={src} alt="" onError={event=>{event.currentTarget.hidden=true;}}/>
  </span>;
}

export function AlbumSourceLinks({links}:{links:string[]}){
  const id=useId();
  if(!links.length)return null;
  return <div className="album-source-links" role="group" aria-labelledby={id}>
    <span id={id}>Link dẫn</span>
    <div>{links.map(href=>{
      const {name,icon}=albumLinkSite(href);
      return <a key={href} href={href} target="_blank" rel="noopener noreferrer" aria-label={`${name} (mở tab mới)`} title={href}>
        {icon?<img src={`${import.meta.env.BASE_URL}album-links/${icon}`} width="24" height="24" alt=""/>:<span>{name}</span>}
      </a>;
    })}</div>
  </div>;
}

export function AlbumLinksEditor({path,links,avatar}:{path:string;links:string[];avatar?:AlbumAvatar}){
  const [draft,setDraft]=useState<{previous:string[];text:string}>();
  const [saving,setSaving]=useState(false),[error,setError]=useState('');
  const [refresh,setRefresh]=useState(0);
  const profile=albumAvatarSource(links);
  const pendingId=profile&&!profile.local&&avatar?.userId!==profile.id?profile.id:undefined;
  useEffect(()=>{
    if(!pendingId)return;
    const controller=new AbortController();
    async function load(userId:string){
      const response=await fetch(apiUrl('/api/pixiv-avatar?id='+userId),{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(9000)])});
      if(!response.ok)return;
      const image=await storeSharedImage(await response.blob());
      controller.signal.throwIfAborted();
      await attachAlbumAvatar(path,{userId,image});
    }
    void load(pendingId).catch(()=>{});
    return ()=>controller.abort();
  },[path,pendingId,refresh]);
  async function save(event:FormEvent){
    event.preventDefault();
    if(!draft||saving)return;
    setSaving(true);
    setError('');
    try{
      const next=validateAlbumLinks(draft.text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean));
      await saveAlbumLinks(path,draft.previous,next);
      setRefresh(value=>value+1);
      setDraft(undefined);
    }catch(error){setError(error instanceof Error?error.message:'Không lưu được link dẫn.');}
    finally{setSaving(false);}
  }
  if(!draft)return <button type="button" onClick={()=>{setError('');setDraft({previous:links,text:links.join('\n')});}}>
    {links.length?'Sửa link dẫn':'Thêm link dẫn'}
  </button>;
  return <form className="album-links-editor" onSubmit={save}>
    <label>Link dẫn <textarea autoFocus rows={4} value={draft.text} disabled={saving}
      onChange={event=>setDraft({...draft,text:event.target.value})} placeholder="Mỗi dòng một địa chỉ https://"/></label>
    {error&&<p className="notice error" role="alert">{error}</p>}
    <div className="library-actions">
      <button type="submit" className="primary" disabled={saving}>{saving?'Đang lưu…':'Lưu link dẫn'}</button>
      <button type="button" disabled={saving} onClick={()=>setDraft(undefined)}>Hủy</button>
    </div>
  </form>;
}
