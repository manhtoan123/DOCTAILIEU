import type {AppendMode,AppendPreview} from '../services/chapter-append';
import type {Chapter} from '../../../core/domain';
import {useState} from 'react';

const title=(chapter:Chapter)=>chapter.displayTitle||chapter.title;
function ChapterTitle({chapter}:{chapter:Chapter}){
 const main=title(chapter);
 return <span className="txt-update-anchor-title" title={chapter.displayTitle&&chapter.displayTitle!==chapter.title?`${main}\n${chapter.title}`:main}>{main}</span>;
}

export function TxtAppendAnchor({preview,mode,firstSelected}:{preview:AppendPreview;mode:AppendMode;firstSelected?:Chapter}){
 const [showContent,setShowContent]=useState(false);
 const saved=preview.before.at(-1);
 const matched=mode==='full'&&(preview.match==='exact'||preview.match==='title')&&preview.start>0?preview.staged[preview.start-1]:undefined;
 const kind=mode==='new-only'?'new-only':matched?preview.match!:'manual';
 const label=kind==='exact'?'Khớp nội dung':kind==='title'?'Chỉ khớp tiêu đề':kind==='new-only'?'File không chứa chương cũ để đối chiếu':'Chưa xác định mốc';
 return <section className="txt-update-anchor" aria-label="Đối chiếu mốc nối">
  <header><h3>Đối chiếu mốc nối</h3><span className="txt-update-match" data-kind={kind}>{label}</span></header>
  <dl className="txt-update-anchor-pair">
   <div><dt>Đang lưu cuối</dt><dd>{saved?<><ChapterTitle chapter={saved}/>{preview.book.hiddenChapterIds?.includes(saved.id)&&<small>Đang ẩn</small>}</>:'Chưa có chương'}</dd></div>
   <div><dt>Khớp trong file</dt><dd>{matched?<><ChapterTitle chapter={matched}/><small>Mục {preview.start.toLocaleString('vi-VN')}</small></>:<span className="txt-update-muted">{mode==='new-only'?'Không có trong file chỉ chứa chương mới':'Chưa xác định được'}</span>}</dd></div>
   <div className="txt-update-anchor-next"><dt>Bắt đầu thêm</dt><dd aria-live="polite">{firstSelected?<ChapterTitle chapter={firstSelected}/>:<span className="txt-update-muted">Chưa chọn chương để thêm</span>}</dd></div>
  </dl>
  {saved&&<details className="txt-update-anchor-content" onToggle={event=>setShowContent(event.currentTarget.open)}>
   <summary>Xem nội dung mốc</summary>
   {showContent&&<div className="txt-update-anchor-texts">
    <section aria-label="Nội dung mốc đang lưu"><h4>Đang lưu</h4><pre tabIndex={0}>{saved.text}</pre></section>
    {matched&&<section aria-label="Nội dung mốc trong file mới"><h4>Trong file mới</h4><pre tabIndex={0}>{matched.text}</pre></section>}
   </div>}
  </details>}
 </section>;
}
