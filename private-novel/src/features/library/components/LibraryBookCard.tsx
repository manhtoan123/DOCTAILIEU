import {NavigationLink} from '../../../shared/components/NavigationLink';
import {readerRoutePath} from '../../reader/services/reader-route';
import type {Book} from '../../../core/domain';
import CoverImage from '../../../shared/components/SharedImage';
import {BookActions} from './BookActions';
import {ConvertedTitle} from '../../names-convert/components/ConvertedTitle';
import {stripSxsyTitleLabels} from '../../import-export/services/import-advertising';
import type {ChapterMatch} from '../services/library-search';

import {LibrarySelectionOverlay} from './LibrarySelectionOverlay';

interface LibraryBookCardProps {
  book: Book;
  compact?: boolean;
  hideAlbum?: boolean;
  index: number;
  displayTitle: string;
  isLocal: boolean;
  canEdit?: boolean;
  deletedOnCloud: boolean;
  opening: boolean;
  onOpenDetails: () => void;
  onRead: () => void;
  onEdit: () => void;
  onRemove: () => void;
  chapterMatch?: ChapterMatch;
  onReadChapter?: (chapterId: string) => void;
  selected?:boolean;
  onToggle?:()=>void;
  hideActions?:boolean;
  progressPercent?:number;
}

// Chỉ hiển thị dữ liệu; App quyết định cách mở, sửa và xóa truyện.
export function LibraryBookCard({
  book,
  compact=false,
  hideAlbum=false,
  index,
  displayTitle,
  isLocal,
  canEdit=isLocal,
  deletedOnCloud,
  opening,
  onOpenDetails,
  onRead,
  onEdit,
  onRemove,
  chapterMatch,
  onReadChapter,
  selected=false,
  onToggle,
  hideActions=false,
  progressPercent,
}: LibraryBookCardProps) {
  const originalTitle=stripSxsyTitleLabels(book.title);
  const visibleTitle=stripSxsyTitleLabels(displayTitle)||originalTitle||'Truyện mới';
  const statusLabel=deletedOnCloud?'Kho đã xóa':!isLocal?'Kho chung':'';
  const checkbox=onToggle&&<LibrarySelectionOverlay label={`Chọn truyện ${visibleTitle}`} checked={selected} disabled={opening} onChange={onToggle}/>;
  if(compact){
    const compactMeta=book.chapterCount>0?`${book.chapterCount} chương`:statusLabel;
    const isStatusOnly=book.chapterCount===0&&!!statusLabel;
    return <article className={`book-card compact-book-row ${onToggle?'library-selectable':''} ${selected?'library-item-selected':''}`}>
      {checkbox}
      <h3><NavigationLink className="text-button" disabled={opening||!!onToggle} href={readerRoutePath({kind:'book',bookId:book.id})} onNavigate={onOpenDetails} title={visibleTitle}>{visibleTitle}</NavigationLink></h3>
      {compactMeta&&<span className={`compact-chapter-count${isStatusOnly?' compact-status-badge':''}`}>{compactMeta}</span>}
      {chapterMatch&&<div className="chapter-search-match"><NavigationLink className="text-button" disabled={opening||!!onToggle} href={readerRoutePath({kind:'read',bookId:book.id,chapterId:chapterMatch.chapterId})} onNavigate={()=>onReadChapter?.(chapterMatch.chapterId)}>Chương: {chapterMatch.displayTitle}</NavigationLink></div>}
    </article>;
  }

  const pct=typeof progressPercent==='number'&&progressPercent>0?Math.min(100,Math.max(1,Math.round(progressPercent))):0;
  const description = [
    book.author,
    book.chapterCount > 0 ? `${book.chapterCount} chương` : '',
    pct > 0 ? `Đã đọc ${pct}%` : '',
    statusLabel,
  ].filter(Boolean).join(' · ');

  return (
    <article className={`book-card ${onToggle?'library-selectable':''} ${selected?'library-item-selected':''}`}>
      {checkbox}
      <NavigationLink
        className={`cover cover-${index % 4}`}
        disabled={opening||!!onToggle}
        href={readerRoutePath({kind:'book',bookId:book.id})} onNavigate={onOpenDetails}
        aria-label={`Thông tin ${visibleTitle}`}
      >
        {book.cover ? <CoverImage value={book.cover} title={visibleTitle}/> : <strong>{visibleTitle}</strong>}
        {pct>0&&<span className="cover-progress-bar" aria-hidden="true"><i style={{width:`${pct}%`}}/></span>}
      </NavigationLink>
      <div className="book-detail">
        <h3>
          <NavigationLink className="text-button" disabled={opening||!!onToggle} href={readerRoutePath({kind:'book',bookId:book.id})} onNavigate={onOpenDetails}>
            <span className="title-primary" title={visibleTitle}>{visibleTitle}</span>
            {originalTitle&&visibleTitle.trim()!==originalTitle.trim()&&<small className="title-original">{originalTitle}</small>}
          </NavigationLink>
        </h3>
        {book.album && !hideAlbum && <p className="book-album"><ConvertedTitle text={book.album} bookId=""/></p>}
        {description && <p className="book-description">{description}</p>}
        {chapterMatch&&<p className="chapter-search-match"><NavigationLink className="text-button" disabled={opening||!!onToggle} href={readerRoutePath({kind:'read',bookId:book.id,chapterId:chapterMatch.chapterId})} onNavigate={()=>onReadChapter?.(chapterMatch.chapterId)}>Chương: {chapterMatch.displayTitle}</NavigationLink>{chapterMatch.displayTitle!==chapterMatch.title&&<small className="title-original">{chapterMatch.title}</small>}{chapterMatch.count>1&&<small>+{chapterMatch.count-1} chương khác khớp</small>}</p>}
        <div className="book-card-actions">
          <NavigationLink className="text-button" disabled={opening||!!onToggle} href={readerRoutePath({kind:'read',bookId:book.id})} onNavigate={onRead}>
            Mở sách →
          </NavigationLink>
          {!onToggle&&!hideActions&&<BookActions id={book.id} title={visibleTitle} editable={canEdit} disabled={opening} onEdit={onEdit} onRemove={onRemove}/>}
        </div>
      </div>
    </article>
  );
}
