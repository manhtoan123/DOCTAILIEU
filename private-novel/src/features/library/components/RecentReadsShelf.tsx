import {useId,useRef,useState} from 'react';
import {NavigationLink} from '../../../shared/components/NavigationLink';
import CoverImage from '../../../shared/components/SharedImage';
import {readerRoutePath} from '../../reader/services/reader-route';
import {formatRecentMilestone,type RecentReadItem} from '../services/recent-reads';

interface RecentReadsShelfProps {
  items:readonly RecentReadItem[];
  hiddenCount:number;
  opening:boolean;
  onRead:(bookId:string)=>void;
  onOpenDetails:(bookId:string)=>void;
  onDismiss:(bookId:string,updatedAt:number)=>void;
  onRestoreDismissed:()=>void;
}

export function RecentReadsShelf({
  items,hiddenCount,opening,onRead,onOpenDetails,onDismiss,onRestoreDismissed,
}:RecentReadsShelfProps){
  const headingId=useId();
  const contentId=useId();
  const headingRef=useRef<HTMLHeadingElement>(null);
  const [expanded,setExpanded]=useState(false);

  if(!items.length&&!hiddenCount)return null;

  return (
    <section className="recent-reads-shelf" aria-labelledby={headingId}>
      <header className="recent-shelf-header">
        <div className="recent-shelf-heading">
          <h2 id={headingId} ref={headingRef} tabIndex={-1}>Truyện vừa đọc</h2>
          {items.length>0&&<span className="recent-shelf-count" aria-hidden="true">{items.length}</span>}
        </div>
        <div className="recent-shelf-controls">
          {hiddenCount>0&&<button type="button" className="recent-shelf-text" onClick={()=>{
            headingRef.current?.focus({preventScroll:true});
            onRestoreDismissed();
          }}>Hiện lại ({hiddenCount})</button>}
          {items.length>0&&<button
            type="button"
            className="recent-shelf-text recent-shelf-toggle"
            aria-expanded={expanded}
            aria-controls={contentId}
            aria-label={expanded?'Thu gọn Truyện vừa đọc':'Mở rộng Truyện vừa đọc'}
            onClick={()=>setExpanded(value=>!value)}
          >
            <span>{expanded?'Đóng':'Mở rộng'}</span>
            <svg className="recent-shelf-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
          </button>}
        </div>
      </header>
      <div id={contentId} className="recent-shelf-content" data-expanded={expanded}>
        {items.length>0&&(
          <ul className="recent-shelf-list" data-ptr-block="true">
            {items.map((item,index)=>{
              const {book,title,pct,updatedAt,isAiMode}=item;
              const milestone=formatRecentMilestone(item);
              const isLatest=index===0;
              return (
                <li key={book.id} className={`recent-shelf-row${isLatest?' is-latest':''}`}>
                  <NavigationLink
                    className="recent-shelf-main"
                    href={readerRoutePath({kind:'read',bookId:book.id})}
                    disabled={opening}
                    aria-label={`Đọc tiếp ${title}`}
                    aria-describedby={`${contentId}-${book.id}`}
                    onNavigate={()=>onRead(book.id)}
                  >
                    <span className={`recent-shelf-cover${book.cover?' has-image':''}`} aria-hidden="true">
                      {book.cover?<CoverImage value={book.cover} title={title}/>:<svg viewBox="0 0 24 24">
                        <path d="M4 5h6a3 3 0 0 1 3 3v12a4 4 0 0 0-3-2H4zM13 8a3 3 0 0 1 3-3h5v13h-5a4 4 0 0 0-3 2"/>
                      </svg>}
                      {pct>0&&<span className="cover-progress-bar"><i style={{width:`${pct}%`}}/></span>}
                    </span>
                    <span className="recent-shelf-info">
                      <strong className="recent-shelf-title" title={title}>{title}</strong>
                      <span id={`${contentId}-${book.id}`} className="recent-shelf-milestone" title={milestone}>{milestone}</span>
                      {(pct>0||isAiMode)&&(
                        <span className="recent-shelf-meta" aria-hidden="true">
                          {pct>0&&(
                            <>
                              <span className="recent-shelf-meter"><i style={{width:`${pct}%`}}/></span>
                              <span className="recent-shelf-pct">{pct}%</span>
                            </>
                          )}
                          {isAiMode&&<span className="recent-shelf-ai">AI</span>}
                        </span>
                      )}
                    </span>
                  </NavigationLink>
                  <div className="recent-shelf-actions">
                    <NavigationLink
                      className="recent-shelf-action"
                      href={readerRoutePath({kind:'book',bookId:book.id})}
                      disabled={opening}
                      aria-label={`Mục lục ${title}`}
                      title="Thông tin và mục lục"
                      onNavigate={()=>onOpenDetails(book.id)}
                    ><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/></svg></NavigationLink>
                    <button
                      type="button"
                      className="recent-shelf-action recent-shelf-dismiss"
                      disabled={opening}
                      aria-label={`Ẩn ${title} khỏi Truyện vừa đọc`}
                      title="Ẩn khỏi Truyện vừa đọc"
                      onClick={()=>{
                        headingRef.current?.focus({preventScroll:true});
                        onDismiss(book.id,updatedAt);
                      }}
                    ><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
