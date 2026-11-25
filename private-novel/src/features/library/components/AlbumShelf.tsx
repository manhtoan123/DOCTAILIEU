import {useId,useMemo,useState} from 'react';
import {NavigationLink} from '../../../shared/components/NavigationLink';
import type {Book,Progress} from '../../../core/domain';
import {albumContains,type AlbumNode} from '../services/album-tree';
import {matchesLibraryBook,normalizeLibrarySearch} from '../services/library-search';
import {readerRoutePath} from '../../reader/services/reader-route';
import {ConvertedTitle} from '../../names-convert/components/ConvertedTitle';
import {stripSxsyTitleLabels} from '../../import-export/services/import-advertising';
import CoverImage from '../../../shared/components/SharedImage';

import {AlbumProfileImage,AlbumSourceLinks} from './AlbumLinks';
import {albumLinks} from '../services/album-links';
import type {AlbumEntry} from '../services/album-registry';

import {LibrarySelectionOverlay} from './LibrarySelectionOverlay';
import {LibrarySearchSort} from './LibrarySearchSort';
import {ALBUM_SORT_KEY,ALBUM_SORT_OPTIONS,readStoredSort,saveStoredSort,sortAlbumGroups,type AlbumSortOption} from '../services/library-sort';

interface Props {
 albums:AlbumNode[];heading?:string;catalogStatus?:string;onSelect:(name:string)=>void;
 books:Book[];titles:Record<string,string>;progress:Progress[];
 search:string;onSearch:(value:string)=>void;onRead:(id:string)=>void;opening:boolean;
 albumEntries?:ReadonlyMap<string,AlbumEntry>;showSearch?:boolean;selected?:string[];onToggle?:(path:string)=>void;
}
export function AlbumShelf({albums,heading,catalogStatus,onSelect,books,titles,progress,search,onSearch,onRead,opening,albumEntries,showSearch=true,selected=[],onToggle}:Props){
 const id=useId(),[expanded,setExpanded]=useState<string[]>([]);
 const [view,setView]=useState<'detail'|'grid'|'list'>(()=>{try{const saved=localStorage.getItem('album-view');return saved==='grid'||saved==='list'?saved:'detail';}catch{return 'detail';}});
 const changeView=(next:typeof view)=>{setView(next);try{localStorage.setItem('album-view',next);}catch{}};
 const [sort,setSort]=useState<AlbumSortOption>(()=>readStoredSort(ALBUM_SORT_KEY,ALBUM_SORT_OPTIONS,'default'));
 const changeSort=(next:AlbumSortOption)=>{setSort(next);saveStoredSort(ALBUM_SORT_KEY,next);};
 const previewCount=heading&&view==='grid'?1:3;
 const [albumTitles,setAlbumTitles]=useState<Record<string,{source:string;value:string}>>({});
 const albumIdentity=JSON.stringify(albums.map(album=>[album.path,album.name]));
 const titleCallbacks=useMemo(()=>Object.fromEntries(albums.map(album=>[album.path,(result:{value:string})=>setAlbumTitles(old=>old[album.path]?.source===album.name&&old[album.path]?.value===result.value?old:{...old,[album.path]:{source:album.name,value:result.value}})])),[albumIdentity]);
 const needle=normalizeLibrarySearch(search),reading=new Map(progress.filter(p=>p.reading).map(p=>[p.bookId,p]));
 const title=(book:Book)=>titles[book.id]||book.displayTitle||book.title;
 const matches=(book:Book)=>matchesLibraryBook([title(book),book.title],book.author,book.album,needle);
 const matchedGroups=albums.map(album=>{
  const all=books.filter(book=>albumContains(album.path,book.album)),translated=albumTitles[album.path];
  const albumMatch=normalizeLibrarySearch(`${album.name} ${album.path} ${translated?.source===album.name?translated.value:''}`).includes(needle);
  const items=all.filter(book=>!needle||albumMatch||matches(book))
   .sort((a,b)=>title(a).localeCompare(title(b),'vi')||a.id.localeCompare(b.id));
  return {album,items,albumMatch};
 }).filter(group=>!needle||group.albumMatch||group.items.length);
 const groups=sortAlbumGroups(matchedGroups,sort,reading,album=>{
  const translated=albumTitles[album.path];
  return translated?.source===album.name?translated.value:album.name;
 });
 return <section className={`album-shelf-section album-preview-shelf ${heading?`album-view-${view}`:'series-preview-shelf'}`} aria-label={heading?'Danh sách Album':'Danh sách Series'}>
  {albums.map(album=><ConvertedTitle key={album.path} text={album.name} bookId="" render={false} onReady={titleCallbacks[album.path]}/>)}
  {heading?<div className="section-heading album-view-heading"><div><h2>{heading} ({albums.length})</h2>{catalogStatus&&<small className="muted" role="status">{catalogStatus}</small>}</div><div className="album-view-switch" role="group" aria-label="Cách xem Album">{([['detail','Chi tiết'],['grid','Lưới gọn'],['list','Danh sách']] as const).map(([value,label])=><button key={value} type="button" aria-pressed={view===value} onClick={()=>changeView(value)}>{label}</button>)}</div></div>:catalogStatus&&<p className="muted" role="status">{catalogStatus}</p>}
  {showSearch&&<LibrarySearchSort className="album-search-sort" inputClassName="album-search" ariaLabel="Tìm trong Album" value={search} onChange={onSearch} placeholder="Tìm Album, tác giả hoặc truyện…" sort={sort} options={ALBUM_SORT_OPTIONS} onSortChange={changeSort}/>}
  {needle&&<p className="muted" role="status">{groups.length} Album phù hợp</p>}
  <div className="album-card-grid">{groups.map(({album,items},index)=>{
   const open=expanded.includes(album.path),showCovers=!heading&&open;
   const visible=items.slice(0,open?12:previewCount),listId=`${id}-${index}`;
   const togglePreview=()=>setExpanded(old=>old.includes(album.path)?old.filter(path=>path!==album.path):[...old,album.path]);
   const entry=albumEntries?.get(album.path),links=albumLinks(album.path,entry?.links);
   return <article key={album.path} className={`album-preview-card ${onToggle?'library-selectable':''} ${selected.includes(album.path)?'library-item-selected':''}`}>
    {onToggle&&<LibrarySelectionOverlay label={`Chọn Album ${album.path}`} checked={selected.includes(album.path)} disabled={opening} onChange={()=>onToggle(album.path)}/>}
    <header className="album-preview-header" inert={!!onToggle}>
     <NavigationLink href={`/phong-toi?album=${encodeURIComponent(album.path)}`} onNavigate={()=>onSelect(album.path)} className="album-preview-title" aria-labelledby={`${listId}-title`} aria-describedby={`${listId}-count`}>
      <AlbumProfileImage key={entry?.avatar?.userId} links={links} avatar={entry?.avatar} showFolder={!!heading}/>
      <span className="album-preview-label"><strong id={`${listId}-title`}><ConvertedTitle text={album.name} bookId="" showOriginal/></strong><small id={`${listId}-count`}>
       {album.txtCount} TXT · {album.epubCount} EPUB{album.bookCount>album.txtCount+album.epubCount&&` · ${album.bookCount-album.txtCount-album.epubCount} chưa rõ`}{album.children.length>0&&` · ${album.children.length} Album con`}
      </small></span>{heading&&<span className="album-preview-arrow" aria-hidden="true">›</span>}
     </NavigationLink>
     {!heading&&items.length>0&&<button type="button" className="series-preview-toggle" aria-label={`${open?'Thu gọn':'Mở rộng'} ${album.name}`} aria-expanded={open} aria-controls={listId} onClick={togglePreview}><span className="album-preview-arrow" aria-hidden="true">›</span></button>}
     <AlbumSourceLinks links={links}/>
    </header>
    <ul inert={!!onToggle} id={listId} className="album-story-preview">{visible.map(book=>{
     const label=stripSxsyTitleLabels(title(book))||stripSxsyTitleLabels(book.title)||'Truyện mới';
     return <li key={book.id}>
      <NavigationLink disabled={opening} href={readerRoutePath({kind:'read',bookId:book.id})} onNavigate={()=>onRead(book.id)} title={label} className={`album-preview-story${showCovers?' series-preview-story-with-cover':''}`}>
       {showCovers&&<span className="series-preview-cover" aria-hidden="true">{book.cover&&<CoverImage value={book.cover} title={label}/>}</span>}
       <span className="album-preview-story-label"><span className="album-preview-book-title">{label}</span>{book.album&&book.album!==album.path&&<small>{book.album.slice(album.path.length+1)}</small>}{reading.has(book.id)?<span className="album-resume">Đọc tiếp →</span>:book.chapterCount>0&&<small>{book.chapterCount} chương</small>}</span>
      </NavigationLink>
     </li>;
    })}</ul>
    {!items.length&&<p className="muted album-empty">Album chưa có truyện.</p>}
    {heading&&items.length>previewCount&&<footer inert={!!onToggle} className="album-preview-footer"><button type="button" aria-expanded={open} aria-controls={listId} onClick={togglePreview}>{open?'Thu gọn':`Xem thêm (${Math.min(items.length,12)-previewCount})`}</button>{open&&items.length>12&&<small className="muted">12/{items.length} truyện</small>}</footer>}
    {showCovers&&items.length>visible.length&&<p className="muted series-preview-count">{visible.length}/{items.length} truyện</p>}
   </article>;
  })}</div>
  {!groups.length&&<p className="notice">Không tìm thấy Album hoặc truyện phù hợp.</p>}
 </section>;
}
