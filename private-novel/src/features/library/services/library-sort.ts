import type {Book,Progress} from '../../../core/domain';
import type {AlbumNode} from './album-tree';

export const ALBUM_SORT_KEY='album-sort';
export const BOOK_SORT_KEY='library-sort';

export type AlbumSortOption='default'|'recent-read'|'updated-desc'|'created-desc'|'books-desc'|'name-asc'|'name-desc';
export type BookSortOption='default'|'recent-read'|'updated-desc'|'created-desc'|'chapters-desc'|'name-asc'|'name-desc';

export interface SortOptionItem<T extends string> {
  value:T;
  label:string;
}

export const ALBUM_SORT_OPTIONS:readonly SortOptionItem<AlbumSortOption>[]=[
  {value:'default',label:'Mặc định'},
  {value:'recent-read',label:'Đọc gần đây'},
  {value:'updated-desc',label:'Mới cập nhật'},
  {value:'created-desc',label:'Mới nhập kho'},
  {value:'books-desc',label:'Nhiều truyện'},
  {value:'name-asc',label:'Tên A → Z'},
  {value:'name-desc',label:'Tên Z → A'},
];

export const BOOK_SORT_OPTIONS:readonly SortOptionItem<BookSortOption>[]=[
  {value:'default',label:'Mặc định'},
  {value:'recent-read',label:'Đọc gần đây'},
  {value:'updated-desc',label:'Mới cập nhật'},
  {value:'created-desc',label:'Mới nhập kho'},
  {value:'chapters-desc',label:'Nhiều chương'},
  {value:'name-asc',label:'Tên A → Z'},
  {value:'name-desc',label:'Tên Z → A'},
];

export function readStoredSort<T extends string>(key:string,options:readonly SortOptionItem<T>[],fallback:T):T{
  try{
    const raw=localStorage.getItem(key);
    if(raw&&options.some(option=>option.value===raw))return raw as T;
  }catch{/* Storage may be unavailable in restricted contexts. */}
  return fallback;
}

export function saveStoredSort(key:string,value:string){
  try{localStorage.setItem(key,value);}catch{/* Ignore quota or privacy mode errors. */}
}

export interface SortableAlbumGroup {
  album:AlbumNode;
  items:Book[];
  albumMatch:boolean;
}

export function sortAlbumGroups<T extends SortableAlbumGroup>(
  groups:readonly T[],
  sort:AlbumSortOption,
  readingMap:ReadonlyMap<string,Progress>,
  labelOf:(album:AlbumNode)=>string,
):T[]{
  if(sort==='default')return [...groups];
  const maxUpdated=(items:Book[])=>items.reduce((max,book)=>Math.max(max,book.updatedAt||0),0);
  const maxCreated=(items:Book[])=>items.reduce((max,book)=>Math.max(max,book.createdAt||0),0);
  const maxRead=(items:Book[])=>items.reduce((max,book)=>Math.max(max,readingMap.get(book.id)?.updatedAt||0),0);
  return [...groups].sort((a,b)=>{
    if(sort==='recent-read')return (maxRead(b.items)-maxRead(a.items))||(maxUpdated(b.items)-maxUpdated(a.items))||labelOf(a.album).localeCompare(labelOf(b.album),'vi');
    if(sort==='updated-desc')return (maxUpdated(b.items)-maxUpdated(a.items))||labelOf(a.album).localeCompare(labelOf(b.album),'vi');
    if(sort==='created-desc')return (maxCreated(b.items)-maxCreated(a.items))||labelOf(a.album).localeCompare(labelOf(b.album),'vi');
    if(sort==='books-desc')return (b.album.bookCount-a.album.bookCount)||labelOf(a.album).localeCompare(labelOf(b.album),'vi');
    if(sort==='name-desc')return labelOf(b.album).localeCompare(labelOf(a.album),'vi')||b.album.path.localeCompare(a.album.path);
    return labelOf(a.album).localeCompare(labelOf(b.album),'vi')||a.album.path.localeCompare(b.album.path);
  });
}

export function sortLibraryBooks<T extends Book>(
  books:readonly T[],
  sort:BookSortOption,
  readingMap:ReadonlyMap<string,Progress>,
  labelOf:(book:T)=>string,
):T[]{
  if(sort==='default')return [...books];
  return [...books].sort((a,b)=>{
    if(sort==='recent-read')return ((readingMap.get(b.id)?.updatedAt||0)-(readingMap.get(a.id)?.updatedAt||0))||((b.updatedAt||0)-(a.updatedAt||0))||labelOf(a).localeCompare(labelOf(b),'vi');
    if(sort==='updated-desc')return ((b.updatedAt||0)-(a.updatedAt||0))||labelOf(a).localeCompare(labelOf(b),'vi');
    if(sort==='created-desc')return ((b.createdAt||0)-(a.createdAt||0))||labelOf(a).localeCompare(labelOf(b),'vi');
    if(sort==='chapters-desc')return ((b.chapterCount||0)-(a.chapterCount||0))||labelOf(a).localeCompare(labelOf(b),'vi');
    if(sort==='name-desc')return labelOf(b).localeCompare(labelOf(a),'vi')||b.id.localeCompare(a.id);
    return labelOf(a).localeCompare(labelOf(b),'vi')||a.id.localeCompare(b.id);
  });
}
