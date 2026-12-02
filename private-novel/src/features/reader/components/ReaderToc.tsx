import {type RefObject} from 'react';
import {Modal} from '../../../shared/components/common';
import {ReaderTocContent, type TocChapter} from './ReaderTocContent';

interface Props {
  bookId: string;
  chapterId: string;
  currentChapter?: TocChapter;
  skipConvert: boolean;
  filtered: TocChapter[];
  filter: string;
  page: number;
  listRef: RefObject<HTMLDivElement | null>;
  onClose: () => void;
  onFilterChange: (value: string) => void;
  onPageChange: (page: number) => void;
  onChapterChange: (id: string) => void;
}

/** Filtering, page ownership and scroll restoration remain in Reader. */
export function ReaderToc({
  bookId,
  chapterId,
  currentChapter,
  skipConvert,
  filtered,
  filter,
  page,
  listRef,
  onClose,
  onFilterChange,
  onPageChange,
  onChapterChange,
}: Props) {
  return (
    <Modal title="Mục lục" onClose={onClose}>
      <ReaderTocContent
        bookId={bookId}
        chapterId={chapterId}
        currentChapter={currentChapter}
        skipConvert={skipConvert}
        filtered={filtered}
        filter={filter}
        page={page}
        listRef={listRef}
        onFilterChange={onFilterChange}
        onPageChange={onPageChange}
        onChapterChange={onChapterChange}
      />
    </Modal>
  );
}
