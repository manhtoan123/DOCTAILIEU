import {useEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {requestWebNotificationPermission,webNotificationPermission} from '../../../core/background-work';
import {formatBytes,type Chapter} from '../../../core/domain';
import {AiModelSelect} from './AiModelSelect';
import {DEFAULT_AI_MODEL,isAiModelId,type AiModelId} from '../types/ai-models';
import {readReaderAiPreferences} from '../types/ai-reader-settings';
import {aiModelLabel} from '../services/ai-hybrid-prompt';
import {aiTranslationStore} from '../services/ai-translation-store';
import {
  offlinePreloadStore,
  type BookOfflineSummary,
} from '../services/offline-preload-store';
import {
  findNextUntranslatedChapterIndex,
  MAX_OFFLINE_PRELOAD_CHAPTERS,
  offlinePreloadManager,
  type OfflinePreloadState,
} from '../services/offline-preload-runner';
import '../styles/offline-preload.css';

type ChapterMeta = Pick<Chapter,'id'|'title'|'order'|'displayTitle'>;
const PRESET_COUNTS = [10,20,50,100] as const;
const num = new Intl.NumberFormat('vi-VN');

function phaseHeading(state:OfflinePreloadState):string{
  if(state.phase==='ai')return 'Đang dịch AI các chương';
  if(state.phase==='done')return 'Hoàn tất tải trước';
  if(state.phase==='stopped')return 'Đã dừng tải trước';
  if(state.phase==='error')return 'Tải trước tạm dừng do lỗi';
  return 'Sẵn sàng';
}

function progressRatio(state:OfflinePreloadState):{value:number;max:number}{
  if(state.phase==='done')return {value:1,max:1};
  return {value:state.aiDone,max:Math.max(1,state.totalChapters)};
}

export function OfflinePreloadPanel({bookId,chapters,currentChapterId}:{
  bookId:string;
  chapters:ChapterMeta[];
  currentChapterId?:string;
}){
  const detailsRef=useRef<HTMLDetailsElement>(null);
  const [open,setOpen]=useState(()=>offlinePreloadManager.shouldAutoOpen(bookId)||offlinePreloadManager.isRunning(bookId));
  const [model,setModel]=useState<AiModelId>(DEFAULT_AI_MODEL);
  const [modelLoaded,setModelLoaded]=useState(false);
  const [startFrom,setStartFrom]=useState<'auto'|'after-translated'|'current'|'first'|'range'>('auto');
  const [count,setCount]=useState<number>(20);
  const [rangeFrom,setRangeFrom]=useState<number>(1);
  const [rangeTo,setRangeTo]=useState<number>(20);
  const [skipExisting,setSkipExisting]=useState<boolean>(true);
  const [summary,setSummary]=useState<BookOfflineSummary>();
  const [durableTranslatedIds,setDurableTranslatedIds]=useState<string[]>([]);
  const [deleting,setDeleting]=useState(false);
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
    setStartFrom('auto');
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
    void readReaderAiPreferences(bookId).then(prefs=>{
      if(!alive)return;
      if(isAiModelId(prefs.settings.model))setModel(prefs.settings.model);
      setModelLoaded(true);
    }).catch(()=>{if(alive)setModelLoaded(true);});
    return()=>{alive=false;};
  },[bookId]);

  useEffect(()=>{
    let alive=true;
    void Promise.all([
      offlinePreloadStore.getBookSummary(bookId),
      aiTranslationStore.listBookChapterIds(bookId),
    ]).then(([next,durableIds])=>{
      if(!alive)return;
      setSummary(next);
      setDurableTranslatedIds(durableIds);
    }).catch(()=>{});
    return()=>{alive=false;};
  },[bookId,summaryVersion,open]);

  const currentIdx=useMemo(()=>currentChapterId?chapters.findIndex(c=>c.id===currentChapterId):-1,[chapters,currentChapterId]);
  const hasResumePoint=currentIdx>0;
  const baseStartIndex=currentIdx>=0?currentIdx:0;
  const translatedChapterIds=useMemo(()=>{
    const ids=new Set<string>(durableTranslatedIds);
    if(summary)for(const id of summary.chapterIds)ids.add(id);
    return ids;
  },[durableTranslatedIds,summary]);
  const afterTranslatedIdx=useMemo(
    ()=>findNextUntranslatedChapterIndex(chapters,baseStartIndex,translatedChapterIds),
    [chapters,baseStartIndex,translatedChapterIds],
  );
  const hasAfterTranslated=afterTranslatedIdx>baseStartIndex&&afterTranslatedIdx<chapters.length;
  const resolvedStartFrom:'after-translated'|'current'|'first'|'range'=
    startFrom==='range'?'range'
    :startFrom==='after-translated'?(hasAfterTranslated?'after-translated':hasResumePoint?'current':'first')
    :startFrom==='current'?(hasResumePoint?'current':'first')
    :startFrom==='first'?'first'
    :hasAfterTranslated?'after-translated':hasResumePoint?'current':'first';
  const clampedRangeFrom=Math.max(1,Math.min(chapters.length||1,rangeFrom));
  const clampedRangeTo=Math.max(clampedRangeFrom,Math.min(chapters.length||1,clampedRangeFrom+MAX_OFFLINE_PRELOAD_CHAPTERS-1,rangeTo));
  const effectiveStartIndex=resolvedStartFrom==='range'
    ?Math.max(0,clampedRangeFrom-1)
    :resolvedStartFrom==='after-translated'
      ?afterTranslatedIdx
      :resolvedStartFrom==='current'&&currentIdx>=0
        ?currentIdx
        :0;
  const remaining=Math.max(0,chapters.length-effectiveStartIndex);
  const maxSelectable=Math.min(MAX_OFFLINE_PRELOAD_CHAPTERS,remaining);
  const effectiveCount=resolvedStartFrom==='range'
    ?Math.min(MAX_OFFLINE_PRELOAD_CHAPTERS,Math.max(0,clampedRangeTo-clampedRangeFrom+1))
    :maxSelectable>0?Math.max(1,Math.min(count,maxSelectable)):0;
  const targetChapters=useMemo(()=>chapters.slice(effectiveStartIndex,effectiveStartIndex+effectiveCount),[chapters,effectiveStartIndex,effectiveCount]);
  const existingInTarget=useMemo(()=>targetChapters.filter(c=>translatedChapterIds.has(c.id)).length,[targetChapters,translatedChapterIds]);
  const missingInTarget=Math.max(0,targetChapters.length-existingInTarget);

  function startPreload(){
    if(!targetChapters.length||!isAiModelId(model)||deleting)return;
    setDeleteNotice('');
    void offlinePreloadManager.start({
      bookId,
      chapterIds:targetChapters.map(c=>c.id),
      model,
      skipExisting,
    });
  }

  async function handleClearAll(){
    if(runningHere||deleting)return;
    setDeleting(true);
    setDeleteNotice('');
    try{
      await offlinePreloadStore.clearBook(bookId);
      offlinePreloadManager.bumpSummary();
      setDeleteNotice('Đã xóa toàn bộ chương AI tải trước của truyện này.');
    }finally{
      setDeleting(false);
    }
  }

  const badgeText=runningHere&&jobState
    ?`Đang tải ${jobState.aiDone}/${jobState.totalChapters}`
    :summary&&summary.chapterCount>0
      ?`${num.format(summary.chapterCount)} chương`
      :'';

  const firstTarget=targetChapters[0];
  const lastTarget=targetChapters.at(-1);
  const progress=jobState?progressRatio(jobState):undefined;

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
            value={resolvedStartFrom}
            disabled={runningHere||chapters.length===0}
            onChange={e=>{
              const v=e.target.value;
              if(v==='range'){
                const base=currentIdx>=0?currentIdx+1:1;
                setRangeFrom(base);
                setRangeTo(Math.min(chapters.length,base+Math.min(count,MAX_OFFLINE_PRELOAD_CHAPTERS)-1));
              }
              setStartFrom(v==='after-translated'||v==='current'||v==='first'||v==='range'?v:'auto');
            }}
          >
            {hasAfterTranslated&&<option value="after-translated">Sau chương đã dịch sẵn (#{afterTranslatedIdx+1})</option>}
            {hasResumePoint&&<option value="current">Từ chương đang đọc (#{currentIdx+1})</option>}
            <option value="first">Từ chương đầu tiên (#1)</option>
            {chapters.length>1&&<option value="range">Khoảng chương (#từ → #đến)</option>}
          </select>
        </label>
      </div>

      <div className="offline-preload-field">
        {resolvedStartFrom==='range'
          ?<>
            <span>Khoảng chương cần dịch (tối đa {MAX_OFFLINE_PRELOAD_CHAPTERS} chương/lượt)</span>
            <div className="offline-preload-count-row">
              <label>Từ #<input className="offline-preload-count-input" type="number" aria-label="Từ chương" min={1} max={Math.max(1,chapters.length)} value={clampedRangeFrom} disabled={runningHere||chapters.length===0} onChange={e=>{const n=Math.floor(Number(e.target.value));if(Number.isFinite(n)){const from=Math.max(1,Math.min(chapters.length,n));setRangeFrom(from);if(rangeTo<from)setRangeTo(from);}}}/></label>
              <label>Đến #<input className="offline-preload-count-input" type="number" aria-label="Đến chương" min={clampedRangeFrom} max={Math.min(chapters.length||1,clampedRangeFrom+MAX_OFFLINE_PRELOAD_CHAPTERS-1)} value={clampedRangeTo} disabled={runningHere||chapters.length===0} onChange={e=>{const n=Math.floor(Number(e.target.value));if(Number.isFinite(n))setRangeTo(Math.max(clampedRangeFrom,Math.min(chapters.length,clampedRangeFrom+MAX_OFFLINE_PRELOAD_CHAPTERS-1,n)));}}/></label>
            </div>
          </>
          :<>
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
          </>}
        {firstTarget&&lastTarget
          ?<p className="offline-preload-range">
            Phạm vi: <strong>{firstTarget.displayTitle||firstTarget.title}</strong>
            {targetChapters.length>1?<> → <strong>{lastTarget.displayTitle||lastTarget.title}</strong></>:null}
            {' '}({num.format(targetChapters.length)} chương · {num.format(missingInTarget)} chưa dịch, {num.format(existingInTarget)} đã có bản dịch · dùng cố định {aiModelLabel(model)})
          </p>
          :<p className="offline-preload-range">Truyện chưa có chương để tải trước.</p>}
        {existingInTarget>0&&<label className="check">
          <input type="checkbox" checked={skipExisting} disabled={runningHere} onChange={e=>setSkipExisting(e.target.checked)}/>
          Bỏ qua {num.format(existingInTarget)} chương đã có bản dịch (chỉ dịch {num.format(missingInTarget)} chương còn thiếu)
        </label>}
      </div>

      <p className="offline-preload-note">
        Tiếp tục chạy nền khi bạn chuyển sang đọc hoặc ẩn ứng dụng; khi mất mạng, các chương AI đã tải vẫn mở đọc và sửa Name bình thường rồi tự đồng bộ khi có mạng lại.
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
          <span>AI {num.format(jobState.aiDone)}/{num.format(jobState.totalChapters)}</span>
        </div>
        {jobState.phase==='ai'&&progress&&<progress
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
            disabled={!targetChapters.length||!modelLoaded||deleting}
            onClick={startPreload}
          >
            Bắt đầu tải {num.format(targetChapters.length)} chương AI
          </button>}
        {webNotif==='default'&&<button type="button" onClick={()=>void requestWebNotificationPermission().then(()=>setWebNotif(webNotificationPermission()))}>
          Bật thông báo nền
        </button>}
      </div>

      {summary&&summary.chapterCount>0&&<div className="offline-preload-stored">
        <div className="offline-preload-stored-meta">
          <strong>Đã lưu offline trên thiết bị</strong>
          <span>{num.format(summary.chapterCount)} chương AI ({formatBytes(summary.chapterBytes)})</span>
          {summary.models.length>0&&<span>Mô hình đã lưu: {summary.models.map(m=>aiModelLabel(m)).join(', ')}</span>}
        </div>
        <div className="offline-preload-stored-actions">
          <button type="button" className="btn-danger" disabled={runningHere||deleting} onClick={()=>void handleClearAll()}>
            {deleting?'Đang xóa…':'Xóa tất cả tải trước'}
          </button>
        </div>
      </div>}
    </div>
  </details>;
}
