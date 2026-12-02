import type {Book} from '../../../core/domain';

export interface AlbumNode {
  path:string;
  name:string;
  parent:string|null;
  children:AlbumNode[];
  ownBookCount:number;
  bookCount:number;
  txtCount:number;
  epubCount:number;
}

export function albumContains(parent:string,album?:string):boolean{
  return album===parent||Boolean(album?.split('/').every(Boolean)&&parent.split('/').every(Boolean)&&album.startsWith(`${parent}/`));
}

/** Groups books under each valid album prefix path in a single pass, matching albumContains(). */
export function groupBooksByAlbum<T extends Pick<Book,'album'>>(books:readonly T[]):Map<string,T[]>{
  const grouped=new Map<string,T[]>();
  const push=(path:string,book:T)=>{
    let list=grouped.get(path);
    if(!list){list=[];grouped.set(path,list);}
    list.push(book);
  };
  for(const book of books){
    const album=book.album;
    if(!album)continue;
    const segments=album.split('/');
    if(segments.every(Boolean)){
      let prefix='';
      for(const segment of segments){
        prefix=prefix?`${prefix}/${segment}`:segment;
        push(prefix,book);
      }
    }else{
      push(album,book);
    }
  }
  return grouped;
}

export function buildAlbumTree(albums:string[],books:(Pick<Book,'album'>&{format?:'txt'|'epub'|null})[]){
  const nodes=new Map<string,AlbumNode>();
  const roots:AlbumNode[]=[];
  for(const album of new Set([...albums,...books.map(book=>book.album).filter((name):name is string=>Boolean(name))])){
    const segments=album.split('/');
    const parts=segments.every(Boolean)?segments:[album];
    let parent:AlbumNode|undefined;
    for(let index=0;index<parts.length;index++){
      const path=parts.slice(0,index+1).join('/');
      let node=nodes.get(path);
      if(!node){
        node={path,name:parts[index],parent:parent?.path??null,children:[],ownBookCount:0,bookCount:0,txtCount:0,epubCount:0};
        nodes.set(path,node);
        if(parent)parent.children.push(node);else roots.push(node);
      }
      parent=node;
    }
  }
  for(const book of books){
    const node=book.album?nodes.get(book.album):undefined;
    if(!node)continue;
    node.ownBookCount++;
    if(book.format==='txt')node.txtCount++;
    if(book.format==='epub')node.epubCount++;
  }
  function countAndSort(group:AlbumNode[]):number{
    group.sort((left,right)=>left.name.localeCompare(right.name,'vi'));
    return group.reduce((total,node)=>{
      node.bookCount=node.ownBookCount+countAndSort(node.children);
      for(const child of node.children){
        node.txtCount+=child.txtCount;
        node.epubCount+=child.epubCount;
      }
      return total+node.bookCount;
    },0);
  }
  countAndSort(roots);
  return {roots,nodes};
}
