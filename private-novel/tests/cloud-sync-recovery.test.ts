import 'fake-indexeddb/auto';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {db} from '../src/core/db';
import {readCachedCloudCatalog,refreshCloudCatalog,syncLocalBooksReport} from '../src/features/sync-cloud/services/cloud-client';
import {CloudRequestError,retryCloudTransfer} from '../src/features/sync-cloud/services/cloud-sync-status';

const origin='https://catalog.example.test';
const id=(index:number)=>`00000000-0000-4000-8000-${String(index).padStart(12,'0')}`;
const row=(index:number)=>({id:id(index),title:`Truyện ${index}`,sha256:'a'.repeat(64),bytes:20,updatedAt:1});
const catalog=(index:number,cursor:string|null=null,publicAccess=true)=>Response.json(
  {books:[row(index)],cursor},publicAccess?{headers:{'X-Library-Access':'public'}}:undefined,
);

beforeEach(async()=>{await db.delete();await db.open();vi.stubGlobal('location',{origin});});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});

it('loads catalog and deletions together and caches only a complete public catalog',async()=>{
  let resolveDeleted!:(response:Response)=>void;
  const deletions=new Promise<Response>(resolve=>{resolveDeleted=resolve;});
  const fetch=vi.fn(async(path:string)=>{
    if(path.endsWith('deletions'))return deletions;
    return path.includes('cursor')?catalog(2):catalog(1,id(1));
  });
  vi.stubGlobal('fetch',fetch);
  const fresh=refreshCloudCatalog();
  await vi.waitFor(()=>expect(fetch).toHaveBeenCalledTimes(3));
  expect(await readCachedCloudCatalog()).toBeUndefined();
  resolveDeleted(Response.json({ids:[id(1)],cursor:null}));
  expect((await fresh).books.map(book=>book.id)).toEqual([id(2)]);
  expect((await readCachedCloudCatalog())?.map(book=>book.id)).toEqual([id(2)]);
  vi.stubGlobal('fetch',vi.fn(async(path:string)=>path.endsWith('deletions')?Response.json({ids:[],cursor:null}):catalog(3,null,false)));
  expect((await refreshCloudCatalog()).publicAccess).toBe(false);
  expect(await readCachedCloudCatalog()).toBeUndefined();
});

it('retains the last good cache after a failed page and immediately signals access loss',async()=>{
  const deleted=()=>Response.json({ids:[],cursor:null});
  vi.stubGlobal('fetch',vi.fn(async(path:string)=>path.endsWith('deletions')?deleted():catalog(1)));
  await refreshCloudCatalog();
  vi.stubGlobal('fetch',vi.fn(async(path:string)=>path.endsWith('deletions')?deleted():path.includes('cursor')?Response.json({}, {status:503}):catalog(2,id(2))));
  await expect(refreshCloudCatalog()).rejects.toThrow();
  expect((await readCachedCloudCatalog())?.[0].id).toBe(id(1));

  let finish!:(response:Response)=>void;
  const wait=new Promise<Response>(resolve=>{finish=resolve;});
  vi.stubGlobal('fetch',vi.fn(async(path:string)=>path.endsWith('deletions')?wait:Response.json({}, {status:401})));
  const lost=vi.fn(),refresh=refreshCloudCatalog(lost);
  const rejected=expect(refresh).rejects.toMatchObject({kind:'access'});
  await vi.waitFor(()=>expect(lost).toHaveBeenCalledOnce());
  finish(deleted());
  await rejected;
  expect(await readCachedCloudCatalog()).toBeUndefined();
});

it('returns all failures and records only byte-matched snapshot acknowledgements',async()=>{
  for(let index=1;index<=7;index++){
    await db.books.add({id:id(index),title:`Truyện ${index}`,author:'',status:'ready',createdAt:1,updatedAt:1,chapterCount:1,charCount:2});
    await db.chapters.add({id:crypto.randomUUID(),bookId:id(index),order:0,title:'Chương',text:'正文',sourceId:'',revision:1});
  }
  vi.stubGlobal('fetch',vi.fn(async(path:string,init?:RequestInit)=>{
    if(!init?.method)return Response.json({books:[],cursor:null});
    if(!path.endsWith(id(7)))return Response.json({error:'immutable_snapshot_conflict'},{status:409});
    return Response.json({id:id(7),sha256:new Headers(init.headers).get('X-Content-SHA256')});
  }));
  const onBatchProgress=vi.fn();
 const report=await syncLocalBooksReport(undefined,{onBatchProgress});
 expect(onBatchProgress.mock.calls).toEqual(Array.from({length:8},(_,processed)=>[processed,7]));
  expect(report.snapshots).toBe(1);
  expect(report.issues).toHaveLength(6);
  expect(report.issues.every(issue=>issue.stage==='snapshot'&&issue.kind==='conflict'&&issue.local?.bytes)).toBe(true);
  expect(await db.settings.where('key').startsWith(`cloud-uploaded:${origin}:`).count()).toBe(1);
  expect(await db.books.count()).toBe(7);
});

it('bounds retry attempts and follows Retry-After',async()=>{
  vi.useFakeTimers();
  const attempt=vi.fn().mockRejectedValue(new CloudRequestError('temporary','temporary',4000));
  const run=retryCloudTransfer(attempt);
  const failure=expect(run).rejects.toMatchObject({kind:'temporary'});
  await vi.advanceTimersByTimeAsync(3999);
  expect(attempt).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(4001);
  await failure;
  expect(attempt).toHaveBeenCalledTimes(3);
  attempt.mockClear().mockRejectedValue(new CloudRequestError('conflict','conflict'));
  await expect(retryCloudTransfer(attempt)).rejects.toMatchObject({kind:'conflict'});
  expect(attempt).toHaveBeenCalledOnce();
});
