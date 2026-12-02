import type {Book,Progress} from '../../../core/domain';
import {stripSxsyTitleLabels} from '../../import-export/services/import-advertising';

export const RECENT_DISMISSED_KEY='thu-phong-recent-dismissed:v1';
const RECENT_READS_LIMIT=4;

export interface ReadingChapterMeta {
  order:number;
  title:string;
}

export interface RecentReadItem {
  book:Book;
  title:string;
  chapterOrder?:number;
  chapterTitle?:string;
  pct:number;
  updatedAt:number;
  isAiMode:boolean;
}

export type RecentDismissedMap=Record<string,number>;

export function readRecentDismissed():RecentDismissedMap{
  try{
    const raw=localStorage.getItem(RECENT_DISMISSED_KEY);
    if(!raw)return {};
    const parsed=JSON.parse(raw);
    if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))return {};
    const clean:RecentDismissedMap={};
    for(const [id,ts] of Object.entries(parsed)){
      if(typeof id==='string'&&typeof ts==='number'&&Number.isFinite(ts)&&ts>0)clean[id]=ts;
    }
    return clean;
  }catch{
    return {};
  }
}

export function saveRecentDismissed(map:RecentDismissedMap):void{
  try{
    if(Object.keys(map).length===0)localStorage.removeItem(RECENT_DISMISSED_KEY);
    else localStorage.setItem(RECENT_DISMISSED_KEY,JSON.stringify(map));
  }catch{}
}

export function buildRecentReadItems(params:{
  scopeBooks:readonly Book[];
  localIds:ReadonlySet<string>;
  readingMap:ReadonlyMap<string,Progress>;
  readingChapterMeta?:ReadonlyMap<string,ReadingChapterMeta>;
  shelfTitles:Readonly<Record<string,string>>;
  dismissed?:RecentDismissedMap;
}):{visible:RecentReadItem[];hiddenCount:number}{
  const {scopeBooks,localIds,readingMap,readingChapterMeta,shelfTitles,dismissed={}}=params;
  const matched:RecentReadItem[]=[];
  for(const book of scopeBooks){
    if(!localIds.has(book.id)||book.status!=='ready')continue;
    const progress=readingMap.get(book.id);
    if(!progress||!progress.reading)continue;
    const ch=readingChapterMeta?.get(book.id);
    const pct=book.chapterCount>0&&ch
      ?Math.min(100,Math.max(1,Math.round(((ch.order+1)/book.chapterCount)*100)))
      :0;
    const rawTitle=shelfTitles[book.id]||book.displayTitle||book.title;
    const title=stripSxsyTitleLabels(rawTitle)||stripSxsyTitleLabels(book.title)||'Truyện mới';
    matched.push({
      book,
      title,
      chapterOrder:ch?.order,
      chapterTitle:ch?.title,
      pct,
      updatedAt:progress.updatedAt,
      isAiMode:progress.mode==='ai',
    });
  }
  matched.sort((a,b)=>(b.updatedAt-a.updatedAt)||((b.book.updatedAt||0)-(a.book.updatedAt||0))||a.book.id.localeCompare(b.book.id));
  const visible:RecentReadItem[]=[];
  let hiddenCount=0;
  for(const item of matched){
    const dismissedAt=Object.hasOwn(dismissed,item.book.id)?dismissed[item.book.id]:0;
    if(dismissedAt>0&&dismissedAt>=item.updatedAt){
      hiddenCount++;
    }else if(visible.length<RECENT_READS_LIMIT){
      visible.push(item);
    }
  }
  return {visible,hiddenCount};
}

export function formatRecentMilestone(item:Pick<RecentReadItem,'chapterOrder'|'chapterTitle'>):string{
  const titleText=item.chapterTitle?.trim();
  if(titleText)return titleText;
  if(item.chapterOrder!==undefined)return `Chương ${Math.floor(item.chapterOrder)+1}`;
  return 'Đang đọc';
}

