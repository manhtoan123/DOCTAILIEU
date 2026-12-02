import {useEffect,useMemo,useRef,useState} from 'react';
import type {Chapter,NameEntry} from '../../../core/domain';
import {errorText} from '../../../shared/components/common';
import type {ReadingAiSettings} from '../../ai/types/ai-settings-type';
import type {AiTranslateClientResponse} from '../../ai/services/ai-translate';
import {
  readIgnoredQaIds,
  scanAiTranslationQa,
  writeIgnoredQaIds,
  type AiQaIssue,
} from '../../ai/services/ai-translation-qa';
import {
  applySegmentRetranslation,
  previewSegmentRetranslation,
  undoSegmentRetranslation,
  type SegmentRetranslatePreview,
  type SegmentUndoSnapshot,
} from '../../ai/services/ai-segment-retranslate';
import {ReaderAiToolPanel} from './ReaderAiToolPanel';

interface Props {
  bookId:string;
  chapter:Chapter;
  currentResponse:AiTranslateClientResponse;
  translatedText:string;
  translatedNodes?:string[];
  convertText?:string;
  names:readonly NameEntry[];
  settings:ReadingAiSettings;
  onJumpToSegment:(segmentIndex:number)=>void;
  onApplied:(nextResponse:AiTranslateClientResponse,nextNodes?:string[])=>void;
  onClose:()=>void;
  notify:(message:string)=>void;
}

export default function ReaderQaPanel({
  bookId,
  chapter,
  currentResponse,
  translatedText,
  translatedNodes,
  convertText,
  names,
  settings,
  onJumpToSegment,
  onApplied,
  onClose,
  notify,
}:Props){
  const [ignoredIds,setIgnoredIds]=useState<Set<string>>(()=>readIgnoredQaIds(bookId));
  const [showIgnored,setShowIgnored]=useState(false);
  const [busyIssueId,setBusyIssueId]=useState('');
  const [preview,setPreview]=useState<SegmentRetranslatePreview>();
  const [undo,setUndo]=useState<SegmentUndoSnapshot>();
  const [error,setError]=useState('');
  const abortRef=useRef<AbortController>(undefined);

  useEffect(()=>{
    setIgnoredIds(readIgnoredQaIds(bookId));
    setPreview(undefined);
    setError('');
  },[bookId,chapter.id,chapter.revision]);

  useEffect(()=>()=>{abortRef.current?.abort();},[]);

  const allIssues=useMemo(()=>scanAiTranslationQa({
    bookId,
    chapter,
    translatedText,
    translatedNodes,
    textMap:currentResponse.textMap,
    convertText,
    names,
  }),[bookId,chapter,translatedText,translatedNodes,currentResponse.textMap,convertText,names]);

  const activeIssues=useMemo(()=>allIssues.filter(issue=>!ignoredIds.has(issue.id)),[allIssues,ignoredIds]);
  const visibleIssues=showIgnored?allIssues:activeIssues;

  function toggleIgnore(id:string){
    setIgnoredIds(old=>{
      const next=new Set(old);
      if(next.has(id))next.delete(id);
      else next.add(id);
      writeIgnoredQaIds(bookId,next);
      return next;
    });
  }

  async function handleRetranslate(issue:AiQaIssue){
    if(busyIssueId)return;
    abortRef.current?.abort();
    const controller=new AbortController();
    abortRef.current=controller;
    setBusyIssueId(issue.id);
    setError('');
    setPreview(undefined);
    try{
      const next=await previewSegmentRetranslation({
        bookId,
        chapter,
        segment:issue.segment,
        currentResponse,
        settings,
        names,
        signal:controller.signal,
      });
      if(!controller.signal.aborted)setPreview(next);
    }catch(err){
      if(!(err instanceof DOMException&&err.name==='AbortError'))setError(errorText(err));
    }finally{
      if(abortRef.current===controller)abortRef.current=undefined;
      setBusyIssueId('');
    }
  }

  async function handleApply(){
    if(!preview||busyIssueId)return;
    setBusyIssueId('apply');
    setError('');
    try{
      const applied=await applySegmentRetranslation({
        preview,
        currentResponse,
        currentNodes:translatedNodes,
      });
      setPreview(undefined);
      setUndo(applied.undo);
      onApplied(applied.nextResponse,applied.nextNodes);
      notify(`Đã cập nhật đoạn #${preview.segment.index+1}.`);
    }catch(err){
      setError(errorText(err));
    }finally{
      setBusyIssueId('');
    }
  }

  async function handleUndo(){
    if(!undo||busyIssueId)return;
    setBusyIssueId('undo');
    setError('');
    try{
      const restored=await undoSegmentRetranslation({
        undo,
        currentResponse,
      });
      setUndo(undefined);
      onApplied(restored.restoredResponse,restored.restoredNodes);
      notify('Đã hoàn tác đoạn vừa sửa.');
    }catch(err){
      setError(errorText(err));
    }finally{
      setBusyIssueId('');
    }
  }

  return <ReaderAiToolPanel
    title="Kiểm tra bản dịch (QA cục bộ)"
    className="reader-qa-panel"
    closeLabel="Đóng kiểm tra bản dịch"
    closeDisabled={busyIssueId==='apply'||busyIssueId==='undo'}
    onClose={()=>{abortRef.current?.abort();onClose();}}
    toolbar={<>
      <span className="muted">Cảnh báo: <strong>{activeIssues.length}</strong>{allIssues.length>activeIssues.length?` (+${allIssues.length-activeIssues.length} đã bỏ qua)`:''}</span>
      {allIssues.length>activeIssues.length&&<button type="button" onClick={()=>setShowIgnored(v=>!v)}>{showIgnored?'Ẩn mục bỏ qua':'Hiện mục bỏ qua'}</button>}
      {undo&&<button type="button" disabled={!!busyIssueId} onClick={()=>void handleUndo()}>Hoàn tác sửa vừa rồi</button>}
    </>}
  >
    {error&&<p className="ai-warning" role="alert">{error}</p>}
    {preview&&<div className="qa-preview-box" role="region" aria-label="Xem trước dịch lại đoạn">
      <strong>Xem trước đoạn #{preview.segment.index+1} ({preview.model})</strong>
      <div className="qa-compare-grid">
        <div><small className="muted">Trước</small><p>{preview.beforeText}</p></div>
        <div><small className="muted">Sau</small><p>{preview.afterText}</p></div>
      </div>
      <div className="ai-actions">
        <button type="button" className="primary" disabled={!!busyIssueId} onClick={()=>void handleApply()}>Áp dụng đoạn này</button>
        <button type="button" disabled={!!busyIssueId} onClick={()=>setPreview(undefined)}>Hủy xem trước</button>
      </div>
    </div>}
    {visibleIssues.length===0
      ?<p className="muted qa-empty">Không phát hiện cảnh báo nào trong chương này (quét cục bộ ngoại tuyến).</p>
      :<ul className="qa-issue-list" aria-label="Danh sách cảnh báo QA">
        {visibleIssues.map(issue=>{
          const ignored=ignoredIds.has(issue.id);
          return <li key={issue.id} className={`qa-issue-item${ignored?' qa-issue-ignored':''}`}>
            <div className="qa-issue-head">
              <strong>{issue.title}</strong>
              <span className="muted">{issue.detail}</span>
            </div>
            <div className="qa-compare-grid">
              <div><small className="muted">Bản gốc</small><p>{issue.sourceExcerpt}</p></div>
              {issue.convertExcerpt&&<div><small className="muted">Convert</small><p>{issue.convertExcerpt}</p></div>}
              <div><small className="muted">Bản AI</small><p>{issue.translatedExcerpt}</p></div>
            </div>
            <div className="qa-issue-actions">
              <button type="button" onClick={()=>onJumpToSegment(issue.segmentIndex)}>Nhảy tới</button>
              <button
                type="button"
                className="primary"
                disabled={!issue.canRetranslate||!!busyIssueId}
                title={issue.reasonCannotRetranslate}
                onClick={()=>void handleRetranslate(issue)}
              >{busyIssueId===issue.id?'Đang dịch lại…':'Dịch lại đoạn'}</button>
              <button type="button" onClick={()=>toggleIgnore(issue.id)}>{ignored?'Bỏ ẩn':'Bỏ qua'}</button>
            </div>
          </li>;
        })}
      </ul>}
  </ReaderAiToolPanel>;
}
