import type {ReactNode} from 'react';
import '../styles/name-discovery.css';

export function ReaderAiPartProgress({label, done, total, skipped = 0, skippedLabel = 'bỏ qua', detail, children}: {
  label: string;
  done?: number;
  total?: number;
  skipped?: number;
  skippedLabel?: string;
  detail?: string;
  children?: ReactNode;
}) {
  const summary = (total && done !== undefined ? `${done}/${total} phần xong` : 'Chưa có dữ liệu tiến độ từng phần')
    + (skipped > 0 ? ` · ${skipped} ${skippedLabel}` : '')
    + (detail ? ` · ${detail}` : '');
  return <div className="name-discovery-progress">
    {children ?? <progress aria-label={label} aria-valuetext={summary} max={total || 1} value={total ? done : undefined}/>}
    <small>{summary}</small>
  </div>;
}
