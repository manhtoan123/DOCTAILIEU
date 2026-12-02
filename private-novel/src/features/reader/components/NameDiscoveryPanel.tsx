import {useEffect, useRef, useState} from 'react';
import type {Chapter, NameEntry} from '../../../core/domain';
import {activeChapter, db} from '../../../core/db';
import {errorText} from '../../../shared/components/common';
import {AI_MODELS, DEFAULT_AI_MODEL, normalizeAiModel} from '../../ai/types/ai-models';
import {AiNameDiscoveryRun, AI_NAME_PROMPT_KEY, DEFAULT_AI_NAME_PROMPT, type AiNameCandidate, type NameDiscoveryProgress, type SkippedNamePart} from '../../ai/services/ai-name-discovery';
import {saveDiscoveredNames} from '../../ai/services/save-discovered-names';
import {AI_TOOL_REQUEST_LIMIT} from '../../ai/services/ai-scheduler';
import type {AiPartsControl} from '../../ai/services/ai-parts';
import {normalizeLibrarySearch} from '../../library/services/library-search';
import {canonicalNameKey, displayNameKey, formatNameEntry, formatNameList, parseNameEntry} from '../../names-convert/services/name-format';
import {readNameScope, saveScopedBookNames} from '../../names-convert/services/scoped-names';
import '../styles/name-discovery.css';

export const MAX_MULTI_CHAPTER_NAME_SCAN=20;
export type NameDiscoveryChapterMeta=Pick<Chapter,'id'|'title'|'order'|'displayTitle'>;
export interface NameDiscoveryInput {bookId:string;chapterId:string;revision:number;source:string;title:string;model:string;album:string|null;names:NameEntry[];chapters?:NameDiscoveryChapterMeta[]}
export interface NameDiscoveryPanelProps {
  input: NameDiscoveryInput;
  control: AiPartsControl;
  onClose: () => void;
  maxConcurrency?: 2 | typeof AI_TOOL_REQUEST_LIMIT;
  actionLabel?: string;
  destinationLabel?: string;
  idleHint?: string;
  onApplySelected?: (selected: AiNameCandidate[]) => Promise<{message?:string;appliedKeys?:string[]}|void> | {message?:string;appliedKeys?:string[]}|void;
}
interface NameCitation {chapterLabel:string;paragraphIndex:number;excerpt:string}
interface Candidate extends AiNameCandidate {id:string;selected:boolean;citations?:NameCitation[]}

function findCitation(text:string,key:string,chapterLabel:string):NameCitation|undefined{
  const needle=canonicalNameKey(key);
  if(!needle)return undefined;
  const paragraphs=text.split(/\r?\n/);
  for(let i=0;i<paragraphs.length;i++){
    const idx=paragraphs[i].indexOf(needle);
    if(idx>=0){
      const start=Math.max(0,idx-24),end=Math.min(paragraphs[i].length,idx+needle.length+36);
      return {chapterLabel,paragraphIndex:i+1,excerpt:(start>0?'…':'')+paragraphs[i].slice(start,end).trim()+(end<paragraphs[i].length?'…':'')};
    }
  }
  return undefined;
}

function partLabel(id: string) {
  return 'Phần '+id.split('/').map(position => Number(position)+1).join('.');
}

export default function NameDiscoveryPanel({
  input,
  control,
  onClose,
  maxConcurrency = AI_TOOL_REQUEST_LIMIT,
  actionLabel,
  destinationLabel,
  idleHint,
  onApplySelected,
}: NameDiscoveryPanelProps) {
  const [rows, setRows] = useState<Candidate[]>([]);
  const [reports, setReports] = useState<Record<string,string>>({});
  const [progress, setProgress] = useState<NameDiscoveryProgress>();
  const [skipped, setSkipped] = useState<SkippedNamePart[]>([]);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');
  const [onlySelected, setOnlySelected] = useState(false);
  const [copyDraft, setCopyDraft] = useState<string | null>(null);
  const [model, setModel] = useState(normalizeAiModel(input.model) ?? DEFAULT_AI_MODEL);
  const chapters=input.chapters??[];
  const currentChapterPos=Math.max(0,chapters.findIndex(c=>c.id===input.chapterId));
  const [scopeMode,setScopeMode]=useState<'current'|'range'>('current');
  const [rangeFrom,setRangeFrom]=useState(()=>currentChapterPos+1);
  const [rangeTo,setRangeTo]=useState(()=>Math.min(chapters.length||1,currentChapterPos+5));
  const [completedChapterIds,setCompletedChapterIds]=useState<string[]>([]);
  const run = useRef<AiNameDiscoveryRun>(undefined);
  const alive = useRef(true);
  const locked = useRef(false);
  const stopRequested = useRef(false);
  const baseline = useRef(input.names);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; run.current?.cancel(); };
  }, []);

  useEffect(() => {
    if (rows.length === 0) setCopyDraft(null);
  }, [rows.length]);

  const clampedFrom=Math.max(1,Math.min(chapters.length||1,rangeFrom));
  const clampedTo=Math.max(clampedFrom,Math.min(chapters.length||1,clampedFrom+MAX_MULTI_CHAPTER_NAME_SCAN-1,rangeTo));
  const rangeTargets=scopeMode==='range'&&chapters.length>1?chapters.slice(clampedFrom-1,clampedTo):[];

  function mergeCandidates(found:AiNameCandidate[],chapterText:string,chapterLabel:string){
    setRows(old => {
      const existing = new Set(baseline.current.map(row => canonicalNameKey(row.key)));
      const map = new Map(old.map(row => [row.id, row]));
      for(const row of found){
        if(existing.has(canonicalNameKey(row.key)))continue;
        const id=JSON.stringify([row.key,row.value]);
        const citation=findCitation(chapterText,row.key,chapterLabel);
        const prior=map.get(id);
        if(prior){
          if(citation&&!(prior.citations??[]).some(c=>c.chapterLabel===citation.chapterLabel&&c.paragraphIndex===citation.paragraphIndex)){
            map.set(id,{...prior,citations:[...(prior.citations??[]),citation].slice(0,5)});
          }
        }else{
          map.set(id,{...row,id,selected:false,...(citation?{citations:[citation]}:{})});
        }
      }
      return [...map.values()].sort((a,b) =>
        Array.from(b.key).length - Array.from(a.key).length || a.key.localeCompare(b.key));
    });
  }

  async function start(retrySkipped: boolean) {
    if (locked.current) return;
    locked.current = true;
    stopRequested.current = false;
    setBusy(true);
    setError('');
    if(scopeMode==='range'&&rangeTargets.length>0){
      const doneSet=new Set(completedChapterIds);
      const pendingChapters=rangeTargets.filter(c=>!doneSet.has(c.id));
      if(!pendingChapters.length){
        locked.current=false;setBusy(false);setStatus('Đã quét hết khoảng chương đã chọn.');return;
      }
      setStatus(`Đang tìm Name theo khoảng (${doneSet.size}/${rangeTargets.length} chương)…`);
      try{
        const saved = await db.settings.get(AI_NAME_PROMPT_KEY);
        if (!alive.current) return;
        const prompt = typeof saved?.value === 'string' ? saved.value : DEFAULT_AI_NAME_PROMPT;
        let doneCount=doneSet.size;
        for(const meta of pendingChapters){
          if(stopRequested.current||!alive.current)throw new DOMException('Cancelled','AbortError');
          const ch=await activeChapter(input.bookId,meta.id);
          if(!ch||ch.bookId!==input.bookId)continue;
          const chapterLabel=ch.displayTitle||ch.title;
          setStatus(`Đang quét (${doneCount+1}/${rangeTargets.length}): ${chapterLabel}…`);
          const chapterRun=new AiNameDiscoveryRun({
            bookId:input.bookId,id:ch.id,revision:ch.revision,
            text:ch.text,title:input.title,names:baseline.current,
          },model,prompt,control,undefined,maxConcurrency);
          run.current=chapterRun;
          await chapterRun.run(p=>{
            if(alive.current)setProgress({total:rangeTargets.length,done:doneCount,skipped:p.skipped});
          },(found,report,part)=>{
            if(!alive.current)return;
            setReports(old=>({...old,[`${chapterLabel} · ${part.id}`]:report}));
            mergeCandidates(found,ch.text,chapterLabel);
          },model,false);
          doneSet.add(meta.id);
          doneCount=doneSet.size;
          if(alive.current){
            setCompletedChapterIds([...doneSet]);
            setProgress({total:rangeTargets.length,done:doneCount,skipped:0});
          }
        }
        if(alive.current)setStatus(`Đã quét xong ${rangeTargets.length} chương. Duyệt và chọn Name trước khi lưu.`);
      }catch(err){
        if(alive.current){
          const stopped=err instanceof DOMException&&err.name==='AbortError';
          setStatus(stopped?'Đã dừng quét nhiều chương. Các đề xuất được giữ lại để tiếp tục.':'Đã tạm dừng quét nhiều chương. Các đề xuất được giữ lại.');
          if(!stopped)setError(errorText(err));
        }
      }finally{
        run.current=undefined;
        locked.current=false;
        if(alive.current)setBusy(false);
      }
      return;
    }
    setStatus(retrySkipped ? 'Đang thử lại phần lỗi kỹ thuật…' : 'Đang tìm Name trong chương…');
    try {
      if (!run.current) {
        const saved = await db.settings.get(AI_NAME_PROMPT_KEY);
        if (!alive.current) return;
        if (stopRequested.current) throw new DOMException('Cancelled','AbortError');
        const prompt = typeof saved?.value === 'string' ? saved.value : DEFAULT_AI_NAME_PROMPT;
        run.current = new AiNameDiscoveryRun({
          bookId:input.bookId, id:input.chapterId, revision:input.revision,
          text:input.source, title:input.title, names:input.names,
        }, model, prompt, control, undefined, maxConcurrency);
      }
      const currentChapterLabel=chapters[currentChapterPos]?.displayTitle||chapters[currentChapterPos]?.title||'Chương hiện tại';
      const failures = await run.current.run(p => {
        if (alive.current) setProgress(p);
      }, (found, report, part) => {
        if (!alive.current) return;
        setReports(old => ({...old, [part.id]:report}));
        mergeCandidates(found,input.source,currentChapterLabel);
      }, model, retrySkipped);
      if (alive.current) {
        setStatus(failures.length ? 'Đã quét chương và bỏ qua phần lỗi.' : 'Đã quét chương.');
      }
    } catch (error) {
      if (alive.current) {
        const stopped = error instanceof DOMException && error.name === 'AbortError';
        setStatus(stopped ? 'Đã dừng. Các đề xuất được giữ lại.' : 'Đã tạm dừng. Các đề xuất được giữ lại.');
        if (!stopped) setError(errorText(error));
      }
    } finally {
      locked.current = false;
      if (alive.current) {
        setSkipped(run.current?.skippedParts() ?? []);
        setBusy(false);
      }
    }
  }

  async function save() {
    if (locked.current) return;
    locked.current = true;
    setSaving(true);
    setError('');
    try {
      const selected = rows.filter(row => row.selected);
      if (onApplySelected) {
        if (!selected.length) throw Error('Chọn ít nhất một Name trước khi áp dụng.');
        const outcome = await onApplySelected(selected.map(row => ({key:row.key,value:row.value})));
        if (!alive.current) return;
        const applied = new Set((outcome?.appliedKeys ?? selected.map(row => row.key)).map(canonicalNameKey));
        const additions = selected
          .filter(row => applied.has(canonicalNameKey(row.key)))
          .map((row, idx) => ({id:`applied:${idx}:${row.key}`,bookId:input.bookId,key:canonicalNameKey(row.key),value:row.value}));
        baseline.current = [...baseline.current, ...additions];
        setRows(old => old.filter(row => !applied.has(canonicalNameKey(row.key))));
        setOnlySelected(false);
        setStatus(outcome?.message ?? 'Đã thêm '+selected.length+' Name.');
      } else {
        await saveDiscoveredNames({...input,baseline:baseline.current}, selected);
        if (!alive.current) return;
        const scope = await readNameScope(input.bookId);
        if (alive.current) {
          baseline.current = scope.rows;
          const existing = new Set(scope.rows.map(row => canonicalNameKey(row.key)));
          setRows(old => old.filter(row => !existing.has(canonicalNameKey(row.key))));
          setOnlySelected(false);
          setStatus('Đã lưu '+selected.length+' Name.');
        }
      }
    } catch (error) {
      if (alive.current) setError(errorText(error));
    } finally {
      locked.current = false;
      if (alive.current) setSaving(false);
    }
  }

  function updateRow(target: Candidate, patch: Partial<Pick<Candidate,'selected'|'value'>>) {
    const key = canonicalNameKey(target.key);
    setRows(old => old.map(row => {
      if (row.id === target.id) return {...row,...patch};
      if (patch.selected && row.selected && canonicalNameKey(row.key) === key) return {...row,selected:false};
      return row;
    }));
  }

  const needle = normalizeLibrarySearch(query).replace(/^\$/,'');
  const selectedCount = rows.filter(row => row.selected).length;
  const visible = rows.filter(row => (!onlySelected || row.selected) &&
    (!needle || normalizeLibrarySearch(row.key+' '+row.value).includes(needle)));
  const formattedRows = formatNameList(rows);
  const copyText = copyDraft ?? formattedRows;
  const copyEdited = copyDraft !== null && copyDraft !== formattedRows;
  const scanned = scopeMode==='range'
    ?(rangeTargets.length>0&&rangeTargets.every(c=>completedChapterIds.includes(c.id)))
    :(!!progress && progress.done+progress.skipped === progress.total);
  const retrySkipped = scopeMode!=='range'&&scanned && skipped.some(part => part.retryable);
  const canStart = !scanned || retrySkipped;
  const startLabel = scopeMode==='range'
    ?(completedChapterIds.length>0?'Tiếp tục quét khoảng chương':`Quét ${rangeTargets.length} chương`)
    :(!progress ? 'Bắt đầu tìm Name' : retrySkipped ? 'Thử lại phần lỗi kỹ thuật' : 'Tiếp tục tìm Name');

  async function copyNameList() {
    if (!copyText.trim()) return;
    setError('');
    try {
      await navigator.clipboard.writeText(copyText);
      if (alive.current) setStatus('Đã sao chép danh sách $Name.');
    } catch (err) {
      if (alive.current) setError(errorText(err));
    }
  }

  async function importCopyList() {
    if (locked.current) return;
    setError('');
    const parsed: AiNameCandidate[] = [];
    const seen = new Set<string>();
    for (const rawLine of copyText.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const entry = parseNameEntry(trimmed);
      if (!entry || !entry[1] || entry[1].length > 4096) {
        setError(`Dòng không hợp lệ: "${trimmed.slice(0, 60)}". Dùng định dạng $ChữTrung=NghĩaViệt.`);
        return;
      }
      const [key, value] = entry;
      if (seen.has(key)) {
        setError(`Mỗi chữ Trung chỉ được có một nghĩa (trùng ${displayNameKey(key)}). Hãy xóa dòng trùng trước khi nhập.`);
        return;
      }
      seen.add(key);
      parsed.push({key, value});
    }
    if (!parsed.length) {
      setError('Chưa có dòng $Name=Nghĩa hợp lệ để nhập.');
      return;
    }
    locked.current = true;
    setSaving(true);
    try {
      if (onApplySelected) {
        const outcome = await onApplySelected(parsed);
        if (!alive.current) return;
        const applied = new Set((outcome?.appliedKeys ?? parsed.map(row => row.key)).map(canonicalNameKey));
        const additions = parsed
          .filter(row => applied.has(canonicalNameKey(row.key)))
          .map((row, idx) => ({id:`applied-copy:${idx}:${row.key}`,bookId:input.bookId,key:canonicalNameKey(row.key),value:row.value}));
        baseline.current = [...baseline.current, ...additions];
        setRows(old => old.filter(row => !applied.has(canonicalNameKey(row.key))));
        setCopyDraft(null);
        setOnlySelected(false);
        setStatus(outcome?.message ?? 'Đã thêm '+parsed.length+' Name.');
      } else {
        await saveScopedBookNames(input.bookId, parsed.map(r => formatNameEntry(r.key, r.value)).join('\n'), input.album);
        if (!alive.current) return;
        const scope = await readNameScope(input.bookId);
        if (alive.current) {
          baseline.current = scope.rows;
          const existing = new Set(scope.rows.map(row => canonicalNameKey(row.key)));
          setRows(old => old.filter(row => !existing.has(canonicalNameKey(row.key))));
          setCopyDraft(null);
          setOnlySelected(false);
          setStatus('Đã nhập '+parsed.length+' Name vào '+(input.album ? 'Album '+input.album : 'truyện')+'.');
        }
      }
    } catch (err) {
      if (alive.current) setError(errorText(err));
    } finally {
      locked.current = false;
      if (alive.current) setSaving(false);
    }
  }

  return <section className="name-discovery" aria-label="Tìm và dịch Name">
    <header>
      <strong>Tìm và dịch Name</strong>
      <button className="name-discovery-icon" type="button" aria-label="Đóng tìm Name" disabled={saving} onClick={onClose}>×</button>
    </header>
    <div className="name-discovery-toolbar">
      <select aria-label="Model tìm Name" value={model} disabled={busy || saving || !canStart}
        onChange={event => setModel(normalizeAiModel(event.target.value) ?? DEFAULT_AI_MODEL)}>
        {AI_MODELS.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select>
      {chapters.length>1&&<select aria-label="Phạm vi tìm Name" value={scopeMode} disabled={busy||saving} onChange={e=>{const next=e.target.value==='range'?'range':'current';setScopeMode(next);setProgress(undefined);setCompletedChapterIds([]);run.current=undefined;}}>
        <option value="current">Chương hiện tại</option>
        <option value="range">Nhiều chương (tối đa {MAX_MULTI_CHAPTER_NAME_SCAN})</option>
      </select>}
      {busy ? <button onClick={() => { stopRequested.current = true; run.current?.cancel(); }}>Dừng tìm Name</button>
        : canStart && <button className="name-discovery-primary" disabled={saving} onClick={() => void start(retrySkipped)}>{startLabel}</button>}
    </div>
    {scopeMode==='range'&&chapters.length>1&&<div className="name-discovery-range" role="group" aria-label="Khoảng chương tìm Name">
      <label>Từ #<input type="number" aria-label="Từ chương tìm Name" min={1} max={chapters.length} value={clampedFrom} disabled={busy||saving} onChange={e=>{const n=Math.floor(Number(e.target.value));if(Number.isFinite(n)){const from=Math.max(1,Math.min(chapters.length,n));setRangeFrom(from);if(rangeTo<from)setRangeTo(from);setCompletedChapterIds([]);}}}/></label>
      <label>Đến #<input type="number" aria-label="Đến chương tìm Name" min={clampedFrom} max={Math.min(chapters.length,clampedFrom+MAX_MULTI_CHAPTER_NAME_SCAN-1)} value={clampedTo} disabled={busy||saving} onChange={e=>{const n=Math.floor(Number(e.target.value));if(Number.isFinite(n)){setRangeTo(Math.max(clampedFrom,Math.min(chapters.length,clampedFrom+MAX_MULTI_CHAPTER_NAME_SCAN-1,n)));setCompletedChapterIds([]);}}}/></label>
      <small className="muted">Quét tuần tự {rangeTargets.length} chương, chỉ lưu mục bạn đánh dấu.</small>
    </div>}
    {!scanned && <small>Tối đa {maxConcurrency} phần song song khi có đủ key.</small>}
    {progress && <div className="name-discovery-progress">
      <progress aria-label="Tiến độ tìm Name" value={progress.done+progress.skipped} max={progress.total}/>
      <small>{progress.done}/{progress.total} phần xong{progress.skipped > 0 && ' · '+progress.skipped+' bỏ qua'}</small>
    </div>}
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
    {skipped.length > 0 && <details>
      <summary>Xem phần đã bỏ qua</summary>
      <ul>{skipped.map(({part,message}) => <li key={part.id}>{partLabel(part.id)} · {message}</li>)}</ul>
    </details>}

    {rows.length > 0 ? <div className="name-discovery-results">
      <div className="name-discovery-filters">
        <div className="name-discovery-search">
          <input type="search" aria-label="Lọc Name đề xuất" placeholder="Tìm chữ Trung hoặc nghĩa Việt" value={query}
            onChange={event => setQuery(event.target.value)}/>
          {query && <button className="name-discovery-icon" type="button" aria-label="Xóa bộ lọc"
            onClick={event => { event.currentTarget.parentElement?.querySelector('input')?.focus(); setQuery(''); }}>×</button>}
        </div>
        <button aria-pressed={onlySelected} onClick={() => setOnlySelected(!onlySelected)}>Đã chọn ({selectedCount})</button>
      </div>
      <small aria-live="polite">{visible.length === rows.length ? rows.length : visible.length+'/'+rows.length} đề xuất · Mỗi chữ Trung chọn một nghĩa</small>
      {visible.length > 0 ? <div className="name-discovery-list">
        {visible.map(row => (
          <div className="name-discovery-row" data-selected={row.selected} key={row.id}>
            <label><input type="checkbox" disabled={saving} aria-label={'Chọn '+displayNameKey(row.key)} checked={row.selected}
              onChange={event => updateRow(row,{selected:event.target.checked})}/><span>{displayNameKey(row.key)}</span></label>
            <input aria-label={'Nghĩa '+displayNameKey(row.key)} value={row.value} maxLength={4096} disabled={saving}
              onChange={event => updateRow(row,{value:event.target.value})}/>
            {row.citations&&row.citations.length>0&&<small className="name-discovery-citation">{row.citations.map(c=>`${c.chapterLabel} · Đ${c.paragraphIndex}: “${c.excerpt}”`).join(' | ')}</small>}
          </div>
        ))}
      </div> : <p>{onlySelected && !selectedCount ? 'Chưa chọn Name nào.' : 'Không có Name khớp bộ lọc.'}</p>}
      <div className="name-discovery-save">
        <button className="name-discovery-primary" disabled={busy || saving || !selectedCount} onClick={() => void save()}>
          {saving ? 'Đang lưu…' : (actionLabel ?? 'Lưu Name đã chọn')}
        </button>
        <small>{destinationLabel ?? (input.album ? 'Kho Name Album '+input.album : 'Kho Name riêng của truyện')}</small>
      </div>
      <details><summary>Danh sách $Name để sao chép</summary>
        <div className="name-discovery-copy">
          <textarea
            aria-label="Danh sách Name đề xuất"
            rows={6}
            value={copyText}
            onChange={event => {
              const next = event.target.value;
              setCopyDraft(next === formattedRows ? null : next);
            }}
          />
          <div className="name-discovery-copy-actions">
            <button type="button" className="name-discovery-primary" disabled={busy || saving || !copyText.trim()} onClick={() => void importCopyList()}>
              {saving ? 'Đang nhập…' : (onApplySelected ? (actionLabel ?? 'Thêm vào Name tạm') : 'Nhập vào truyện')}
            </button>
            <button type="button" disabled={!copyText.trim()} onClick={() => void copyNameList()}>Sao chép danh sách</button>
            {copyEdited && <button type="button" disabled={saving} onClick={() => setCopyDraft(null)}>Đặt lại theo đề xuất</button>}
          </div>
        </div>
      </details>
    </div> : <p>{scanned ? 'Chưa có đề xuất Name.' : (idleHint ?? 'Quét chương đang mở. Bạn duyệt đề xuất trước khi lưu.')}</p>}
    {Object.keys(reports).length > 0 && <details>
      <summary>Giải thích của AI</summary>
      {Object.entries(reports).map(([id,report]) => <details key={id}><summary>{partLabel(id)}</summary><pre>{report}</pre></details>)}
    </details>}
  </section>;
}
