import 'fake-indexeddb/auto';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import type {D1Database} from '@cloudflare/workers-types';
import {db,deleteBook} from '../src/core/db';
import {hashBlob} from '../src/features/import-export/services/backup';
import * as backupModule from '../src/features/import-export/services/backup';
import {convertedEpubData,convertedEpubNodes,convertedEpubWords,epubContentFingerprint,loadEpubArchive} from '../src/features/import-export/services/epub-render';
import {sharedRecordId,validateSharedRecord,type SharedRecord} from '../src/features/sync-cloud/services/shared-state-schema';
import {readSharedReplica,sharedSyncStatus,syncSharedState,type SharedStateRow} from '../src/features/sync-cloud/services/shared-state-sync';
import {handleSharedState} from '../server/shared-state';
import type {Book} from '../src/core/domain';
import type {EpubLayout} from '../src/features/import-export/services/epub-layout-schema';
import type {Token} from '../src/features/names-convert/services/language';

const mockedPackage=vi.hoisted(()=>({open:vi.fn()}));
vi.mock('../src/features/import-export/services/epub-package',()=>({
 openEpubPackage:mockedPackage.open,
 epubText:async()=>'',
}));

const origin='https://epub-sync-perf.example';
const bookId='00000000-0000-4000-8000-000000000201';
const sourceId='00000000-0000-4000-8000-000000000202';
const layout:EpubLayout={
 path:'OPS/ch1.xhtml',
 body:'<body xmlns="http://www.w3.org/1999/xhtml"><h1>標題</h1><p>甲乙丙</p></body>',
 styles:[{path:'OPS/style.css',text:'p{margin:0}'}],
 nodes:['標題','甲乙丙'],
};

class NativeD1 {
 native=new DatabaseSync(':memory:');
 constructor(){
  for(const name of ['0002_cloud_library.sql','0003_cloud_book_deletions.sql','0004_cloud_book_albums.sql','0010_shared_state.sql']){
   this.native.exec(readFileSync(new URL(`../migrations/${name}`,import.meta.url),'utf8'));
  }
 }
 prepare(sql:string){
  const fixture=this;let params:any[]=[];
  return {
   bind(...next:any[]){if(next.length>100)throw Error('D1 max 100 params');params=next;return this;},
   execute(){const st=fixture.native.prepare(sql);return {results:st.columns().length?st.all(...params):(st.run(...params),[]),success:true};},
   async first(){return this.execute().results[0]??null;},
   async all(){return this.execute();},
   async run(){return this.execute();},
  };
 }
 async batch(statements:ReturnType<NativeD1['prepare']>[]){
  this.native.exec('BEGIN');
  try{const res=statements.map(s=>s.execute());this.native.exec('COMMIT');return res;}
  catch(e){this.native.exec('ROLLBACK');throw e;}
 }
 ready(id:string){
  this.native.prepare("INSERT INTO cloud_books(id,title,sha256,bytes,state,object_key,updated_at) VALUES(?,'Synthetic',?,1,'ready',?,1)").run(id,'a'.repeat(64),`synthetic/${id}`);
 }
 close(){this.native.close();}
}

beforeEach(async()=>{
 await db.delete();
 await db.open();
 vi.stubGlobal('location',{origin});
 const store=new Map<string,string>();
 vi.stubGlobal('localStorage',{
  getItem:(k:string)=>store.get(k)??null,
  setItem:(k:string,v:string)=>store.set(k,v),
  removeItem:(k:string)=>store.delete(k),
 });
 mockedPackage.open.mockReset();
 mockedPackage.open.mockImplementation(async(blob:Blob)=>({
  blob,
  entries:new Map(),
  title:'Synthetic',
  author:'Author',
  spine:[{path:layout.path,title:'Ch 1'}],
 }));
});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});

describe('EPUB & Cloud Sync performance optimizations',()=>{
 it('caches verified regular EPUB packages across chapter switches and invalidates on source mutation or book deletion',async()=>{
  const payload=new Uint8Array([80,75,3,4,10,20,30,40]);
  const blob=new Blob([payload]);
  const sha256=await hashBlob(blob);
  const source={version:1 as const,sourceId,name:'novel.epub',relativePath:'novel.epub',encoding:'epub' as const,sha256,bytes:blob.size};
  const book:Book={id:bookId,title:'Novel',author:'Author',createdAt:1,updatedAt:1,status:'ready',chapterCount:2,charCount:10,epub:{source,spine:[layout.path]}};
  await db.books.put(book);
  await db.sources.put({id:sourceId,bookId,name:source.name,relativePath:source.relativePath,encoding:'epub',sha256,bytes:blob.size,blob});

  const hashSpy=vi.spyOn(backupModule,'hashBlob');
  const signal=new AbortController().signal;
  const first=await loadEpubArchive(bookId,signal);
  const second=await loadEpubArchive(bookId,signal);
  const third=await loadEpubArchive(bookId,signal);
  expect(second).toBe(first);
  expect(third).toBe(first);
  expect(mockedPackage.open).toHaveBeenCalledTimes(1);
  expect(hashSpy).toHaveBeenCalledTimes(1);

  await db.sources.update(sourceId,{blob:new Blob([payload])});
  const fourth=await loadEpubArchive(bookId,signal);
  expect(fourth).not.toBe(first);
  expect(mockedPackage.open).toHaveBeenCalledTimes(2);
  expect(hashSpy).toHaveBeenCalledTimes(2);

  await deleteBook(bookId);
  await expect(loadEpubArchive(bookId,signal)).rejects.toThrow('EPUB chưa sẵn sàng');
 });

 it('hashBlob produces exact SHA-256 across small, boundary and multi-chunk blobs with <=256KiB slices',async()=>{
  let maxRead=0;
  const origArrayBuffer=Blob.prototype.arrayBuffer;
  vi.spyOn(Blob.prototype,'arrayBuffer').mockImplementation(function(this:Blob){
   maxRead=Math.max(maxRead,this.size);
   return origArrayBuffer.call(this);
  });
  for(const size of [0,100,262144,262145,700000]){
   const bytes=new Uint8Array(size);
   for(let i=0;i<size;i++)bytes[i]=(i*31+7)&255;
   const expected=createHash('sha256').update(bytes).digest('hex');
   expect(await hashBlob(new Blob([bytes]))).toBe(expected);
  }
  expect(maxRead).toBeLessThanOrEqual(262144);
 });

 it('convertedEpubData and epubContentFingerprint produce exact results and detect content changes',()=>{
  const tokens:Token[]=[
   {sourceStart:0,sourceEnd:2,source:'標題',targetText:'Tiêu đề',type:'word',meanings:[],hanviet:'tiêu đề'},
   {sourceStart:2,sourceEnd:3,source:'\n',targetText:'\n',type:'punctuation',meanings:[],hanviet:''},
   {sourceStart:3,sourceEnd:4,source:'甲',targetText:'Giáp ',type:'word',meanings:[],hanviet:'giáp'},
   {sourceStart:4,sourceEnd:5,source:'乙',targetText:'Ất ',type:'word',meanings:[],hanviet:'ất'},
   {sourceStart:5,sourceEnd:6,source:'丙',targetText:'Bính',type:'word',meanings:[],hanviet:'bính'},
  ];
  const combined=convertedEpubData(layout,tokens,false);
  expect(combined.nodes).toEqual(convertedEpubNodes(layout,tokens,false));
  expect(combined.words).toEqual(convertedEpubWords(layout,tokens,false));
  const fpA=epubContentFingerprint(combined.nodes,combined.words,[]);
  const fpB=epubContentFingerprint([...combined.nodes],[...combined.words],[]);
  const fpC=epubContentFingerprint(['Khác',combined.nodes[1]],combined.words,[]);
  expect(fpA).toBe(fpB);
  expect(fpA).not.toBe(fpC);
 });

 it('server batchV1 POST /api/state and scopesV1 ?scopes=1 push 60 Names in 3 batches and discover 200 remote edits in 1 call',async()=>{
  const server=new NativeD1();
  try{
   server.ready(bookId);
   const otherBook='00000000-0000-4000-8000-000000000299';
   server.ready(otherBook);
   await db.books.put({id:bookId,title:'Book',author:'',status:'ready',createdAt:1,updatedAt:1,chapterCount:1,charCount:10});
   await db.books.put({id:otherBook,title:'Other',author:'',status:'ready',createdAt:1,updatedAt:1,chapterCount:1,charCount:10});
   for(let i=0;i<60;i++)await db.names.put({id:'n-'+i,bookId,key:'名'+i,value:'Tên '+i});

   const calls:{method:string;url:string}[]=[];
   vi.stubGlobal('fetch',vi.fn(async(input:string,init?:RequestInit)=>{
    const fullUrl=new URL(input,origin).toString();
    const method=init?.method??'GET';
    calls.push({method,url:fullUrl});
    return handleSharedState(new Request(fullUrl,init),{DB:server as unknown as D1Database});
   }));

   await syncSharedState();
   expect(sharedSyncStatus().state).toBe('synced');
   const batchPosts=calls.filter(c=>c.method==='POST');
   const singlePuts=calls.filter(c=>c.method==='PUT');
   // 60 Names -> ceil(60 / 25) = 3 batch POST requests instead of 60 PUTs!
   expect(batchPosts.length).toBe(3);
   expect(singlePuts.length).toBe(2); // only the 2 book metadata records
   const meta=server.native.prepare('SELECT used_bytes, row_count FROM shared_state_meta WHERE id=1').get() as {used_bytes:number;row_count:number};
   const actual=server.native.prepare('SELECT COALESCE(SUM(bytes),0) AS used_bytes, COUNT(*) AS row_count FROM shared_state').get() as {used_bytes:number;row_count:number};
   expect(meta).toEqual(actual);
   expect(meta.row_count).toBe(62);

   // Seed 250 remote edits on otherBook directly in SQLite and verify ?scopes=1 discovers in 1 single HTTP call!
   let rev=(server.native.prepare('SELECT revision FROM shared_state_meta WHERE id=1').get() as {revision:number}).revision;
   const ins=server.native.prepare('INSERT INTO shared_state(id,scope,kind,entity_key,record,revision,deleted,bytes) VALUES(?,?,?,?,?,?,0,?)');
   server.native.exec('BEGIN');
   for(let i=0;i<250;i++){
    const rec:SharedRecord={kind:'name',bookId:otherBook,key:'遠'+i,value:'Xa '+i};
    const id=await sharedRecordId(rec),json=JSON.stringify(rec),bytes=new TextEncoder().encode(json).length;
    ins.run(id,otherBook,'name',rec.key,json,++rev,bytes);
   }
   server.native.prepare('UPDATE shared_state_meta SET revision=?').run(rev);
   server.native.exec('COMMIT');

   calls.length=0;
   await syncSharedState();
   const scopeCalls=calls.filter(c=>c.url.includes('scopes=1'));
   const legacyChangesCalls=calls.filter(c=>c.url.includes('changes=1'));
   expect(scopeCalls.length).toBe(1);
   expect(legacyChangesCalls.length).toBe(0);
   expect(await db.names.where('bookId').equals(otherBook).count()).toBe(250);
   expect(sharedSyncStatus().state).toBe('synced');
  }finally{
   server.close();
  }
 });

 it('falls back cleanly to parallel PUT when batch POST returns 405',async()=>{
  await db.books.put({id:bookId,title:'Book',author:'',status:'ready',createdAt:1,updatedAt:1,chapterCount:1,charCount:10});
  for(let i=0;i<10;i++)await db.names.put({id:'f-'+i,bookId,key:'名'+i,value:'Tên '+i});

  let rev=0,postCount=0,putCount=0;
  vi.stubGlobal('fetch',vi.fn(async(input:string,init?:RequestInit)=>{
   const url=new URL(input,origin);
   if(init?.method==='POST'){postCount++;return Response.json({error:'method_not_allowed'},{status:405});}
   if(init?.method==='PUT'){
    putCount++;
    const body=JSON.parse(init.body as string);
    return Response.json({row:{id:body.id,revision:++rev,record:validateSharedRecord(body.record)}});
   }
   if(url.searchParams.get('head')==='1')return Response.json({changesV1:true,batchV1:true,revision:rev});
   return Response.json({rows:[],cursor:rev,more:false});
  }));

  await syncSharedState();
  expect(postCount).toBe(1);
  expect(putCount).toBe(11); // 1 book + 10 names via PUT fallback
  expect(sharedSyncStatus().state).toBe('synced');
 });

 it('pulls multiple changed book scopes concurrently with bounded fan-out',async()=>{
  const bookIds=Array.from({length:6},(_,i)=>`00000000-0000-4000-8000-00000000030${i}`);
  const remoteByScope=new Map<string,SharedStateRow[]>();
  let rev=0;
  for(const id of bookIds){
   await db.books.put({id,title:'B '+id,author:'',status:'ready',createdAt:1,updatedAt:1,chapterCount:1,charCount:5});
   const rec=validateSharedRecord({kind:'name',bookId:id,key:'甲',value:'Remote '+id});
   const recId=await sharedRecordId(rec);
   remoteByScope.set(id,[{id:recId,revision:++rev,record:rec}]);
  }
  await db.settings.put({key:'shared-state-sv2-synced',value:true});

  let activeGets=0,maxConcurrentGets=0;
  vi.stubGlobal('fetch',vi.fn(async(input:string,init?:RequestInit)=>{
   const url=new URL(input,origin);
   if(init?.method==='PUT'){
    const body=JSON.parse(init.body as string);
    return Response.json({row:{id:body.id,revision:++rev,record:validateSharedRecord(body.record)}});
   }
   if(url.searchParams.get('head')==='1')return Response.json({changesV1:true,revision:rev});
   const scope=url.searchParams.get('book')??'';
   if(scope){
    activeGets++;
    maxConcurrentGets=Math.max(maxConcurrentGets,activeGets);
    await new Promise(r=>setTimeout(r,8));
    activeGets--;
   }
   return Response.json({rows:remoteByScope.get(scope)??[],cursor:rev,more:false});
  }));

  const pullHead=rev;
  await syncSharedState();
  expect(maxConcurrentGets).toBeGreaterThan(1);
  expect(maxConcurrentGets).toBeLessThanOrEqual(6);
  const replica=await readSharedReplica();
  for(const id of bookIds){
   expect(replica.cursors[id]).toBe(pullHead);
   const saved=await db.names.where('[bookId+key]').equals([id,'甲']).first();
   expect(saved?.value).toBe('Remote '+id);
  }
 });
});
