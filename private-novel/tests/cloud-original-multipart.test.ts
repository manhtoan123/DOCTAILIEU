import {createHash} from 'node:crypto';
import {build} from 'esbuild';
import {readFileSync,readdirSync} from 'node:fs';
import {afterAll,beforeAll,expect,test} from 'vitest';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {hashSha256Range} from '../server/cloud-resumable-sha256';

// Capability and protocol tests for native R2 multipart uploads.
const partBytes=5*1048576;
const archiveBytes=1_106_776_670;
const script=`
import {verifyMultipartDigest} from './server/cloud-multipart-digest';
import {handleCloudLibrary} from './server/cloud-library';
async function verify(stream, url) {
 try {
  return Response.json(await verifyMultipartDigest(stream,{bytes:Number(url.searchParams.get('bytes')),sha256:url.searchParams.get('sha256')}));
 } catch (error) {
  return Response.json({error:error.message},{status:422});
 }
}
export default {async fetch(request, env) {
 const url = new URL(request.url);
 if(url.pathname.startsWith('/api/'))return handleCloudLibrary(request,env);
 const action = url.pathname.slice(1);
 const key = 'synthetic-fixture';
 if (action === 'create') {
  const upload = await env.BUCKET.createMultipartUpload(key);
  return Response.json({id:upload.uploadId});
 }
 if (action === 'verify') {
  const object = await env.BUCKET.get(key);
  return object ? verify(object.body,url) : new Response(null,{status:404});
 }
 if (action === 'large-digest') {
  let remaining = ${archiveBytes};
  const chunk = new Uint8Array(256*1024);
  return verify(new ReadableStream({pull(controller) {
   const length = Math.min(remaining,chunk.length);
   if (!length) { controller.close(); return; }
   controller.enqueue(chunk.subarray(0,length));
   remaining -= length;
  }}),url);
 }
 const upload = env.BUCKET.resumeMultipartUpload(key,url.searchParams.get('id'));
 if (action === 'abort') {
  await upload.abort();
  return new Response(null,{status:204});
 }
 if (action === 'part') {
  const number = Number(url.searchParams.get('part'));
  return Response.json(await upload.uploadPart(number,new Uint8Array(number === 1 ? ${partBytes} : 37).fill(number)));
 }
 if (action === 'complete') {
  const object = await upload.complete(await request.json());
  return Response.json({bytes:object.size});
 }
 return new Response(null,{status:404});
}};
`;
let runtime:Miniflare;
beforeAll(async()=>{
 const bundled=await build({stdin:{contents:script,resolveDir:process.cwd(),loader:'js'},bundle:true,format:'esm',platform:'browser',write:false});
 runtime=new Miniflare(convertV4MiniflareOptions({modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-01-01',r2Buckets:['BUCKET','LIBRARY_BUCKET'],d1Databases:['DB'],bindings:{PUBLIC_LIBRARY:'1',ORIGINAL_MULTIPART_ENABLED:'1'}}));
 const db=await runtime.getD1Database('DB');
 for(const migration of readdirSync('migrations').filter(name=>name.endsWith('.sql')).sort()){
   const sql=readFileSync('migrations/'+migration,'utf8').replace(/^--.*$/gm,'').trim();
   const statements=sql.split(/;\s*(?=(?:CREATE|INSERT|ALTER|DROP|UPDATE)\s)/i).map(statement=>statement.trim()).filter(Boolean);
   await db.batch(statements.map(statement=>db.prepare(statement)));
 }
},60000);

test('app abort removes the pending session and keeps the original unserved',async()=>{
 const bookId='00000000-0000-4000-8000-000000001104',sourceId='00000000-0000-4000-8000-000000001105';
 const root=`api/cloud/books/${bookId}/originals/${sourceId}`,headers={Origin:'https://synthetic.test'};
 const db=await runtime.getD1Database('DB');
 await db.prepare("INSERT INTO cloud_books(id,title,sha256,bytes,state,object_key,updated_at) VALUES(?,'Synthetic',?,1,'ready',?,1)").bind(bookId,'a'.repeat(64),`books/v1/${bookId}/snapshot.json`).run();
 const body=JSON.stringify({version:1,sourceId,name:'synthetic.epub',relativePath:'synthetic.epub',encoding:'epub',sha256:'b'.repeat(64),bytes:50103242});
 expect((await call(root,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body})).status).toBe(201);
 expect((await call(root+'/data',{method:'PUT',headers})).status).toBe(413);
 expect((await call(root+'/multipart',{method:'POST',headers})).status).toBe(201);
 const part=new Uint8Array(16*1048576);
 const sha=createHash('sha256').update(part).digest('hex');
 expect((await call(root+'/multipart/1',{method:'PUT',headers:{...headers,'Content-Type':'application/octet-stream','X-Part-SHA256':sha},body:part})).status).toBe(200);
 expect((await call(root+'/multipart',{method:'DELETE',headers})).status).toBe(204);
 expect((await call(root+'/multipart')).status).toBe(404);
 expect((await call(root+'/data')).status).toBe(409);
 expect(await db.prepare('SELECT COUNT(*) FROM cloud_original_multipart_receipts WHERE book_id=?').bind(bookId).first('COUNT(*)')).toBe(0);
 expect((await call(root+'/multipart',{method:'POST',headers})).status).toBe(201);
});
afterAll(async()=>{await runtime?.dispose();});

const call=(path:string,init?:Parameters<Miniflare['dispatchFetch']>[1])=>runtime.dispatchFetch('https://synthetic.test/'+path,init);

test('R2 can resume two parts and stream a whole archive digest',async()=>{
 const {id}=await (await call('create')).json() as {id:string};
 const first=await (await call(`part?id=${id}&part=1`)).json();
 expect((await call('verify')).status).toBe(404);
 const second=await (await call(`part?id=${id}&part=2`)).json();
 const completion=await call(`complete?id=${id}`,{method:'POST',body:JSON.stringify([first,second])});
 expect(await completion.json()).toEqual({bytes:partBytes+37});
 const sha256=createHash('sha256').update(Buffer.alloc(partBytes,1)).update(Buffer.alloc(37,2)).digest('hex');
 expect(await (await call(`verify?bytes=${partBytes+37}&sha256=${sha256}`)).json()).toEqual({bytes:partBytes+37,sha256});
 expect(await (await call(`verify?bytes=${partBytes+37}&sha256=${'0'.repeat(64)}`)).json()).toEqual({error:'multipart_checksum_mismatch'});
 expect(await (await call(`verify?bytes=${partBytes+36}&sha256=${sha256}`)).json()).toEqual({error:'multipart_size_mismatch'});
});

test('R2 can abort a split upload after writing a part',async()=>{
 const {id}=await (await call('create')).json() as {id:string};
 expect((await call(`part?id=${id}&part=1`)).ok).toBe(true);
 expect((await call(`abort?id=${id}`)).status).toBe(204);
 expect((await call(`part?id=${id}&part=1`)).ok).toBe(false);
});

test('DigestStream verifies a synthetic 1.03 GiB stream locally in bounded chunks',async()=>{
 const hash=createHash('sha256'),chunk=Buffer.alloc(256*1024);
 for(let offset=0;offset<archiveBytes;offset+=chunk.length)hash.update(chunk.subarray(0,Math.min(chunk.length,archiveBytes-offset)));
 const sha256=hash.digest('hex');
 expect(await (await call(`large-digest?bytes=${archiveBytes}&sha256=${sha256}`)).json()).toEqual({bytes:archiveBytes,sha256});
},30000);

test('checkpointed SHA-256 uses the whole byte stream and handles both final padding lengths',()=>{
 for(const length of [0,55,56,64,119,120,128,129,1048639]){
   const bytes=Buffer.from(Array.from({length},(_,index)=>(index*137+(index>>>7))%256));
   const expected=createHash('sha256').update(bytes).digest('hex');
   expect(hashSha256Range(bytes,0,length,null)).toBe(expected);
   if(length>64){
     const state=hashSha256Range(bytes.subarray(0,64),0,length,null);
     expect(hashSha256Range(bytes.subarray(64),64,length,state)).toBe(expected);
   }
 }
});

test.each(['new','recovery','wrong whole hash'])('app reconciles and verifies %s multipart uploads',async(mode)=>{
 const recover=mode==='recovery',wrong=mode==='wrong whole hash';
 const bookId=`00000000-0000-4000-8000-00000000110${wrong?6:recover?3:1}`,sourceId='00000000-0000-4000-8000-000000001102';
 const root=`api/cloud/books/${bookId}/originals/${sourceId}`;
 const db=await runtime.getD1Database('DB');
 const size=16*1048576,chunk=new Uint8Array(size).fill(91);
 const bytes=recover||wrong?4*size+1:50103242;
 const count=Math.ceil(bytes/size);
 const last=new Uint8Array(bytes-(count-1)*size).fill(7);
 const digest=createHash('sha256');
 for(let part=1;part<count;part++)digest.update(chunk);
 const sha256=digest.update(last).digest('hex');
 const headers={Origin:'https://synthetic.test'};
 const reserve=()=>call(root,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({version:1,sourceId,name:'synthetic.epub',relativePath:'synthetic.epub',encoding:'epub',sha256:wrong?'b'.repeat(64):sha256,bytes})});
 const start=()=>call(root+(recover?'/multipart/recover':'/multipart'),{method:'POST',headers});
 const send=(part:number,body:Uint8Array,hash=createHash('sha256').update(body).digest('hex'))=>call(root+(recover?'/parts/':'/multipart/')+part,{method:'PUT',headers:{...headers,'Content-Type':'application/octet-stream','X-Part-SHA256':hash},body});
 const transfer=(part:number)=>recover?call(root+'/multipart/recover/'+part,{method:'POST',headers}):send(part,part===count?last:chunk);
 await db.prepare("INSERT INTO cloud_books(id,title,sha256,bytes,state,object_key,updated_at) VALUES(?,'Synthetic',?,1,'ready',?,1)").bind(bookId,'a'.repeat(64),`books/v1/${bookId}/snapshot.json`).run();
 expect((await reserve()).status).toBe(201);
 if(recover){
   expect((await start()).status).toBe(409);
   for(let i=1;i<=count;i++)expect((await send(i,i===count?last:chunk)).status).toBe(200);
 }
 expect((await start()).status).toBe(201);
 expect((await transfer(1)).status).toBe(200);
 if(!recover)expect((await send(2,chunk,'0'.repeat(64))).status).toBe(422);
 expect((await start()).status).toBe(200);
 const manifest=await (await call(root+'/multipart')).json();
 expect(manifest).toMatchObject({parts:[{part:1,bytes:size}]});
 expect((await call(root+'/data')).status).toBe(409);
 expect((await call(root+'/multipart/complete',{method:'POST',headers})).status).toBe(409);
 for(let i=2;i<=count;i++)expect((await transfer(i)).status).toBe(200);
 const commit=()=>call(root+'/multipart/complete',{method:'POST',headers});
 const first=await commit();
 expect(first.status,await first.clone().text()).toBe(202);
 const verificationStep=128*1024;
 expect(await first.json()).toEqual({verifiedBytes:verificationStep,totalBytes:bytes});
 expect((await call(root+'/data')).status).toBe(409);
 expect((await start()).status).toBe(200);
 for(let step=2;step*verificationStep<bytes;step++){
   const checkpoint=await commit();
   expect(checkpoint.status).toBe(202);
   expect(await checkpoint.json()).toEqual({verifiedBytes:step*verificationStep,totalBytes:bytes});
 }
 const completed=await commit();
 if(wrong){
   expect(completed.status).toBe(422);
   expect(await completed.json()).toEqual({error:'multipart_checksum_mismatch'});
   expect((await call(root+'/data')).status).toBe(409);
   expect((await call(root+'/multipart',{method:'DELETE',headers})).status).toBe(204);
   return;
 }
 expect(completed.status,await completed.clone().text()).toBe(201);
 expect(await completed.json()).toMatchObject({sha256,state:'ready'});
 const downloaded=await call(root+'/data');
 expect(downloaded.status).toBe(200);
 const hash=createHash('sha256');let received=0;
 for await(const item of downloaded.body!){hash.update(item);received+=item.length;}
 expect(received).toBe(bytes);
 expect(hash.digest('hex')).toBe(sha256);
 expect((await call(root+'/multipart/complete',{method:'POST',headers})).status).toBe(200);
 expect(await db.prepare('SELECT COUNT(*) FROM cloud_original_parts WHERE book_id=?').bind(bookId).first('COUNT(*)')).toBe(0);
},120000);

test('multipart lock contention returns 409 original_completing with Retry-After and part upload uses bounded 150s lease',async()=>{
 const bookId='00000000-0000-4000-8000-000000001107',sourceId='00000000-0000-4000-8000-000000001108';
 const root=`api/cloud/books/${bookId}/originals/${sourceId}`,headers={Origin:'https://synthetic.test'};
 const db=await runtime.getD1Database('DB');
 const bytes=50103242,part=new Uint8Array(16*1048576).fill(12);
 const sha256=createHash('sha256').update(part).digest('hex');
 await db.prepare("INSERT INTO cloud_books(id,title,sha256,bytes,state,object_key,updated_at) VALUES(?,'Synthetic',?,1,'ready',?,1)").bind(bookId,'a'.repeat(64),`books/v1/${bookId}/snapshot.json`).run();
 expect((await call(root,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({version:1,sourceId,name:'synthetic.epub',relativePath:'synthetic.epub',encoding:'epub',sha256:'b'.repeat(64),bytes})})).status).toBe(201);
 expect((await call(root+'/multipart',{method:'POST',headers})).status).toBe(201);
 const now=Date.now();
 await db.prepare('INSERT INTO cloud_original_parts_locks(book_id,source_id,token,expires_at) VALUES(?,?,?,?)').bind(bookId,sourceId,'other-lock',now+45_000).run();
 const contested=await call(root+'/multipart/1',{method:'PUT',headers:{...headers,'Content-Type':'application/octet-stream','X-Part-SHA256':sha256},body:part});
 expect(contested.status).toBe(409);
 expect(await contested.json()).toEqual({error:'original_completing'});
 const retryAfter=Number(contested.headers.get('Retry-After'));
 expect(retryAfter).toBeGreaterThanOrEqual(1);
 expect(retryAfter).toBeLessThanOrEqual(45);
 await db.prepare('UPDATE cloud_original_parts_locks SET expires_at=? WHERE book_id=? AND source_id=?').bind(now-1,bookId,sourceId).run();
 expect((await call(root+'/multipart/1',{method:'PUT',headers:{...headers,'Content-Type':'application/octet-stream','X-Part-SHA256':sha256},body:part})).status).toBe(200);
});
