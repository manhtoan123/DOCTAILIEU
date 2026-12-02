import {apiUrl} from '../../../core/runtime-origin';
import {useEffect,useId,useState,type FormEvent} from 'react';
import {albumAvatarSource,albumLinkSite,validateAlbumLinks,type AlbumAvatar} from '../services/album-links';
import {attachAlbumAvatar,saveAlbumLinks} from '../services/album-registry';
import {storeSharedImage} from '../../sync-cloud/services/shared-images';
import {useSharedImage} from '../../../shared/components/SharedImage';

function albumMonogram(name?:string):string{
  const trimmed=(name||'').trim();
  if(!trimmed)return '';
  const match=trimmed.match(/[\p{L}\p{N}]/u);
  return match?match[0].toUpperCase():'';
}

function AlbumFallbackIcon({series=false,name}:{series?:boolean;name?:string}){
  if(!series){
    const letter=albumMonogram(name);
    if(letter)return <span className="album-fallback-monogram">{letter}</span>;
  }
  return (
    <svg className="album-fallback-svg" viewBox="0 0 24 24" aria-hidden="true">
      {series?(
        <>
          <path d="M4 7a2 2 0 0 1 2-2h4.2a2 2 0 0 1 1.4.58L13 7h5a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7Z"/>
          <path d="M8 13h8"/>
        </>
      ):(
        <>
          <path d="M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4Z"/>
          <path d="M5.5 19.2a6.8 6.8 0 0 1 13 0"/>
        </>
      )}
    </svg>
  );
}

export function AlbumProfileImage({links,avatar,name,showFolder=false,series=false}:{links:string[];avatar?:AlbumAvatar;name?:string;showFolder?:boolean;series?:boolean}){
  const profile=albumAvatarSource(links);
  const sharedUrl=useSharedImage(avatar&&avatar.userId===profile?.id?avatar.image:undefined);
  const src=profile?.local?`${import.meta.env.BASE_URL}album-links/${profile.local}`:sharedUrl;
  if(!src){
    if(!showFolder)return null;
    return <span className={`album-preview-cover album-preview-cover--fallback${series?' is-series':''}`} aria-hidden="true">
      <AlbumFallbackIcon series={series} name={name}/>
    </span>;
  }
  return <span className="album-preview-cover" aria-hidden="true">
    <AlbumFallbackIcon series={series} name={name}/>
    <img key={src} src={src} alt="" onError={event=>{event.currentTarget.hidden=true;}}/>
  </span>;
}

export function AlbumSourceLinks({links}:{links:string[]}){
  const id=useId();
  if(!links.length)return null;
  return <div className="album-source-links" role="group" aria-labelledby={id}>
    <span id={id} className="album-source-links-label">Link dẫn</span>
    <div className="album-source-links-list">{links.map(href=>{
      const {name,icon}=albumLinkSite(href);
      return <a key={href} href={href} target="_blank" rel="noopener noreferrer" aria-label={`${name} (mở tab mới)`} title={href}>
        {icon?<img src={`${import.meta.env.BASE_URL}album-links/${icon}`} width="18" height="18" alt=""/>:null}
        <span>{name}</span>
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
  if(!draft)return <button type="button" className="album-links-edit-btn" onClick={()=>{setError('');setDraft({previous:links,text:links.join('\n')});}}>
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
