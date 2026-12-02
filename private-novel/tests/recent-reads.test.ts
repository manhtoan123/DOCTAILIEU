import {describe,expect,it} from 'vitest';
import type {Book,Progress} from '../src/core/domain';
import {
  buildRecentReadItems,
  formatRecentMilestone,
} from '../src/features/library/services/recent-reads';

function makeBook(id:string,overrides:Partial<Book>={}):Book{
  return {
    id,
    title:`Book ${id}`,
    author:'',
    status:'ready',
    chapterCount:100,
    charCount:1000,
    createdAt:1,
    updatedAt:1,
    ...overrides,
  };
}

describe('recent-reads service',()=>{
  it('sorts reading milestones newest first, computes percentages, and filters non-local or non-reading books',()=>{
    const books=[
      makeBook('b1',{title:'Sách 1',chapterCount:100}),
      makeBook('b2',{title:'Sách 2',chapterCount:200}),
      makeBook('b3',{title:'Sách chỉ ở cloud',chapterCount:50}),
      makeBook('b4',{title:'Chưa đánh dấu đang đọc',chapterCount:50}),
    ];
    const localIds=new Set(['b1','b2','b4']);
    const readingMap=new Map<string,Progress>([
      ['b1',{bookId:'b1',chapterId:'c1',paragraph:0,offset:0,revision:1,reading:true,updatedAt:1000}],
      ['b2',{bookId:'b2',chapterId:'c2',paragraph:0,offset:0,revision:1,reading:true,mode:'ai',updatedAt:2000}],
      ['b3',{bookId:'b3',chapterId:'c3',paragraph:0,offset:0,revision:1,reading:true,updatedAt:3000}],
      ['b4',{bookId:'b4',chapterId:'c4',paragraph:0,offset:0,revision:1,updatedAt:4000}],
    ]);
    const readingChapterMeta=new Map([
      ['b1',{order:9,title:'Chương 10: Khởi đầu'}],
      ['b2',{order:99,title:'Chương 100: Cao trào'}],
    ]);

    const res=buildRecentReadItems({
      scopeBooks:books,
      localIds,
      readingMap,
      readingChapterMeta,
      shelfTitles:{b1:'Tên Việt 1',b2:'Tên Việt 2'},
    });

    expect(res.hiddenCount).toBe(0);
    expect(res.visible.map(i=>i.book.id)).toEqual(['b2','b1']);
    expect(res.visible[0]).toMatchObject({
      title:'Tên Việt 2',
      pct:50,
      chapterOrder:99,
      chapterTitle:'Chương 100: Cao trào',
    });
    expect(res.visible[1]).toMatchObject({
      title:'Tên Việt 1',
      pct:10,
    });
  });

  it('hides dismissed items until newer reading progress arrives without mutating progress',()=>{
    const books=[makeBook('b1'),makeBook('b2')];
    const localIds=new Set(['b1','b2']);
    const readingMap=new Map<string,Progress>([
      ['b1',{bookId:'b1',chapterId:'c1',paragraph:0,offset:0,revision:1,reading:true,updatedAt:1000}],
      ['b2',{bookId:'b2',chapterId:'c2',paragraph:0,offset:0,revision:1,reading:true,updatedAt:2500}],
    ]);

    const first=buildRecentReadItems({
      scopeBooks:books,
      localIds,
      readingMap,
      shelfTitles:{},
      dismissed:{b1:1000,b2:2000},
    });
    expect(first.visible.map(i=>i.book.id)).toEqual(['b2']);
    expect(first.hiddenCount).toBe(1);
  });

  it('keeps four visible books and fills the place of a dismissed book',()=>{
    const books=Array.from({length:6},(_,index)=>makeBook(`b${index}`));
    const localIds=new Set(books.map(book=>book.id));
    const readingMap=new Map<string,Progress>(books.map((book,index)=>[book.id,{
      bookId:book.id,chapterId:`c${index}`,paragraph:0,offset:0,revision:1,reading:true,updatedAt:6000-index*1000,
    }]));
    const input={scopeBooks:books,localIds,readingMap,shelfTitles:{}};
    expect(buildRecentReadItems(input).visible.map(item=>item.book.id)).toEqual(['b0','b1','b2','b3']);
    const dismissed=buildRecentReadItems({...input,dismissed:{b0:6000}});
    expect(dismissed.visible.map(item=>item.book.id)).toEqual(['b1','b2','b3','b4']);
    expect(dismissed.hiddenCount).toBe(1);
  });

  it('uses the saved title even when the printed chapter number differs from its order',()=>{
    expect(formatRecentMilestone({chapterOrder:1655,chapterTitle:'Chương 1659: Trốn'})).toBe('Chương 1659: Trốn');
    expect(formatRecentMilestone({chapterOrder:2})).toBe('Chương 3');
    expect(formatRecentMilestone({})).toBe('Đang đọc');
  });
});
