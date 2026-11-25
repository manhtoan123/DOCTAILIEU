import {beforeEach,describe,expect,it} from 'vitest';
import {
  ALBUM_SORT_KEY,
  ALBUM_SORT_OPTIONS,
  BOOK_SORT_KEY,
  BOOK_SORT_OPTIONS,
  readStoredSort,
  saveStoredSort,
  sortAlbumGroups,
  sortLibraryBooks,
  type SortableAlbumGroup,
} from '../src/features/library/services/library-sort';
import type {Book,Progress} from '../src/core/domain';

function makeBook(partial:Partial<Book>&{id:string;title:string}):Book{
  return {
    author:'',
    status:'ready',
    chapterCount:1,
    charCount:100,
    createdAt:100,
    updatedAt:100,
    ...partial,
  };
}

function makeProgress(bookId:string,updatedAt:number):Progress{
  return {bookId,chapterId:'c1',paragraph:0,offset:0,revision:1,updatedAt};
}

describe('library-sort',()=>{
  const store=new Map<string,string>();

  beforeEach(()=>{
    store.clear();
    Object.defineProperty(globalThis,'localStorage',{
      configurable:true,
      value:{
        getItem:(key:string)=>store.get(key)??null,
        setItem:(key:string,value:string)=>{store.set(key,value);},
      },
    });
  });

  it('persists and restores valid sort choices, falling back to default for invalid values',()=>{
    expect(readStoredSort(ALBUM_SORT_KEY,ALBUM_SORT_OPTIONS,'default')).toBe('default');
    saveStoredSort(ALBUM_SORT_KEY,'books-desc');
    expect(readStoredSort(ALBUM_SORT_KEY,ALBUM_SORT_OPTIONS,'default')).toBe('books-desc');
    store.set(BOOK_SORT_KEY,'unknown-value');
    expect(readStoredSort(BOOK_SORT_KEY,BOOK_SORT_OPTIONS,'default')).toBe('default');
  });

  it('sorts books by recent read, updated, created, chapters, and name',()=>{
    const a=makeBook({id:'a',title:'Beta',chapterCount:10,createdAt:300,updatedAt:200});
    const b=makeBook({id:'b',title:'Alpha',chapterCount:50,createdAt:100,updatedAt:400});
    const c=makeBook({id:'c',title:'Gamma',chapterCount:20,createdAt:200,updatedAt:300});
    const reading=new Map<string,Progress>([['c',makeProgress('c',900)],['a',makeProgress('a',500)]]);
    const list=[a,b,c];

    expect(sortLibraryBooks(list,'default',reading,item=>item.title).map(item=>item.id)).toEqual(['a','b','c']);
    expect(sortLibraryBooks(list,'recent-read',reading,item=>item.title).map(item=>item.id)).toEqual(['c','a','b']);
    expect(sortLibraryBooks(list,'updated-desc',reading,item=>item.title).map(item=>item.id)).toEqual(['b','c','a']);
    expect(sortLibraryBooks(list,'created-desc',reading,item=>item.title).map(item=>item.id)).toEqual(['a','c','b']);
    expect(sortLibraryBooks(list,'chapters-desc',reading,item=>item.title).map(item=>item.id)).toEqual(['b','c','a']);
    expect(sortLibraryBooks(list,'name-asc',reading,item=>item.title).map(item=>item.id)).toEqual(['b','a','c']);
    expect(sortLibraryBooks(list,'name-desc',reading,item=>item.title).map(item=>item.id)).toEqual(['c','a','b']);
  });

  it('sorts album groups by recent read, updated, created, book count, and name',()=>{
    const groups:SortableAlbumGroup[]=[
      {album:{path:'Tác giả B',name:'Tác giả B',parent:null,bookCount:1,ownBookCount:1,txtCount:1,epubCount:0,children:[]},items:[makeBook({id:'b1',title:'B1',createdAt:100,updatedAt:500})],albumMatch:true},
      {album:{path:'Tác giả A',name:'Tác giả A',parent:null,bookCount:2,ownBookCount:2,txtCount:2,epubCount:0,children:[]},items:[makeBook({id:'b2',title:'B2',createdAt:300,updatedAt:200}),makeBook({id:'b3',title:'B3',createdAt:250,updatedAt:150})],albumMatch:true},
      {album:{path:'Tác giả C',name:'Tác giả C',parent:null,bookCount:1,ownBookCount:1,txtCount:1,epubCount:0,children:[]},items:[makeBook({id:'b4',title:'B4',createdAt:200,updatedAt:400})],albumMatch:true},
    ];
    const reading=new Map<string,Progress>([['b4',makeProgress('b4',999)]]);

    expect(sortAlbumGroups(groups,'default',reading,album=>album.name).map(g=>g.album.name)).toEqual(['Tác giả B','Tác giả A','Tác giả C']);
    expect(sortAlbumGroups(groups,'recent-read',reading,album=>album.name).map(g=>g.album.name)).toEqual(['Tác giả C','Tác giả B','Tác giả A']);
    expect(sortAlbumGroups(groups,'updated-desc',reading,album=>album.name).map(g=>g.album.name)).toEqual(['Tác giả B','Tác giả C','Tác giả A']);
    expect(sortAlbumGroups(groups,'created-desc',reading,album=>album.name).map(g=>g.album.name)).toEqual(['Tác giả A','Tác giả C','Tác giả B']);
    expect(sortAlbumGroups(groups,'books-desc',reading,album=>album.name).map(g=>g.album.name)).toEqual(['Tác giả A','Tác giả B','Tác giả C']);
    expect(sortAlbumGroups(groups,'name-asc',reading,album=>album.name).map(g=>g.album.name)).toEqual(['Tác giả A','Tác giả B','Tác giả C']);
    expect(sortAlbumGroups(groups,'name-desc',reading,album=>album.name).map(g=>g.album.name)).toEqual(['Tác giả C','Tác giả B','Tác giả A']);
  });
});
