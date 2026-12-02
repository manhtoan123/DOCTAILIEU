import {DatabaseSync,type SQLInputValue} from 'node:sqlite';
import {readdirSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import type {D1Database,R2Bucket} from '@cloudflare/workers-types';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {handleCloudLibrary,type CloudLibraryEnv} from '../server/cloud-library';
import {originalObjectKey,type OriginalDescriptor} from '../src/features/sync-cloud/services/cloud-original-schema';

const digest=(body:Uint8Array|string)=>createHash('sha256').update(body).digest('hex');
const databases:DatabaseSync[]=[];

afterEach(()=>{
  vi.restoreAllMocks();
  for(const database of databases.splice(0))database.close();
});

function setupFullDb(){
  const sql=new DatabaseSync(':memory:');
  databases.push(sql);
  const files=readdirSync(new URL('../migrations/',import.meta.url))
    .filter(file=>file.endsWith('.sql'))
    .sort();
  for(const file of files){
    sql.exec(readFileSync(new URL(`../migrations/${file}`,import.meta.url),'utf8'));
  }

  let failDelete=false;
  const objects=new Map<string,Uint8Array<ArrayBuffer>>();
  const checksum=new Map<string,string>();

  const db={
    prepare(query:string){
      let args:SQLInputValue[]=[];
      return {
        bind(...input:SQLInputValue[]){args=input;return this;},
        async first(){return sql.prepare(query).get(...args)??null;},
        async all(){return {success:true,results:sql.prepare(query).all(...args)};},
        async run(){
          const result=sql.prepare(query).run(...args);
          return {success:true,meta:{changes:Number(result.changes)}};
        },
      };
    },
    async batch(statements:{run:()=>Promise<unknown>}[]){
      const out=[];
      for(const stmt of statements)out.push(await stmt.run());
      return out;
    },
  };

  const metadata=(key:string)=>objects.has(key)?{
    key,
    size:objects.get(key)!.length,
    customMetadata:{sha256:checksum.get(key)!},
    checksums:{sha256:Uint8Array.from(Buffer.from(checksum.get(key)!,'hex')).buffer},
  }:null;

  const bucket={
    head:vi.fn(async(key:string)=>metadata(key)),
    put:vi.fn(async(key:string,body:ReadableStream<Uint8Array>|Uint8Array,options:{sha256:string})=>{
      const raw=body instanceof Uint8Array?new Uint8Array(body):new Uint8Array(await new Response(body).arrayBuffer());
      if(digest(raw)!==options.sha256)throw new Error('checksum mismatch');
      if(objects.has(key))return null;
      objects.set(key,raw);
      checksum.set(key,options.sha256);
      return metadata(key);
    }),
    get:vi.fn(async(key:string)=>{
      const obj=metadata(key);
      return obj?{...obj,body:new Response(objects.get(key)!).body}:null;
    }),
    delete:vi.fn(async(key:string|string[])=>{
      if(failDelete)throw new Error('simulated R2 delete error');
      for(const item of typeof key==='string'?[key]:key){
        objects.delete(item);
        checksum.delete(item);
      }
    }),
  };

  const env:CloudLibraryEnv={
    DB:db as unknown as D1Database,
    LIBRARY_BUCKET:bucket as unknown as R2Bucket,
    AUTH_PASSWORD_HASH:'',
    PUBLIC_LIBRARY:'1',
  };

  const req=(path:string,init:RequestInit={})=>{
    const headers=new Headers(init.headers);
    headers.set('Origin','https://synthetic.test');
    return new Request('https://synthetic.test'+path,{...init,headers});
  };
  const run=(request:Request)=>handleCloudLibrary(request,env);
  const putBook=async(bookId:string,payload='{"book":1}')=>{
    const body=new TextEncoder().encode(payload);
    const sha=digest(body);
    const res=await run(req(`/api/cloud/books/${bookId}`,{
      method:'PUT',
      headers:{'Content-Type':'application/json','X-Content-SHA256':sha,'X-Book-Title':encodeURIComponent(`Book ${bookId.slice(0,6)}`)},
      body,
    }));
    expect(res.status).toBe(201);
    return {bytes:body.byteLength,sha};
  };
  const budget=()=>sql.prepare('SELECT used_bytes, reclaimed_bytes FROM cloud_storage_budget WHERE id=1').get() as {used_bytes:number;reclaimed_bytes:number};
  return {
    sql,env,objects,bucket,req,run,putBook,budget,
    setFailDelete(v:boolean){failDelete=v;},
  };
}

describe('cloud storage budget reclaim on verified R2 delete',()=>{
  const bookA='11111111-1111-4000-8000-000000000001';
  const bookB='11111111-1111-4000-8000-000000000002';
  const srcA='22222222-2222-4000-8000-000000000001';
  const srcB='22222222-2222-4000-8000-000000000002';

  it('reclaims snapshot and original bytes after R2 delete and stays idempotent on repeat DELETE',async()=>{
    const s=setupFullDb();
    const {bytes:snapBytes}=await s.putBook(bookA,'{"chapters":["hello"]}');
    const raw=new Uint8Array(2048).fill(65);
    const desc:OriginalDescriptor={version:1,sourceId:srcA,name:'a.txt',relativePath:'a.txt',encoding:'utf-8',sha256:digest(raw),bytes:raw.byteLength};
    expect((await s.run(s.req(`/api/cloud/books/${bookA}/originals/${srcA}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(desc)}))).status).toBe(201);
    expect((await s.run(s.req(`/api/cloud/books/${bookA}/originals/${srcA}/data`,{method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:raw}))).status).toBe(201);

    const total=snapBytes+raw.byteLength;
    expect(s.budget()).toEqual({used_bytes:total,reclaimed_bytes:0});

    expect((await s.run(s.req(`/api/cloud/books/${bookA}`,{method:'DELETE'}))).status).toBe(200);
    expect(s.objects.size).toBe(0);
    expect(s.budget()).toEqual({used_bytes:0,reclaimed_bytes:total});

    // Repeat DELETE must never double-reclaim
    expect((await s.run(s.req(`/api/cloud/books/${bookA}`,{method:'DELETE'}))).status).toBe(200);
    expect(s.budget()).toEqual({used_bytes:0,reclaimed_bytes:total});
    expect((s.sql.prepare('SELECT COUNT(*) AS c FROM cloud_storage_budget_reclaims').get() as {c:number}).c).toBe(2);
  });

  it('does not reclaim budget when R2 delete fails, then reclaims cleanly on retry DELETE',async()=>{
    const s=setupFullDb();
    const {bytes:snapBytes}=await s.putBook(bookA,'{"chapters":["retry"]}');
    s.setFailDelete(true);
    expect((await s.run(s.req(`/api/cloud/books/${bookA}`,{method:'DELETE'}))).status).toBe(200);
    expect(s.budget()).toEqual({used_bytes:snapBytes,reclaimed_bytes:0});

    s.setFailDelete(false);
    expect((await s.run(s.req(`/api/cloud/books/${bookA}`,{method:'DELETE'}))).status).toBe(200);
    expect(s.budget()).toEqual({used_bytes:0,reclaimed_bytes:snapBytes});
  });

  it('retains shared EPUB budget until the last live referencing book is deleted',async()=>{
    const s=setupFullDb();
    const {bytes:snapA}=await s.putBook(bookA,'{"a":1}');
    const {bytes:snapB}=await s.putBook(bookB,'{"b":2}');
    const epub=new Uint8Array(4096).fill(80);
    const sha=digest(epub);
    const descA:OriginalDescriptor={version:1,sourceId:srcA,name:'shared.epub',relativePath:'shared.epub',encoding:'epub',sha256:sha,bytes:epub.byteLength,sharedEpub:true};
    const descB:OriginalDescriptor={version:1,sourceId:srcB,name:'shared.epub',relativePath:'shared.epub',encoding:'epub',sha256:sha,bytes:epub.byteLength,sharedEpub:true};

    expect((await s.run(s.req(`/api/cloud/books/${bookA}/originals/${srcA}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(descA)}))).status).toBe(201);
    expect((await s.run(s.req(`/api/cloud/books/${bookA}/originals/${srcA}/data`,{method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:epub}))).status).toBe(201);
    expect((await s.run(s.req(`/api/cloud/books/${bookB}/originals/${srcB}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(descB)}))).status).toBe(200);

    expect(s.budget()).toEqual({used_bytes:snapA+snapB+epub.byteLength,reclaimed_bytes:0});

    // Deleting owner bookA must reclaim ONLY snapA, NOT the shared EPUB while bookB is live
    expect((await s.run(s.req(`/api/cloud/books/${bookA}`,{method:'DELETE'}))).status).toBe(200);
    expect(s.objects.has(originalObjectKey(bookA,descA))).toBe(true);
    expect(s.budget()).toEqual({used_bytes:snapB+epub.byteLength,reclaimed_bytes:snapA});

    // Attempting a direct forged reclaim while bookB still references the shared EPUB must be rejected
    expect(()=>s.sql.prepare("INSERT INTO cloud_storage_budget_reclaims VALUES('original',?,?,?,1)").run(bookA,srcA,epub.byteLength)).toThrow('invalid_budget_reclaim');

    // Deleting last referencing bookB releases shared EPUB object and reclaims BOTH snapB and epub
    expect((await s.run(s.req(`/api/cloud/books/${bookB}`,{method:'DELETE'}))).status).toBe(200);
    expect(s.objects.has(originalObjectKey(bookA,descA))).toBe(false);
    expect(s.budget()).toEqual({used_bytes:0,reclaimed_bytes:snapA+snapB+epub.byteLength});
  });

  it('still blocks unauthorized budget decreases, live-book reclaims, repair double-reclaims, and receipt tampering',async()=>{
    const s=setupFullDb();
    const {bytes:snapA}=await s.putBook(bookA,'{"guard":true}');
    const raw=new Uint8Array(512).fill(70);
    const desc:OriginalDescriptor={version:1,sourceId:srcA,name:'g.txt',relativePath:'g.txt',encoding:'utf-8',sha256:digest(raw),bytes:raw.byteLength};
    expect((await s.run(s.req(`/api/cloud/books/${bookA}/originals/${srcA}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(desc)}))).status).toBe(201);

    // Direct budget decrease still forbidden
    expect(()=>s.sql.exec('UPDATE cloud_storage_budget SET used_bytes=0 WHERE id=1')).toThrow('storage_budget_decrease_forbidden');
    // Reclaiming a live (non-deleted) book is forbidden
    expect(()=>s.sql.prepare("INSERT INTO cloud_storage_budget_reclaims VALUES('book',?,'',?,1)").run(bookA,snapA)).toThrow('invalid_budget_reclaim');

    // Legacy 19/11 repair entry prevents double-reclaim of that original
    s.sql.prepare('INSERT INTO cloud_book_deletions VALUES(?,1)').run(bookA);
    s.sql.prepare('INSERT INTO cloud_original_budget_repairs VALUES(?,?,?,?,1)').run(bookA,srcA,raw.byteLength,snapA+raw.byteLength);
    expect(()=>s.sql.prepare("INSERT INTO cloud_storage_budget_reclaims VALUES('original',?,?,?,1)").run(bookA,srcA,raw.byteLength)).toThrow('invalid_budget_reclaim');

    // Valid book reclaim succeeds and receipt becomes immutable
    s.sql.prepare("INSERT INTO cloud_storage_budget_reclaims VALUES('book',?,'',?,1)").run(bookA,snapA);
    expect(()=>s.sql.exec('DELETE FROM cloud_storage_budget_reclaims')).toThrow('storage_reservation_retained');
    expect(()=>s.sql.exec('UPDATE cloud_storage_budget_reclaims SET bytes=1')).toThrow('storage_reservation_retained');
  });
});
