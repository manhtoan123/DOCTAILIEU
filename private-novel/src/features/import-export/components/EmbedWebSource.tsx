import {useEffect,useMemo,useRef,useState} from 'react';
import {useLiveQuery} from 'dexie-react-hooks';
import {readyChapters} from '../../../core/db';
import {errorText} from '../../../shared/components/common';
import type {RemoteTocChapter} from '../../names-convert/services/stv17-bridge';
import {appendWebChapters} from '../services/chapter-append';
import {
  clearBookSource,
  fetchRemoteChapter,
  fetchRemoteToc,
  matchNewRemoteChapters,
  normalizeWebSourceUrl,
  readBookSource,
  saveBookSource,
} from '../services/web-story-source';

const MAX_AUTO_CHAPTERS_PER_BATCH=100;

export function EmbedWebSource({bookId}:{bookId:string}){
  const saved=useLiveQuery(()=>readBookSource(bookId),[bookId]);
  const [urlDraft,setUrlDraft]=useState('');
  const [dirtyUrl,setDirtyUrl]=useState(false);
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState('');
  const [error,setError]=useState('');
  const [candidates,setCandidates]=useState<RemoteTocChapter[]>([]);
  const [selectedUrls,setSelectedUrls]=useState<string[]>([]);
  const [pendingTotal,setPendingTotal]=useState(0);
  const [remoteTotal,setRemoteTotal]=useState(0);
  const abortRef=useRef<AbortController|undefined>(undefined);
  const alive=useRef(true);

  useEffect(()=>{
    alive.current=true;
    setDirtyUrl(false);
    setStatus('');
    setError('');
    setCandidates([]);
    setSelectedUrls([]);
    setPendingTotal(0);
    return()=>{
      alive.current=false;
      abortRef.current?.abort();
    };
  },[bookId]);

  useEffect(()=>{
    if(!dirtyUrl)setUrlDraft(saved?.url??'');
  },[saved?.url,dirtyUrl]);

  const savedHost=useMemo(()=>{
    if(!saved?.url)return '';
    try{return new URL(saved.url).hostname.replace(/^www\./,'');}
    catch{return '';}
  },[saved?.url]);

  async function persistLink(){
    if(busy)return;
    setError('');setStatus('');
    try{
      const savedMeta=await saveBookSource(bookId,urlDraft,{
        lastCheckedAt:saved?.lastCheckedAt,
        lastRemoteCount:saved?.lastRemoteCount,
      });
      setUrlDraft(savedMeta.url);
      setDirtyUrl(false);
      setStatus('Đã lưu link nguồn truyện.');
    }catch(cause){
      setError(errorText(cause));
    }
  }

  async function removeLink(){
    if(busy)return;
    setError('');setStatus('');
    setCandidates([]);setSelectedUrls([]);setPendingTotal(0);
    await clearBookSource(bookId);
    setUrlDraft('');
    setDirtyUrl(false);
    setStatus('Đã gỡ link nguồn truyện.');
  }

  async function downloadAndAppend(chaptersToFetch:readonly RemoteTocChapter[],sourceUrl:string,totalRemoteCount:number,remainingAfterBatch:number,signal:AbortSignal){
    const slice=chaptersToFetch;
    const downloaded:Array<{title:string;text:string}>=new Array(slice.length);
    let completed=0;
    let cursor=0;

    const workers=Array.from({length:Math.min(2,slice.length)},async()=>{
      for(;;){
        if(signal.aborted)throw new DOMException('Đã hủy tải chương mới.','AbortError');
        const index=cursor++;
        if(index>=slice.length)return;
        const item=slice[index];
        const result=await fetchRemoteChapter(item.url,signal);
        downloaded[index]={
          title:item.title||result.title,
          text:result.text,
        };
        completed++;
        if(alive.current&&!signal.aborted){
          setStatus(`Đang tải chương ${completed}/${slice.length}: ${item.title}`);
        }
        if(cursor<slice.length&&!signal.aborted){
          await new Promise(resolve=>setTimeout(resolve,180));
        }
      }
    });
    await Promise.all(workers);

    if(!alive.current||signal.aborted)return;
    setStatus('Đang ghi chương mới và tạo bản sao lưu SHA-256…');
    const added=await appendWebChapters(bookId,downloaded,sourceUrl,signal);
    await saveBookSource(bookId,sourceUrl,{
      lastCheckedAt:Date.now(),
      lastRemoteCount:totalRemoteCount,
    });
    if(!alive.current||signal.aborted)return;
    setDirtyUrl(false);
    setCandidates([]);
    setSelectedUrls([]);
    setPendingTotal(0);
    setStatus(
      remainingAfterBatch>0
        ?`Đã tự động thêm ${added} chương mới (còn ${remainingAfterBatch} chương nữa — bấm kiểm tra lại để tải tiếp).`
        :`Đã tự động thêm ${added} chương mới.`,
    );
  }

  async function handleCheckUpdates(){
    if(busy)return;
    setError('');setStatus('');
    let normalizedUrl='';
    try{
      normalizedUrl=normalizeWebSourceUrl(urlDraft);
    }catch(cause){
      setError(errorText(cause));
      return;
    }

    const controller=new AbortController();
    abortRef.current=controller;
    setBusy(true);
    setStatus('Đang kiểm tra mục lục từ nguồn…');
    try{
      await saveBookSource(bookId,normalizedUrl,{
        lastCheckedAt:saved?.lastCheckedAt,
        lastRemoteCount:saved?.lastRemoteCount,
      });
      if(alive.current){
        setUrlDraft(normalizedUrl);
        setDirtyUrl(false);
      }

      const [before,toc]=await Promise.all([
        readyChapters(bookId),
        fetchRemoteToc(normalizedUrl,controller.signal),
      ]);
      if(!alive.current||controller.signal.aborted)return;

      const match=matchNewRemoteChapters(before,toc.chapters);
      if(match.mode==='up-to-date'){
        await saveBookSource(bookId,normalizedUrl,{
          lastCheckedAt:Date.now(),
          lastRemoteCount:toc.chapters.length,
        });
        if(alive.current){
          setCandidates([]);
          setSelectedUrls([]);
          setPendingTotal(0);
          setStatus(`Chưa có chương mới (nguồn đang có ${toc.chapters.length.toLocaleString('vi-VN')} chương).`);
        }
        return;
      }

      if(match.mode==='matched'){
        const batch=match.newChapters.slice(0,MAX_AUTO_CHAPTERS_PER_BATCH);
        const remaining=Math.max(0,match.newChapters.length-batch.length);
        setStatus(
          remaining>0
            ?`Tìm thấy ${match.newChapters.length} chương mới. Đang tải ${batch.length} chương đầu tiên…`
            :`Tìm thấy ${match.newChapters.length} chương mới. Đang tải…`,
        );
        await downloadAndAppend(batch,normalizedUrl,toc.chapters.length,remaining,controller.signal);
        return;
      }

      // Count-fallback: local titles differ from source titles (e.g. Vietnamese vs Chinese), ask user confirmation.
      const proposed=match.newChapters;
      const tailTitle=before.at(-1)?.displayTitle||before.at(-1)?.title||'';
      setCandidates(proposed);
      setSelectedUrls(proposed.map(c=>c.url));
      setPendingTotal(match.newChapters.length);
      setRemoteTotal(toc.chapters.length);
      setStatus(`Không khớp tên chương cuối (${tailTitle || `#${before.length}`}); phát hiện ${match.newChapters.length} chương phía sau mốc hiện tại (${before.length}/${toc.chapters.length}). Hãy xem và xác nhận các chương muốn tải.`);
    }catch(cause){
      if(alive.current){
        if(cause instanceof DOMException&&cause.name==='AbortError'){
          setStatus('Đã hủy kiểm tra nguồn truyện.');
        }else{
          setError(errorText(cause));
          setStatus('');
        }
      }
    }finally{
      if(alive.current)setBusy(false);
    }
  }

  async function handleConfirmFallback(){
    if(busy||!selectedUrls.length)return;
    const chosen=candidates.filter(c=>selectedUrls.includes(c.url));
    if(!chosen.length)return;
    let normalizedUrl='';
    try{normalizedUrl=normalizeWebSourceUrl(urlDraft);}catch(cause){setError(errorText(cause));return;}
    const controller=new AbortController();
    abortRef.current=controller;
    setBusy(true);
    setError('');
    try{
      const totalRemote=remoteTotal||(saved?.lastRemoteCount??0)||pendingTotal;
      await downloadAndAppend(chosen,normalizedUrl,totalRemote,0,controller.signal);
    }catch(cause){
      if(alive.current){
        if(cause instanceof DOMException&&cause.name==='AbortError')setStatus('Đã hủy tải chương mới.');
        else{setError(errorText(cause));setStatus('');}
      }
    }finally{
      if(alive.current)setBusy(false);
    }
  }

  const openHref=useMemo(()=>{
    try{return normalizeWebSourceUrl(urlDraft);}
    catch{return saved?.url;}
  },[urlDraft,saved?.url]);

  return <details className="panel txt-update web-source-update">
    <summary>Nguồn nhúng truyện {savedHost&&<small>· {savedHost}</small>}</summary>
    <div className="web-source-body">
      <label>
        Link trang nguồn (ixdzs8, Pixiv series, mục lục web)
        <input
          type="url"
          aria-label="Link nguồn truyện"
          placeholder="https://ixdzs8.com/read/603821/"
          value={urlDraft}
          disabled={busy}
          onChange={event=>{setUrlDraft(event.target.value);setDirtyUrl(true);setError('');setStatus('');}}
        />
      </label>
      <div className="txt-update-actions web-source-actions">
        <button type="button" className="txt-update-primary" disabled={busy||!urlDraft.trim()} onClick={()=>void handleCheckUpdates()}>
          {busy?'Đang xử lý…':'Kiểm tra & cập nhật chương mới'}
        </button>
        <button type="button" disabled={busy||!urlDraft.trim()} onClick={()=>void persistLink()}>Lưu link</button>
        {openHref&&<a className="web-source-open-link" href={openHref} target="_blank" rel="noopener noreferrer">Mở nguồn</a>}
        {saved?.url&&<button type="button" disabled={busy} onClick={()=>void removeLink()}>Gỡ link</button>}
        {busy&&<button type="button" onClick={()=>abortRef.current?.abort()}>Hủy</button>}
      </div>
      {saved?.lastCheckedAt&&<p className="txt-update-muted">
        Kiểm tra gần nhất: {new Date(saved.lastCheckedAt).toLocaleString('vi-VN')}
        {saved.lastRemoteCount!==undefined?` · Nguồn có ${saved.lastRemoteCount.toLocaleString('vi-VN')} chương`:''}
      </p>}
      {status&&<p className="txt-update-status" role="status">{status}</p>}
      {error&&<p className="txt-update-status" data-tone="warn" role="alert">{error}</p>}
      {candidates.length>0&&<div className="txt-update-preview web-source-preview">
        <div className="txt-update-selection-heading">
          <p>Đã chọn {selectedUrls.length}/{candidates.length} chương đề xuất</p>
          <div className="txt-update-selection-actions">
            <button type="button" disabled={busy||selectedUrls.length===candidates.length} onClick={()=>setSelectedUrls(candidates.map(c=>c.url))}>Chọn tất cả</button>
            <button type="button" disabled={busy||!selectedUrls.length} onClick={()=>setSelectedUrls([])}>Bỏ chọn</button>
          </div>
        </div>
        <ol className="txt-update-chapters">
          {candidates.map((ch,idx)=><li key={ch.url} data-selected={selectedUrls.includes(ch.url)||undefined}>
            <div className="txt-update-chapter-row">
              <span className="txt-update-position" aria-hidden="true">{idx+1}</span>
              <div className="txt-update-chapter-content">
                <label>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={selectedUrls.includes(ch.url)}
                    onChange={event=>setSelectedUrls(old=>event.target.checked?[...old,ch.url]:old.filter(u=>u!==ch.url))}
                  />
                  <span>{ch.title}</span>
                </label>
              </div>
            </div>
          </li>)}
        </ol>
        <div className="txt-update-actions" style={{padding:'8px 12px',marginTop:0}}>
          <button type="button" className="txt-update-primary" disabled={busy||!selectedUrls.length} onClick={()=>void handleConfirmFallback()}>
            Tải &amp; thêm {selectedUrls.length} chương đã chọn
          </button>
        </div>
      </div>}
    </div>
  </details>;
}
