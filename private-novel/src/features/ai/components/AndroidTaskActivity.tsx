import {useId, useRef, useState} from 'react';
import {BACK_PRIORITY, useBackHandler} from '../../../core/back-stack';
import {backgroundAiChannel, type BackgroundChapterTask} from '../services/background-ai-channel';
import type {OfflinePreloadState} from '../services/offline-preload-runner';
import '../styles/android-task-activity.css';

interface Props {
  chapter?: BackgroundChapterTask;
  offline?: OfflinePreloadState;
  onOpenChapter: (bookId: string, chapterId: string) => void;
  onOpenOffline: (bookId: string) => void;
}

type Phase = BackgroundChapterTask['phase'];

interface Task {
  kind: 'chapter' | 'offline';
  phase: Phase;
  name: string;
  summary: string;
  count?: string;
  done?: number;
  total?: number;
  bookTitle?: string;
  chapterTitle?: string;
  detail?: string;
  retrying?: boolean;
  openLabel: string;
  open: () => void;
  stop: () => void;
  dismiss: () => void;
}

const phasePriority: Record<Phase, number> = {error: 0, running: 1, done: 2, stopped: 3};
const phaseLabel: Record<Phase, string> = {
  error: 'Bị gián đoạn', running: 'Đang chạy', done: 'Hoàn tất', stopped: 'Đã dừng',
};

function chapterSummary(chapter: BackgroundChapterTask) {
  const title = chapter.chapterTitle;
  switch (chapter.phase) {
    case 'running': return title ? `Đang dịch ${title}` : 'Đang dịch AI';
    case 'done': return title ? `Đã dịch xong ${title}` : 'Đã dịch xong';
    case 'error': return 'Dịch AI bị gián đoạn';
    case 'stopped': return 'Đã dừng dịch AI';
  }
}

export function AndroidTaskActivity({chapter, offline, onOpenChapter, onOpenOffline}: Props) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const tasks: Task[] = [];

  if (chapter) {
    const hasParts = chapter.phase === 'running' && chapter.totalParts > 1;
    tasks.push({
      kind: 'chapter', phase: chapter.phase, name: 'Dịch AI', summary: chapterSummary(chapter),
      count: hasParts ? `${chapter.doneParts}/${chapter.totalParts} phần` : undefined,
      done: hasParts ? chapter.doneParts : undefined,
      total: hasParts ? chapter.totalParts : undefined,
      bookTitle: chapter.bookTitle, chapterTitle: chapter.chapterTitle,
      detail: chapter.error,
      openLabel: chapter.phase === 'done' ? 'Đọc ngay' : 'Mở chương',
      open: () => onOpenChapter(chapter.bookId, chapter.chapterId),
      stop: () => backgroundAiChannel.cancelChapterTask(chapter.key),
      dismiss: backgroundAiChannel.dismissChapterTask,
    });
  }

  if (offline && offline.phase !== 'idle') {
    const phase = offline.phase === 'ai' ? 'running' : offline.phase;
    const retrying = phase === 'running' && offline.retryInSeconds !== undefined;
    const count = `${offline.aiDone}/${offline.totalChapters} chương`;
    const summary = {
      running: retrying ? 'Tải offline đang chờ thử lại' : 'Đang tải offline', done: 'Đã tải xong để đọc offline',
      error: 'Tải offline bị gián đoạn', stopped: 'Đã dừng tải offline',
    }[phase];
    const detail = phase === 'stopped'
      ? 'Các chương đã hoàn tất vẫn đọc được offline.'
      : offline.error || (retrying ? offline.message : undefined);
    tasks.push({
      kind: 'offline', phase, name: 'Tải offline', summary,
      count: phase === 'running' ? count : `Đã xong ${count}`,
      done: offline.aiDone, total: offline.totalChapters,
      bookTitle: offline.bookTitle, chapterTitle: phase === 'running' ? offline.currentChapterTitle : undefined,
      detail, retrying, openLabel: 'Xem tải offline',
      open: () => {
        backgroundAiChannel.requestOfflinePanelOpen(offline.bookId);
        onOpenOffline(offline.bookId);
      },
      stop: () => backgroundAiChannel.stopOffline(offline.bookId),
      dismiss: backgroundAiChannel.dismissOfflineTask,
    });
  }

  tasks.sort((a, b) => phasePriority[a.phase] - phasePriority[b.phase]);

  function close() {
    dialog.current?.close();
    setOpen(false);
  }

  useBackHandler(open && tasks.length > 0, BACK_PRIORITY.MODAL, close);

  const first = tasks[0];
  if (!first) return null;
  const bothRunning = first.phase === 'running' && tasks[1]?.phase === 'running';
  const summary = bothRunning ? '2 tác vụ đang chạy' : first.summary;
  const count = bothRunning ? 'Dịch AI và tải offline' : first.count;

  return <div className="android-task-activity" data-ptr-block="true">
    <button
      type="button"
      className="android-task-trigger"
      data-phase={first.phase}
      aria-haspopup="dialog"
      aria-controls={`${id}-sheet`}
      aria-expanded={open}
      onClick={() => {
        dialog.current?.showModal();
        setOpen(true);
      }}
    >
      <span className="android-task-signal" aria-hidden="true"/>
      <span className="android-task-summary">
        <strong>{summary}</strong>
        {count && <span>{count}</span>}
      </span>
      <span className="android-task-chevron" aria-hidden="true"/>
    </button>

    <dialog
      ref={dialog}
      id={`${id}-sheet`}
      className="android-task-sheet"
      aria-labelledby={`${id}-title`}
      onCancel={event => { event.preventDefault(); close(); }}
      onClose={() => { if (!dialog.current?.open) setOpen(false); }}
    >
      <header className="android-task-header">
        <h2 id={`${id}-title`}>Tác vụ</h2>
        <button ref={closeButton} autoFocus type="button" onClick={close}>Đóng</button>
      </header>
      <ul className="android-task-list">
        {tasks.map(task => <li key={task.kind} data-kind={task.kind} data-phase={task.phase}>
          <div className="android-task-heading">
            <h3>{task.name}</h3>
            <span>{task.retrying ? 'Chờ thử lại' : phaseLabel[task.phase]}</span>
          </div>
          {task.bookTitle && <p className="android-task-book">{task.bookTitle}</p>}
          {task.chapterTitle && <p>{task.chapterTitle}</p>}
          {task.phase === 'running' && <progress
            aria-label={`Tiến độ ${task.name.toLocaleLowerCase('vi')}`}
            value={task.done}
            max={task.total || 1}
          />}
          {task.count && <p className="android-task-count">{task.count}</p>}
          {task.detail && <p className="android-task-detail">{task.detail}</p>}
          <div className="android-task-actions">
            <button type="button" className="primary android-task-open" onClick={() => { close(); task.open(); }}>
              {task.openLabel}
            </button>
            {task.phase === 'running'
              ? <button type="button" aria-label={`Dừng ${task.name.toLocaleLowerCase('vi')}`} onClick={task.stop}>Dừng</button>
              : <button type="button" aria-label={`Ẩn ${task.name.toLocaleLowerCase('vi')}`} onClick={() => {
                if (tasks.length === 1) close();
                else closeButton.current?.focus();
                task.dismiss();
              }}>Ẩn</button>}
          </div>
        </li>)}
      </ul>
    </dialog>
  </div>;
}
