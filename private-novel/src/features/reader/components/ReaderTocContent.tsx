import {useState,type RefObject} from 'react';
import {NavigationLink} from '../../../shared/components/NavigationLink';
import {readerRoutePath} from '../services/reader-route';
import type {Chapter} from '../../../core/domain';
import {ConvertedTitle} from '../../names-convert/components/ConvertedTitle';
import {tocPageForChapter} from '../services/reader-ergonomics';

export type TocChapter = Pick<Chapter, 'id' | 'title' | 'displayTitle'>;

export interface ReaderTocContentProps {
  bookId: string;
  chapterId: string;
  currentChapter?: TocChapter;
  skipConvert: boolean;
  allChapters?: TocChapter[];
  filtered: TocChapter[];
  filter: string;
  page: number;
  listRef: RefObject<HTMLDivElement | null>;
  onFilterChange: (value: string) => void;
  onPageChange: (page: number) => void;
  onChapterChange: (id: string) => void;
  onClose?: () => void;
  showCloseButton?: boolean;
}

/** Filtering, page ownership and scroll restoration remain in Reader. */
export function ReaderTocContent({
  bookId,
  chapterId,
  currentChapter,
  skipConvert,
  allChapters,
  filtered,
  filter,
  page,
  listRef,
  onFilterChange,
  onPageChange,
  onChapterChange,
  onClose,
  showCloseButton = false,
}: ReaderTocContentProps) {
  const [reversed, setReversed] = useState(() => {
    try {
      return localStorage.getItem('reader-toc-desc') === '1';
    } catch {
      return false;
    }
  });
  const ordered = reversed ? [...filtered].reverse() : filtered;
  const fullList = allChapters ?? filtered;
  const locateCurrentChapter = (nextReversed = reversed, useFullList = false) => {
    const targetList = useFullList ? fullList : filtered;
    const nextPage = tocPageForChapter(targetList, chapterId, nextReversed, 60);
    onPageChange(nextPage);
    requestAnimationFrame(() => {
      listRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({block: 'nearest', behavior: 'smooth'});
    });
  };
  const toggleSort = () => {
    const next = !reversed;
    setReversed(next);
    try {
      localStorage.setItem('reader-toc-desc', next ? '1' : '0');
    } catch {
      /* ignore storage errors */
    }
    locateCurrentChapter(next, false);
  };
  const jumpToCurrent = () => {
    if (filter) onFilterChange('');
    locateCurrentChapter(reversed, true);
  };

  return (
    <>
      <div className="toc-toolbar">
        <p className="toc-reading">
          Đang đọc:{' '}
          <strong>
            <ConvertedTitle
              text={currentChapter?.title || ''}
              bookId={bookId}
              displayTitle={currentChapter?.displayTitle}
              skipConvert={skipConvert}
            />
          </strong>
        </p>
        <div className="toc-toolbar-actions">
          {chapterId && (
            <button type="button" className="toc-locate-btn" aria-label="Đến chương đang đọc" onClick={jumpToCurrent}>
              Đang đọc
            </button>
          )}
          <button type="button" className="toc-sort-btn" aria-pressed={reversed} onClick={toggleSort}>
            {reversed ? '↓ Mới nhất trước' : '↑ Từ đầu'}
          </button>
        </div>
      </div>
      <input
        aria-label="Tìm chương"
        placeholder="Tìm chương…"
        value={filter}
        onChange={e => {
          const value = e.target.value;
          onFilterChange(value);
          if (!value.trim()) {
            onPageChange(tocPageForChapter(fullList, chapterId, reversed, 60));
          }
        }}
      />
      <div className="toc" ref={listRef}>
        {ordered.slice(page * 60, page * 60 + 60).map(c => (
          <NavigationLink
            aria-current={c.id === chapterId ? 'page' : undefined}
            className={c.id === chapterId ? 'current' : ''}
            key={c.id}
            href={readerRoutePath({kind: 'read', bookId, chapterId: c.id})}
            onNavigate={() => onChapterChange(c.id)}
          >
            <ConvertedTitle
              text={c.title}
              bookId={bookId}
              displayTitle={c.displayTitle}
              skipConvert={skipConvert}
            />
            {c.id === chapterId && <span className="toc-current-label">Đang đọc</span>}
          </NavigationLink>
        ))}
      </div>
      <div className="pager">
        <button disabled={!page} onClick={() => onPageChange(page - 1)}>
          Trước
        </button>
        <span>
          {page + 1} / {Math.max(1, Math.ceil(ordered.length / 60))}
        </span>
        <button disabled={(page + 1) * 60 >= ordered.length} onClick={() => onPageChange(page + 1)}>
          Tiếp
        </button>
        {showCloseButton && onClose && (
          <button type="button" className="toc-close-btn" onClick={onClose}>
            Đóng
          </button>
        )}
      </div>
    </>
  );
}
