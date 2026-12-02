import {useEffect,useRef,useState,useSyncExternalStore,type ReactNode} from 'react';
import {useLiveQuery} from 'dexie-react-hooks';
import {errorText} from '../../../shared/components/common';
import {currentPromptChoice} from '../prompt/prompt-list';
import {getPromptStock,readStoredPromptStock} from '../prompt/prompt-stock';
import {aiDivisionReasonText} from '../services/ai-division';
import {aiModelLabel} from '../services/ai-hybrid-prompt';
import type {AiPartsProgress} from '../services/ai-parts';
import type {AiPrewarmQueueStatus} from '../services/ai-prewarm-queue';
import {aiBookSettingsKey,queueAiSettings,type ReadingAiSettings} from '../services/ai-reading';
import {offlinePreloadManager} from '../services/offline-preload-runner';
import type {AiChapterView} from '../types/ai-chapter-view';
import {readReaderAiPreferences,selectReaderPrompt,setReaderModel,setReaderSplitParts} from '../types/ai-reader-settings';
import {AiAttemptHistory} from './AiAttemptHistory';
import {AiModelChoice} from './AiModelChoice';

export type ChapterModelView = AiChapterView;

export interface AiPrewarmChapterView {
  offset: number;
  label: string;
  chapterTitle?: string;
  view: ChapterModelView;
  retryAt?: number;
}

export interface AiJobView {
  target: string;
  status: string;
  model?: string;
  progress?: AiPartsProgress;
  error?: string;
  retryIn?: number;
  configuration?: 'keys' | 'settings';
  history?: string[];
  errorCode?: string;
  requestId?: string;
}

export interface AiPanelContentProps {
  bookId: string;
  current: ChapterModelView;
  next: ChapterModelView;
  prewarmViews?: AiPrewarmChapterView[];
  job: AiJobView;
  prewarmQueue?: AiPrewarmQueueStatus;
  preload: boolean;
  onPreloadChange: (value: boolean) => void;
  onOpenSettings: () => void;
  onSettingsChange: (settings: ReadingAiSettings, defer?: boolean) => void;
  notify: (message: string) => void;
  onStop?: () => void;
  onRetry?: () => void;
  onPauseRetry?: () => void;
  onRetranslate?: () => void;
  canRetranslate?: boolean;
  onOpenOfflinePreload?: () => void;
}

function ModelSummaryRow({
  label,
  view,
  action,
  extra,
}: {
  label: string;
  view: ChapterModelView;
  action?: ReactNode;
  extra?: string;
}) {
  return (
    <div className="ai-model-row" aria-label={label}>
      <span>{label}</span>
      <div className="ai-model-row-main">
        <div>
          <strong>{view.model || view.label}</strong>
          {view.model && (
            <small role="status">
              <span className={`ai-state-dot${view.phase === 'running' ? ' loading' : ''}`} aria-hidden="true"/>
              {view.label}
              {view.progress ? ` · ${view.progress.done}/${view.progress.total} phần` : ''}
              {extra ? ` · ${extra}` : ''}
            </small>
          )}
        </div>
        {action}
      </div>
    </div>
  );
}

function DivisionMeta({
  label,
  view,
  chapterTitle,
  alwaysShowHistory,
  retryAt,
  now,
}: {
  label: string;
  view: ChapterModelView;
  chapterTitle?: string;
  alwaysShowHistory?: boolean;
  retryAt?: number;
  now: number;
}) {
  const dotClass = `ai-state-dot${
    view.phase === 'running'
      ? ' loading'
      : view.phase === 'waiting' || view.phase === 'stopped' || view.phase === 'needs_config'
        ? ' waiting'
        : view.phase === 'idle' && view.content === 'absent'
          ? ' idle'
          : ''
  }`;
  const liveWait =
    retryAt && retryAt > now && view.phase === 'waiting'
      ? `Chờ thử lại · ${Math.max(1, Math.ceil((retryAt - now) / 1000))} giây`
      : view.label;
  const stateText = view.model ? `${view.model} · ${liveWait}` : liveWait;
  const showHistory = alwaysShowHistory || Boolean(view.workId) || view.content !== 'absent' || view.phase !== 'idle';
  return (
    <div className="ai-division-meta">
      <div className="ai-division-head">
        <h4>{label}</h4>
        <span className="ai-division-state">
          <span className={dotClass} aria-hidden="true"/>
          {stateText}
        </span>
      </div>
      {chapterTitle && (
        <small className="ai-division-title" title={chapterTitle}>
          {chapterTitle}
        </small>
      )}
      {view.progress ? (
        <small className="ai-division-count">
          {view.progress.done}/{view.progress.total} phần hoàn tất
        </small>
      ) : view.division ? (
        <small className="ai-division-count">{view.division.parts} phần</small>
      ) : view.content === 'complete' ? (
        <small>Chưa lưu thông tin chia phần</small>
      ) : null}
      {view.division && view.division.reasons.length > 0 && (
        <small className="ai-division-reason">{aiDivisionReasonText(view.division)}</small>
      )}
      {showHistory && <AiAttemptHistory workId={view.workId} label={label}/>}
    </div>
  );
}

export function AiPanelContent({
  bookId,
  current,
  next,
  prewarmViews,
  job,
  prewarmQueue,
  preload,
  onPreloadChange,
  onOpenSettings,
  onSettingsChange,
  notify,
  onStop,
  onRetry,
  onPauseRetry,
  onRetranslate,
  canRetranslate,
  onOpenOfflinePreload,
}: AiPanelContentProps) {
  const alive = useRef(false);
  const operation = useRef(0);
  const modelOperation = useRef(0);
  const busyRef = useRef(false);
  const [splitOverride, setSplitOverride] = useState<boolean | undefined>(undefined);
  const [modelOverride, setModelOverride] = useState<{model: string; modelMode: 'auto' | 'fixed'} | undefined>(undefined);
  const [modelPending, setModelPending] = useState(0);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyNow, setHistoryNow] = useState(Date.now());

  const hasCountdown = historyOpen && (prewarmViews?.some(item => item.retryAt && item.retryAt > Date.now()) ?? false);
  useEffect(() => {
    if (!hasCountdown) return;
    setHistoryNow(Date.now());
    const timer = setInterval(() => setHistoryNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasCountdown]);

  const offlineRunning = useSyncExternalStore(
    listener => offlinePreloadManager.subscribe(listener),
    () => offlinePreloadManager.isRunning(bookId),
  );
  const offlineState = useSyncExternalStore(
    listener => offlinePreloadManager.subscribe(listener),
    () => offlinePreloadManager.getState(bookId),
  );

  useEffect(() => {
    alive.current = true;
    void getPromptStock()
      .then(() => {
        if (alive.current) setReady(true);
      })
      .catch(e => {
        if (alive.current) setError(errorText(e));
      });
    return () => {
      alive.current = false;
      operation.current++;
      modelOperation.current++;
      setModelOverride(undefined);
      setModelPending(0);
    };
  }, [bookId]);

  const state = useLiveQuery(async () => {
    if (!ready) return;
    try {
      const [stock, preferences] = await Promise.all([
        readStoredPromptStock(),
        queueAiSettings(aiBookSettingsKey(bookId), () => readReaderAiPreferences(bookId)),
      ]);
      return {stock, settings: preferences.settings, chosenId: preferences.chosenId, error: ''};
    } catch (e) {
      return {error: errorText(e)};
    }
  }, [ready, bookId]);

  useEffect(() => {
    if (!busy && splitOverride !== undefined && !!state?.settings?.splitParts === splitOverride) {
      setSplitOverride(undefined);
    }
  }, [state, busy, splitOverride]);

  useEffect(() => {
    if (
      modelPending === 0 &&
      modelOverride !== undefined &&
      state?.settings?.model === modelOverride.model &&
      (state?.settings?.modelMode ?? 'fixed') === modelOverride.modelMode
    ) {
      setModelOverride(undefined);
    }
  }, [state, modelPending, modelOverride]);

  const effectiveSettings = state?.settings
    ? {
        ...state.settings,
        ...(modelOverride ? {model: modelOverride.model, modelMode: modelOverride.modelMode, fallbackModels: []} : {}),
        ...(splitOverride !== undefined ? {splitParts: splitOverride} : {}),
      }
    : undefined;

  const choice = state?.settings
    ? currentPromptChoice(state.stock, bookId, state.settings, state.chosenId)
    : {profiles: [], value: '', label: 'Đang tải prompt…', savedVersion: false};

  const activePrewarmLabel = prewarmQueue?.activeModel ? ` (${aiModelLabel(prewarmQueue.activeModel)})` : '';
  const nextQueueExtra =
    prewarmQueue && prewarmQueue.totalCount > 1
      ? prewarmQueue.activeOffset !== undefined && prewarmQueue.activeOffset > 0
        ? `Sẵn ${prewarmQueue.readyCount}/${prewarmQueue.totalCount} · ${prewarmQueue.retrying ? 'thử lại' : 'đang dịch'} +${prewarmQueue.activeOffset + 1}${activePrewarmLabel}`
        : prewarmQueue.readyCount > 0
          ? `Sẵn ${prewarmQueue.readyCount}/${prewarmQueue.totalCount} chương`
          : undefined
      : undefined;

  async function choose(id: string) {
    if (!id || busyRef.current || !state?.settings) return;
    const ticket = ++operation.current;
    busyRef.current = true;
    setBusy(true);
    try {
      const settings = await selectReaderPrompt(id, bookId);
      if (alive.current && operation.current === ticket) {
        onSettingsChange(settings, current.content === 'complete');
      }
    } catch (e) {
      if (alive.current) notify(errorText(e));
    } finally {
      if (alive.current && operation.current === ticket) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }

  async function chooseModel(model: string, modelMode: 'auto' | 'fixed') {
    if (!effectiveSettings) return;
    const prevMode = effectiveSettings.modelMode ?? 'fixed';
    if (effectiveSettings.model === model && prevMode === modelMode) return;
    const ticket = ++modelOperation.current;
    const nextOptimistic = {...effectiveSettings, model, modelMode, fallbackModels: []};
    setModelOverride({model, modelMode});
    setModelPending(count => count + 1);
    onSettingsChange(nextOptimistic, current.content === 'complete');
    try {
      const settings = await setReaderModel(bookId, model, modelMode);
      if (alive.current && modelOperation.current === ticket) {
        onSettingsChange(settings, current.content === 'complete');
      }
    } catch (e) {
      if (alive.current && modelOperation.current === ticket) {
        setModelOverride(undefined);
        if (state?.settings) onSettingsChange(state.settings, current.content === 'complete');
        notify(errorText(e));
      }
    } finally {
      if (alive.current) {
        setModelPending(count => Math.max(0, count - 1));
      }
    }
  }

  async function toggleSplit(enabled: boolean) {
    if (busyRef.current || !state?.settings) return;
    const ticket = ++operation.current;
    busyRef.current = true;
    setSplitOverride(enabled);
    setBusy(true);
    try {
      const settings = await setReaderSplitParts(bookId, enabled);
      if (alive.current && operation.current === ticket) {
        onSettingsChange(settings, true);
      }
    } catch (e) {
      if (alive.current) {
        setSplitOverride(undefined);
        notify(errorText(e));
      }
    } finally {
      if (alive.current && operation.current === ticket) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }

  return (
    <>
      <div className="reader-panel-body">
        {offlineRunning && offlineState && (
          <section className="ai-offline-banner" aria-label="Tiến độ tải trước offline">
            <p role="status">{offlineState.message}</p>
            <button type="button" onClick={() => offlinePreloadManager.stop(bookId)}>
              Dừng tải trước
            </button>
          </section>
        )}
        <section className="ai-model-summary" data-cols={next.unavailable ? '1' : '2'} aria-label="Model dịch chương">
          <ModelSummaryRow
            label="Chương này"
            view={current}
            action={
              onRetranslate && canRetranslate && current.phase !== 'running' ? (
                <button
                  type="button"
                  className="ai-retranslate-btn"
                  aria-label="Dịch lại chương này"
                  disabled={busy}
                  onClick={onRetranslate}
                >
                  ↻ Dịch lại
                </button>
              ) : undefined
            }
          />
          {!next.unavailable && <ModelSummaryRow label="Chương sau" view={next} extra={nextQueueExtra}/>}
        </section>
        {(job.error || onPauseRetry || onStop) && (
          <section className="ai-compact-job" aria-label="Điều khiển lượt dịch">
            {job.error && <p role="status">{job.error}</p>}
            {job.retryIn !== undefined && <small>Tự thử lại sau {job.retryIn} giây</small>}
            <div className="ai-actions">
              {onStop && <button onClick={onStop}>{job.target === 'Chương sau' ? 'Dừng chương sau' : 'Dừng chương này'}</button>}
              {onRetry && (
                <button onClick={onRetry}>
                  {job.progress?.done || job.progress?.half === 2 ? 'Tiếp tục phần còn thiếu' : 'Thử lại AI'}
                </button>
              )}
              {job.configuration && job.error && (
                <button onClick={onOpenSettings}>
                  {job.configuration === 'keys' ? 'Kiểm tra API keys' : 'Sửa cấu hình AI'}
                </button>
              )}
              {onPauseRetry && (
                <button onClick={onPauseRetry}>{job.target === 'Chương sau' ? 'Dừng chương sau' : 'Dừng chương này'}</button>
              )}
            </div>
            {job.error && !!(job.errorCode || job.history?.length) && (
              <details className="ai-job-details">
                <summary>Chi tiết lỗi</summary>
                {!!job.history?.length && <p>{job.history.join(' → ')}</p>}
                {job.errorCode && <code>{job.errorCode}</code>}
                {job.requestId && <small>{job.requestId}</small>}
              </details>
            )}
          </section>
        )}
        <label className="ai-current-prompt">
          Prompt đang dùng
          <select
            aria-label="Chọn prompt"
            value={choice.value}
            disabled={busy || !state?.settings}
            onChange={e => void choose(e.target.value)}
          >
            <option value="">
              {choice.value ? 'Tùy chỉnh của truyện' : choice.label}
              {choice.savedVersion ? ' · đang dùng' : ''}
            </option>
            {choice.profiles.map(p => (
              <option key={p.id} value={p.id}>
                {p.title}
                {p.bookId ? ' · riêng' : ''}
              </option>
            ))}
          </select>
        </label>
        {effectiveSettings ? (
          <AiModelChoice
            settings={effectiveSettings}
            disabled={false}
            onChange={patch =>
              void chooseModel(
                patch.model ?? effectiveSettings.model,
                patch.modelMode ?? effectiveSettings.modelMode ?? 'fixed',
              )
            }
          />
        ) : (
          <p role="status">Đang tải chế độ dịch…</p>
        )}
        {(error || state?.error) && (
          <p role="alert" className="ai-compact-error">
            {error || state?.error}
          </p>
        )}
        <label className="ai-preload-toggle">
          <span>Dịch sẵn chương sau</span>
          <input
            type="checkbox"
            role="switch"
            aria-label="Dịch sẵn chương kế tiếp"
            checked={preload}
            onChange={e => onPreloadChange(e.target.checked)}
          />
        </label>
        <label
          className="ai-preload-toggle"
          title="TXT dưới 3.000 ký tự luôn dịch nguyên chương; lựa chọn song song áp dụng từ 3.000 ký tự."
        >
          <span>Dịch chia phần song song</span>
          <input
            type="checkbox"
            role="switch"
            aria-label="Dịch chia phần song song"
            checked={splitOverride ?? !!state?.settings?.splitParts}
            disabled={busy || !state?.settings}
            onChange={e => void toggleSplit(e.target.checked)}
          />
        </label>
        <div className="ai-compact-details">
          <details className="ai-history-details" open={historyOpen} onToggle={e => setHistoryOpen(e.currentTarget.open)}>
            <summary>Lịch sử &amp; chi tiết chia phần</summary>
            <DivisionMeta label="Chương này" view={current} alwaysShowHistory now={historyNow}/>
            {prewarmViews?.length
              ? prewarmViews.map(item => (
                  <DivisionMeta
                    key={item.offset}
                    label={item.label}
                    chapterTitle={item.chapterTitle}
                    view={item.view}
                    retryAt={item.retryAt}
                    now={historyNow}
                  />
                ))
              : !next.unavailable &&
                (next.content !== 'absent' || next.phase !== 'idle' || next.workId) && (
                  <DivisionMeta label="Chương sau" view={next} now={historyNow}/>
                )}
          </details>
        </div>
      </div>
      <footer className="ai-compact-footer">
        {onOpenOfflinePreload && (
          <button type="button" onClick={onOpenOfflinePreload}>
            Tải trước nhiều chương (offline)<span aria-hidden="true">→</span>
          </button>
        )}
        <button type="button" onClick={onOpenSettings}>
          Cài đặt dịch AI<span aria-hidden="true">→</span>
        </button>
      </footer>
    </>
  );
}
