import {useState,type RefObject} from 'react';
import {NavigationLink} from '../../../shared/components/NavigationLink';
import {readerRoutePath} from '../services/reader-route';
import type {Chapter} from '../../../core/domain';
import {Modal} from '../../../shared/components/common';
import {ConvertedTitle} from '../../names-convert/components/ConvertedTitle';
type TocChapter=Pick<Chapter,'id'|'title'|'displayTitle'>;
interface Props {
 bookId:string;chapterId:string;currentChapter?:TocChapter;skipConvert:boolean;
 filtered:TocChapter[];filter:string;page:number;listRef:RefObject<HTMLDivElement|null>;
 onClose:()=>void;onFilterChange:(value:string)=>void;onPageChange:(page:number)=>void;onChapterChange:(id:string)=>void;
}
/** Filtering, page ownership and scroll restoration remain in Reader. */
export function ReaderToc({bookId,chapterId,currentChapter,skipConvert,filtered,filter,page,listRef,onClose,onFilterChange,onPageChange,onChapterChange}:Props){
 const [reversed,setReversed]=useState(()=>{try{return localStorage.getItem('reader-toc-desc')==='1';}catch{return false;}});
 const ordered=reversed?[...filtered].reverse():filtered;
 const toggleSort=()=>{
  const next=!reversed;
  setReversed(next);
  try{localStorage.setItem('reader-toc-desc',next?'1':'0');}catch{}
  onPageChange(0);
 };
 return <Modal title="Mục lục" onClose={onClose}>
  <div className="toc-toolbar">
   <p className="toc-reading">Đang đọc: <strong>
    <ConvertedTitle text={currentChapter?.title||''} bookId={bookId} displayTitle={currentChapter?.displayTitle} skipConvert={skipConvert}/>
   </strong></p>
   <button type="button" className="toc-sort-btn" aria-pressed={reversed} onClick={toggleSort}>{reversed?'↓ Mới nhất trước':'↑ Từ đầu'}</button>
  </div>
  <input aria-label="Tìm chương" placeholder="Tìm chương…" value={filter} onChange={e=>onFilterChange(e.target.value)}/>
  <div className="toc" ref={listRef}>
   {ordered.slice(page*60,page*60+60).map(c=><NavigationLink
    aria-current={c.id===chapterId?'page':undefined}
    className={c.id===chapterId?'current':''}
    key={c.id} href={readerRoutePath({kind:'read',bookId,chapterId:c.id})} onNavigate={()=>onChapterChange(c.id)}
   >
    <ConvertedTitle text={c.title} bookId={bookId} displayTitle={c.displayTitle} skipConvert={skipConvert}/>
    {c.id===chapterId&&<span className="toc-current-label">Đang đọc</span>}
   </NavigationLink>)}
  </div>
  <div className="pager">
   <button disabled={!page} onClick={()=>onPageChange(page-1)}>Trước</button>
   <span>{page+1} / {Math.max(1,Math.ceil(ordered.length/60))}</span>
   <button disabled={(page+1)*60>=ordered.length} onClick={()=>onPageChange(page+1)}>Tiếp</button>
  </div>
 </Modal>;
}
