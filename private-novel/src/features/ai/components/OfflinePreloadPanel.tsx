import {useEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {requestWebNotificationPermission,webNotificationPermission} from '../../../core/background-work';
import {db} from '../../../core/db';
import {defaults,formatBytes,type Chapter,type ReaderSettings} from '../../../core/domain';
import {tiktokVoices} from '../../tts/services/tts';
import {AiModelSelect} from './AiModelSelect';
import {DEFAULT_AI_MODEL,isAiModelId,type AiModelId} from '../types/ai-models';
import {readReaderAiPreferences} from '../types/ai-reader-settings';
import {aiModelLabel} from '../services/ai-hybrid-prompt';
import {queueAiSettings} from '../services/ai-reading';
import {
  estimateOfflineStorage,
  offlinePreloadStore,
  type BookOfflineSummary,
} from '../services/offline-preload-store';
import {
  MAX_OFFLINE_PRELOAD_CHAPTERS,
  offlinePreloadManager,
  type OfflinePreloadState,
} from '../services/offline-preload-runner';
import '../styles/offline-preload.css';

type ChapterMeta = Pick<Chapter,'id'|'title'|'order'|'displayTitle'>;
const PRESET_COUNTS = [10,20,50,100] as const;
const LOW_SPACE_WARN_BYTES = 150 * 1024 * 1024;
const num = new Intl.NumberFormat('vi-VN');

function phaseHeading(state:OfflinePreloadState):string{
  if(state.phase==='ai')return state.includeAudio?'Bước 1/2 · Dịch AI các chương':'Đang dịch AI các chương';
  if(state.phase==='audio')return 'Bước 2/2 · Tải Audio TTS';
  if(state.phase==='done')return 'Hoàn tất tải trước';
  if(state.phase==='stopped')return 'Đã dừng tải trước';
  if(state.phase==='error')return 'Tải trước tạm dừng do lỗi';
  return 'Sẵn sàng';
}

function progressRatio(state:OfflinePreloadState):{value:number;max:number}{
  if(state.phase==='ai')return {value:state.aiDone,max:Math.max(1,state.totalChapters)};
  if(state.phase==='audio')return {value:state.audioChunksDone,max:Math.max(1,state.audioChunksTotal)};
  if(state.phase==='done')return {value:1,max:1};
  return {value:state.aiDone,max:Math.max(1,state.totalChapters)};
}

export function OfflinePreloadPanel({bookId,chapters,currentChapterId}:{
  bookId:string;
  chapters:ChapterMeta[];
  currentChapterId?:string;
}){
  const availableVoices=useMemo(()=>tiktokVoices.filter(v=>v.available),[]);
  const detailsRef=useRef<HTMLDetailsElement>(null);
  const [open,setOpen]=useState(()=>offlinePreloadManager.shouldAutoOpen(bookId)||offlinePreloadManager.isRunning(bookId));
  const [model,setModel]=useState<AiModelId>(DEFAULT_AI_MODEL);
  const [modelLoaded,setModelLoaded]=useState(false);
  const [startFrom,setStartFrom]=useState<'current'|'first'>('current');
  const [count,setCount]=useState<number>(20);
  const [includeAudio,setIncludeAudio]=useState(false);
  const [voiceId,setVoiceId]=useState<string>(availableVoices[0]?.id??'');
  const [summary,setSummary]=useState<BookOfflineSummary>();
  const [storage,setStorage]=useState<{usage:number;quota:number;available:number}|undefined>();
  const [deleting,setDeleting]=useState<'audio'|'all'|''>('');
  const [deleteNotice,setDeleteNotice]=useState('');
  const [webNotif,setWebNotif]=useState(()=>webNotificationPermission());

  const summaryVersion=useSyncExternalStore(
    listener=>offlinePreloadManager.subscribe(listener),
    ()=>offlinePreloadManager.getSummaryVersion(),
  );
  const jobState=useSyncExternalStore(
    listener=>offlinePreloadManager.subscribe(listener),
    ()=>offlinePreloadManager.getState(bookId),
  );
  const activeBookId=useSyncExternalStore(
    listener=>offlinePreloadManager.subscribe(listener),
    ()=>offlinePreloadManager.getActiveBookId(),
  );

  const runningHere=activeBookId===bookId;
  const runningElsewhere=!!activeBookId&&activeBookId!==bookId;

  useEffect(()=>{
    const shouldOpen=offlinePreloadManager.shouldAutoOpen(bookId)||offlinePreloadManager.isRunning(bookId);
    setOpen(shouldOpen);
    setDeleteNotice('');
  },[bookId]);

  useEffect(()=>{
    if(open&&detailsRef.current&&!detailsRef.current.open){
      detailsRef.current.open=true;
    }
  },[open]);

  useEffect(()=>{
    let alive=true;
    setModelLoaded(false);
    void Promise.all([
      readReaderAiPreferences(bookId),
      queueAiSettings('reader',()=>db.settings.get('reader')),
    ]).then(([prefs,readerRow])=>{
      if(!alive)return;
      if(isAiModelId(prefs.settings.model))setModel(prefs.settings.model);
      const savedVoice=(readerRow?.value as Partial<ReaderSettings>|undefined)?.voiceId;
      if(savedVoice&&availableVoices.some(v=>v.id===savedVoice))setVoiceId(savedVoice);
      else if(availableVoices[0])setVoiceId(availableVoices[0].id);
      setModelLoaded(true);
    }).catch(()=>{if(alive)setModelLoaded(true);});
    return()=>{alive=false;};
  },[bookId,availableVoices]);

  useEffect(()=>{
    let alive=true;
    void offlinePreloadStore.getBookSummary(bookId).then(next=>{if(alive)setSummary(next);}).catch(()=>{});
    return()=>{alive=false;};
  },[bookId,summaryVersion]);

  useEffect(()=>{
    if(!open)return;
    let alive=true;
    void estimateOfflineStorage().then(est=>{if(alive)setStorage(est);}).catch(()=>{});
    return()=>{alive=false;};
  },[open,includeAudio,summaryVersion]);

  const currentIdx=useMemo(()=>currentChapterId?chapters.findIndex(c=>c.id===currentChapterId):-1,[chapters,currentChapterId]);
  const hasResumePoint=currentIdx>0;
  const effectiveStartIndex=startFrom==='current'&&currentIdx>=0?currentIdx:0;
  const remaining=Math.max(0,chapters.length-effectiveStartIndex);
  const maxSelectable=Math.min(MAX_OFFLINE_PRELOAD_CHAPTERS,remaining);
  const effectiveCount=maxSelectable>0?Math.max(1,Math.min(count,maxSelectable)):0;
  const targetChapters=useMemo(()=>chapters.slice(effectiveStartIndex,effectiveStartIndex+effectiveCount),[chapters,effectiveStartIndex,effectiveCount]);

  async function startPreload(){
    if(!targetChapters.length||!isAiModelId(model)||deleting)return;
    setDeleteNotice('');
    if(includeAudio&&voiceId){
      try{
        await queueAiSettings('reader',()=>db.transaction('rw',db.settings,async()=>{
          const current=(await db.settings.get('reader'))?.value as Partial<ReaderSettings>|undefined;
          if(current?.voiceId===voiceId)return;
          await db.settings.put({key:'reader',value:{...defaults,...current,voiceId}});
        }));
      }catch{/* Best effort voice sync; preload still proceeds. */}
    }
    void offlinePreloadManager.start({
      bookId,
      chapterIds:targetChapters.map(c=>c.id),
      model,
      includeAudio,
      voiceId:includeAudio?voiceId:undefined,
    });
  }

  async function handleClearAudio(){
    if(runningHere||deleting)return;
    setDeleting('audio');
    setDeleteNotice('');
    try{
      await offlinePreloadStore.clearBookAudio(bookId);
      offlinePreloadManager.bumpSummary();
      setDeleteNotice('Đã xóa audio offline của truyện này; các chương AI vẫn được giữ.');
    }finally{
      setDeleting('');
    }
  }

  async function handleClearAll(){
    if(runningHere||deleting)return;
    setDeleting('all');
    setDeleteNotice('');
    try{
      await offlinePreloadStore.clearBook(bookId);
      offlinePreloadManager.bumpSummary();
      setDeleteNotice('Đã xóa toàn bộ chương AI và audio tải trước của truyện này.');
    }finally{
      setDeleting('');
    }
  }

  const badgeText=runningHere&&jobState
    ?(jobState.phase==='audio'
      ?`Audio ${jobState.audioChaptersDone}/${jobState.totalChapters}`
      :`Đang tải ${jobState.aiDone}/${jobState.totalChapters}`)
    :summary&&(summary.chapterCount>0||summary.audioChunkCount>0)
      ?`${num.format(summary.chapterCount)} chương${summary.audioChapterCount>0?` · ${num.format(summary.audioChapterCount)} audio`:''}`
      :'';

  const firstTarget=targetChapters[0];
  const lastTarget=targetChapters.at(-1);
  const progress=jobState?progressRatio(jobState):undefined;
  const lowSpace=includeAudio&&storage!==undefined&&storage.available<LOW_SPACE_WARN_BYTES;

  return <details ref={detailsRef} className="panel offline-preload" open={open} onToggle={e=>{const next=e.currentTarget.open;setOpen(next);if(!next)offlinePreloadManager.clearPendingOpen(bookId);}}>
    <summary className="offline-preload-summary">
      <span className="offline-preload-summary-title">Tải trước offline</span>
      {badgeText&&<span className="offline-preload-badge" data-active={runningHere?true:undefined}>{badgeText}</span>}
    </summary>
    <div className="offline-preload-body">
      <div className="offline-preload-grid">
        <label className="offline-preload-field">
          Mô hình AI (chọn trước khi tải)
          <AiModelSelect
            aria-label="Mô hình AI tải trước"
            value={model}
            disabled={runningHere||!modelLoaded}
            onChange={e=>{const next=e.target.value;if(isAiModelId(next))setModel(next);}}
          />
        </label>
        <label className="offline-preload-field">
          Điểm bắt đầu
          <select
            aria-label="Điểm bắt đầu tải trước"
            value={hasResumePoint?startFrom:'first'}
            disabled={runningHere||!hasResumePoint}
            onChange={e=>setStartFrom(e.target.value==='first'?'first':'current')}
          >
            {hasResumePoint&&<option value="current">Từ chương đang đọc (#{currentIdx+1})</option>}
            <option value="first">Từ chương đầu tiên (#1)</option>
          </select>
        </label>
      </div>

      <div className="offline-preload-field">
        <span>Số chương tải trước (tối đa {MAX_OFFLINE_PRELOAD_CHAPTERS} chương/lượt)</span>
        <div className="offline-preload-count-row">
          <div className="offline-preload-presets" role="group" aria-label="Chọn nhanh số chương">
            {PRESET_COUNTS.map(preset=>{
              const clamped=Math.min(preset,maxSelectable);
              const disabled=runningHere||maxSelectable===0;
              return <button
                key={preset}
                type="button"
                aria-pressed={effectiveCount===clamped&&clamped>0&&(preset===effectiveCount||preset===maxSelectable)}
                disabled={disabled}
                onClick={()=>setCount(Math.min(preset,MAX_OFFLINE_PRELOAD_CHAPTERS))}
              >{preset}</button>;
            })}
          </div>
          <input
            className="offline-preload-count-input"
            type="number"
            aria-label="Số chương tải trước"
            min={1}
            max={Math.max(1,maxSelectable)}
            value={effectiveCount||1}
            disabled={runningHere||maxSelectable===0}
            onChange={e=>{
              const parsed=Math.floor(Number(e.target.value));
              if(Number.isFinite(parsed))setCount(Math.max(1,Math.min(MAX_OFFLINE_PRELOAD_CHAPTERS,parsed)));
            }}
          />
        </div>
        {firstTarget&&lastTarget
          ?<p className="offline-preload-range">
            Phạm vi: <strong>{firstTarget.displayTitle||firstTarget.title}</strong>
            {targetChapters.length>1?<> → <strong>{lastTarget.displayTitle||lastTarget.title}</strong></>:null}
            {' '}({num.format(targetChapters.length)} chương · dùng cố định {aiModelLabel(model)})
          </p>
          :<p className="offline-preload-range">Truyện chưa có chương để tải trước.</p>}
      </div>

      <div className="offline-preload-audio-box">
        <label className="offline-preload-audio-toggle">
          <input
            type="checkbox"
            aria-label="Tải kèm Audio TTS"
            checked={includeAudio}
            disabled={runningHere||!availableVoices.length}
            onChange={e=>setIncludeAudio(e.target.checked)}
          />
          <span>
            <strong>Tải kèm Audio TTS để nghe offline</strong>
            <small>Dịch xong toàn bộ số chương AI đã chọn, sau đó mới tải Audio theo sau (tối đa 3 luồng).</small>
          </span>
        </label>
        {includeAudio&&availableVoices.length>0&&<label className="offline-preload-field">
          Giọng đọc tải trước
          <select
            aria-label="Giọng đọc tải trước"
            value={voiceId}
            disabled={runningHere}
            onChange={e=>setVoiceId(e.target.value)}
          >
            {availableVoices.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </label>}
        {includeAudio&&storage&&<p className="offline-preload-note">
          Dung lượng trình duyệt còn trống ước tính: <strong>{formatBytes(storage.available)}</strong>. Audio 100 chương thường cần khoảng 200–500 MB.
        </p>}
        {lowSpace&&<p className="offline-preload-warn" role="status">
          Bộ nhớ trống còn ít ({formatBytes(storage!.available)}). Nếu đầy bộ nhớ khi đang tải, ứng dụng sẽ tự dừng và giữ các phần đã lưu xong.
        </p>}
      </div>

      <p className="offline-preload-note">
        Khi mất mạng, bản AI đã tải vẫn mở đọc/nghe bình thường và vẫn sửa Name được; Name mới lưu cục bộ và tự đồng bộ khi có mạng lại mà không xóa các chương đã tải.
      </p>

      {runningElsewhere&&<p className="offline-preload-warn" role="status">
        Đang có một lượt tải trước ở truyện khác. Bấm “Bắt đầu tải trước” ở đây sẽ dừng lượt kia và giữ các chương đã xong.
      </p>}

      {jobState&&<div
        className="offline-preload-progress"
        data-tone={jobState.phase==='error'?'error':jobState.phase==='stopped'?'warn':undefined}
      >
        <div className="offline-preload-progress-head">
          <strong>{phaseHeading(jobState)}</strong>
          <span>
            AI {num.format(jobState.aiDone)}/{num.format(jobState.totalChapters)}
            {jobState.includeAudio?` · Audio ${num.format(jobState.audioChaptersDone)}/${num.format(jobState.totalChapters)} chương`:''}
          </span>
        </div>
        {(jobState.phase==='ai'||jobState.phase==='audio')&&progress&&<progress
          className="offline-preload-bar"
          value={progress.value}
          max={progress.max}
        />}
        <p role={jobState.phase==='error'?'alert':'status'}>{jobState.message}</p>
      </div>}

      {deleteNotice&&<p className="offline-preload-note" role="status">{deleteNotice}</p>}

      <div className="offline-preload-actions">
        {runningHere
          ?<button type="button" onClick={()=>offlinePreloadManager.stop(bookId)}>Dừng tải</button>
          :<button
            type="button"
            className="primary"
            disabled={!targetChapters.length||!modelLoaded||!!deleting}
            onClick={()=>void startPreload()}
          >
            {includeAudio
              ?`Bắt đầu tải ${num.format(targetChapters.length)} chương AI + Audio`
              :`Bắt đầu tải ${num.format(targetChapters.length)} chương AI`}
          </button>}
        {webNotif==='default'&&<button type="button" onClick={()=>void requestWebNotificationPermission().then(()=>setWebNotif(webNotificationPermission()))}>
          Bật thông báo nền
        </button>}
      </div>

      {summary&&(summary.chapterCount>0||summary.audioChunkCount>0)&&<div className="offline-preload-stored">
        <div className="offline-preload-stored-meta">
          <strong>Đã lưu offline trên thiết bị</strong>
          <span>
            {num.format(summary.chapterCount)} chương AI ({formatBytes(summary.chapterBytes)})
            {summary.audioChunkCount>0?` · ${num.format(summary.audioChapterCount)} chương Audio / ${num.format(summary.audioChunkCount)} đoạn (${formatBytes(summary.audioBytes)})`:' · Chưa có audio'}
          </span>
          {summary.models.length>0&&<span>Mô hình đã lưu: {summary.models.map(m=>aiModelLabel(m)).join(', ')}</span>}
        </div>
        <div className="offline-preload-stored-actions">
          {summary.audioChunkCount>0&&<button type="button" disabled={runningHere||!!deleting} onClick={()=>void handleClearAudio()}>
            {deleting==='audio'?'Đang xóa audio…':'Xóa audio offline'}
          </button>}
          <button type="button" className="btn-danger" disabled={runningHere||!!deleting} onClick={()=>void handleClearAll()}>
            {deleting==='all'?'Đang xóa…':'Xóa tất cả tải trước'}
          </button>
        </div>
      </div>}
    </div>
  </details>;
}
