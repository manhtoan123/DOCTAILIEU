import type {CloudLibraryEnv} from './cloud-library';
import {originalPartBytes,originalPartCount} from '../src/features/import-export/services/original-parts';
import {hashSha256Range} from './cloud-resumable-sha256';
import {isPendingFenced,matchesDbError,reactivatePendingReservation} from './cloud-pending-gc';

interface Original {
  book_id:string; source_id:string; bytes:number; sha256:string; object_key:string; state:'pending'|'ready';
}
interface Session {
  object_key:string; upload_id:string; expires_at:number; verified_version:string|null;recovering_legacy:number;
  integrity_version:string|null; integrity_offset:number; integrity_state:string|null;
}
interface Receipt {part:number; bytes:number; sha256:string; etag:string}
interface LegacyParts {
  complete:()=>Promise<boolean>;
  read:(part:number)=>Promise<{bytes:Uint8Array<ArrayBuffer>;sha256:string}|undefined>;
  clean:()=>Promise<void>;
}
const fail=(status:number,error:string)=>Response.json({error},{status});
const sessionLifetime=6*24*60*60*1000;
const sessionLockLifetime=60_000;
const completeLockLifetime=15_000;
const partLockLifetime=150_000;
const integrityRangeBytes=128*1024;
const hex=(digest:ArrayBuffer)=>Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');

export async function multipartInstalled(env:CloudLibraryEnv){
  return !!await env.DB.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='cloud_original_multipart'").first();
}

export async function originalMultipartSession(env:CloudLibraryEnv,row:Original){
  return env.DB.prepare('SELECT * FROM cloud_original_multipart WHERE book_id=? AND source_id=?').bind(row.book_id,row.source_id).first<Session>();
}

async function isLive(env:CloudLibraryEnv,bookId:string){
  return !!await env.DB.prepare("SELECT id FROM cloud_books WHERE id=? AND state='ready' AND NOT EXISTS(SELECT 1 FROM cloud_book_deletions WHERE id=cloud_books.id)").bind(bookId).first();
}

async function cleanUnpublished(env:CloudLibraryEnv,session:Session){
  const bucket=env.LIBRARY_BUCKET!;
  const object=await bucket.head(session.object_key);
  if(object)await bucket.delete(session.object_key);
  else await bucket.resumeMultipartUpload(session.object_key,session.upload_id).abort();
}

export async function cleanupMultipartOriginal(env:CloudLibraryEnv,row:Original){
  const session=await originalMultipartSession(env,row);
  if(!session)return;
  if(session.verified_version)await env.LIBRARY_BUCKET!.delete(session.object_key);
  else await cleanUnpublished(env,session);
}

async function readPart(request:Request,bytes:number){
  if(!request.body)throw Error('missing_part_body');
  const reader=request.body.getReader(),buffer=new Uint8Array(bytes);
  let offset=0;
  try{
    while(true){
      request.signal.throwIfAborted();
      const next=await reader.read();
      if(next.done)break;
      if(offset+next.value.byteLength>bytes)throw Error('multipart_part_size_mismatch');
      buffer.set(next.value,offset);offset+=next.value.byteLength;
    }
    if(offset!==bytes)throw Error('multipart_part_size_mismatch');
    return buffer;
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}

export async function routeOriginalMultipart(request:Request,env:CloudLibraryEnv,row:Original,action:string,part?:number,legacy?:LegacyParts){
  const bucket=env.LIBRARY_BUCKET!,{DB:db}=env;
  const identity=[row.book_id,row.source_id] as const;
  const boundSession=()=>originalMultipartSession(env,row);
  const receipts=async()=> (await db.prepare('SELECT part,bytes,sha256,etag FROM cloud_original_multipart_receipts WHERE book_id=? AND source_id=? ORDER BY part').bind(...identity).all<Receipt>()).results;
  if(action==='multipart'&&request.method==='GET'){
    const session=await boundSession();
    if(!session)return fail(404,'multipart_session_not_found');
    if(!await isLive(env,row.book_id))return fail(410,'book_deleted');
    return Response.json({expiresAt:session.expires_at,parts:await receipts()});
  }
  if(row.state==='ready'){
    if(action==='multipart/complete'&&request.method==='POST'){
      const session=await boundSession();
      if(session?.verified_version&&session.recovering_legacy)await legacy?.clean();
      return Response.json({sourceId:row.source_id,sha256:row.sha256,state:'ready'});
    }
    return fail(409,'original_already_ready');
  }
  if(['multipart','multipart/recover'].includes(action)&&request.method==='POST'){
    const reactivated=await reactivatePendingReservation(env,'original',row.book_id,row.source_id,row.bytes);
    if(!reactivated.ok){
      await request.body?.cancel().catch(()=>{});
      return fail(reactivated.reason==='budget_exceeded'?507:503,reactivated.reason==='budget_exceeded'?'cloud_storage_budget_exceeded':'original_unavailable');
    }
  }
  const now=Date.now(),token=crypto.randomUUID();
  const lease=part!==undefined?partLockLifetime:action==='multipart/complete'?completeLockLifetime:sessionLockLifetime;
  const lock=await db.prepare(`INSERT INTO cloud_original_parts_locks(book_id,source_id,token,expires_at) VALUES(?,?,?,?)
    ON CONFLICT(book_id,source_id) DO UPDATE SET token=excluded.token,expires_at=excluded.expires_at
    WHERE cloud_original_parts_locks.expires_at<=? RETURNING token`).bind(...identity,token,now+lease,now).first<{token:string}>();
  if(lock?.token!==token){
    await request.body?.cancel().catch(()=>{});
    const active=await db.prepare('SELECT expires_at FROM cloud_original_parts_locks WHERE book_id=? AND source_id=?').bind(...identity).first<{expires_at:number}>();
    const retryAfter=active?Math.max(1,Math.ceil((active.expires_at-Date.now())/1000)):undefined;
    return Response.json({error:'original_completing'},{status:409,...(retryAfter?{headers:{'Retry-After':String(retryAfter)}}:{})});
  }
  const removeSession=()=>db.prepare('DELETE FROM cloud_original_multipart WHERE book_id=? AND source_id=? AND verified_version IS NULL').bind(...identity).run();
  try{
    if(!await isLive(env,row.book_id))return fail(410,'book_deleted');
    let session=await boundSession();
    if(session?.verified_version){
      const current=await db.prepare('SELECT state FROM cloud_originals WHERE book_id=? AND source_id=?').bind(...identity).first<{state:string}>();
      if(current?.state!=='ready')return fail(503,'original_publish_failed');
      return action==='multipart/complete'&&request.method==='POST'
        ?Response.json({sourceId:row.source_id,sha256:row.sha256,state:'ready'})
        :fail(409,'original_already_ready');
    }
    if(['multipart','multipart/recover'].includes(action)&&request.method==='POST'){
      const recovery=action==='multipart/recover';
      if(session&&session.expires_at<=now){
        await cleanUnpublished(env,session);
        await removeSession();
        session=null;
      }
      if(session){
        if(recovery&&!session.recovering_legacy)return fail(409,'multipart_session_conflict');
        if(!recovery&&session.recovering_legacy)return Response.json({legacy:true});
        return Response.json({expiresAt:session.expires_at});
      }
      if(recovery){if(!await legacy?.complete())return fail(409,'original_parts_incomplete');}
      else if(await db.prepare('SELECT 1 FROM cloud_original_parts WHERE book_id=? AND source_id=? LIMIT 1').bind(...identity).first())return Response.json({legacy:true});
      const objectKey=`${row.object_key}.multipart/${crypto.randomUUID()}`;
      const upload=await bucket.createMultipartUpload(objectKey,{httpMetadata:{contentType:'application/octet-stream'}});
      try{
        if(!await isLive(env,row.book_id))return fail(410,'book_deleted');
        await db.prepare('INSERT INTO cloud_original_multipart(book_id,source_id,object_key,upload_id,expires_at,recovering_legacy) VALUES(?,?,?,?,?,?)').bind(...identity,objectKey,upload.uploadId,now+sessionLifetime,Number(recovery)).run();
        session={object_key:objectKey,upload_id:upload.uploadId,expires_at:now+sessionLifetime,verified_version:null,recovering_legacy:Number(recovery),integrity_version:null,integrity_offset:0,integrity_state:null};
        return Response.json({expiresAt:session.expires_at},{status:201});
      }catch(cause){
        if(matchesDbError(cause,'pending_reservation_fenced'))return fail(503,'original_publish_failed');
        throw cause;
      }finally{if(!session)await upload.abort().catch(()=>{});}
    }
    if(!session)return fail(404,'multipart_session_not_found');
    if(request.method==='DELETE'||session.expires_at<=now){
      await cleanUnpublished(env,session);
      await removeSession();
      return request.method==='DELETE'?new Response(null,{status:204}):fail(503,'multipart_session_expired');
    }
    const upload=bucket.resumeMultipartUpload(session.object_key,session.upload_id);
    if(part!==undefined){
      let bytes:number;
      try{bytes=originalPartBytes(row.bytes,part);}catch{return fail(400,'invalid_original_part');}
      const copy=request.method==='POST';
      if(copy!==Boolean(session.recovering_legacy))return fail(409,'multipart_session_conflict');
      let sha256=request.headers.get('X-Part-SHA256')??'';
      if(!copy&&(!/^[a-f0-9]{64}$/.test(sha256)||request.headers.get('Content-Type')!=='application/octet-stream'))return fail(400,'invalid_original_part');
      const prior=await db.prepare('SELECT part,bytes,sha256,etag FROM cloud_original_multipart_receipts WHERE book_id=? AND source_id=? AND part=?').bind(...identity,part).first<Receipt>();
      if(prior){
        await request.body?.cancel().catch(()=>{});
        return copy||prior.sha256===sha256?Response.json(prior):fail(409,'immutable_original_part');
      }
      let body:Uint8Array<ArrayBuffer>;
      if(copy){
        const original=await legacy?.read(part);
        if(!original||original.bytes.length!==bytes)return fail(503,'original_part_unavailable');
        body=original.bytes;sha256=original.sha256;
      }else{
        try{body=await readPart(request,bytes);}catch{return fail(422,'multipart_part_size_mismatch');}
        if(hex(await crypto.subtle.digest('SHA-256',body))!==sha256)return fail(422,'multipart_checksum_mismatch');
      }
      const uploaded=await upload.uploadPart(part,body);
      let published:unknown=null;
      try{
        published=await db.prepare(`INSERT INTO cloud_original_multipart_receipts(book_id,source_id,part,bytes,sha256,etag)
          SELECT ?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM cloud_book_deletions WHERE id=?)
          AND EXISTS(SELECT 1 FROM cloud_original_parts_locks WHERE book_id=? AND source_id=? AND token=? AND expires_at>?) RETURNING part`)
          .bind(...identity,part,bytes,sha256,uploaded.etag,row.book_id,...identity,token,Date.now()).first();
      }catch(cause){
        if(matchesDbError(cause,'pending_reservation_fenced')){await cleanUnpublished(env,session).catch(()=>{});return fail(503,'original_publish_failed');}
        throw cause;
      }
      return published?Response.json({part,bytes,sha256,etag:uploaded.etag}):fail(409,'original_part_changed');
    }
    if(action!=='multipart/complete'||request.method!=='POST')return fail(405,'method_not_allowed');
    let version=session.integrity_version;
    if(!version){
      const parts=await receipts();
      if(parts.length!==originalPartCount(row.bytes)||parts.some((record,index)=>record.part!==index+1||record.bytes!==originalPartBytes(row.bytes,index+1)))return fail(409,'original_parts_incomplete');
      const stored=await bucket.head(session.object_key)??await upload.complete(parts.map(({part,etag})=>({partNumber:part,etag})));
      if(stored.size!==row.bytes)return fail(422,'multipart_size_mismatch');
      version=stored.version;
    }
    const offset=session.integrity_offset;
    const length=Math.min(integrityRangeBytes,row.bytes-offset);
    if(length<=0)return fail(503,'invalid_integrity_checkpoint');
    const data=await bucket.get(session.object_key,{range:{offset,length}});
    if(!data)return fail(503,'original_unavailable');
    const range=data.range;
    if(data.version!==version||data.size!==row.bytes||!range||!('offset' in range)||range.offset!==offset||!('length' in range)||range.length!==length){await data.body.cancel();return fail(422,'multipart_size_mismatch');}
    const body=new Uint8Array(await data.arrayBuffer());
    if(body.length!==length)return fail(422,'multipart_size_mismatch');
    request.signal.throwIfAborted();
    const checksum=hashSha256Range(body,offset,row.bytes,session.integrity_state);
    const next=offset+length;
    if(next<row.bytes){
      const checkpoint=await db.prepare(`UPDATE cloud_original_multipart SET integrity_version=?,integrity_offset=?,integrity_state=?
        WHERE book_id=? AND source_id=? AND object_key=? AND integrity_offset=? AND integrity_version IS ? AND verified_version IS NULL
        AND NOT EXISTS(SELECT 1 FROM cloud_book_deletions WHERE id=?)
        AND EXISTS(SELECT 1 FROM cloud_original_parts_locks WHERE book_id=? AND source_id=? AND token=? AND expires_at>?) RETURNING integrity_offset`)
        .bind(version,next,checksum,...identity,session.object_key,offset,session.integrity_version,row.book_id,...identity,token,Date.now()).first();
      return checkpoint?Response.json({verifiedBytes:next,totalBytes:row.bytes},{status:202}):fail(503,'original_publish_failed');
    }
    if(checksum!==row.sha256)return fail(422,'multipart_checksum_mismatch');
    let proof:{meta:{changes:number}},publication:{results:unknown[]};
    try{
      [proof,publication]=await db.batch([
        db.prepare(`UPDATE cloud_original_multipart SET verified_version=?,integrity_state=NULL,integrity_offset=?
          WHERE book_id=? AND source_id=? AND object_key=? AND integrity_offset=? AND integrity_version IS ?
          AND NOT EXISTS(SELECT 1 FROM cloud_book_deletions WHERE id=?)
          AND EXISTS(SELECT 1 FROM cloud_books WHERE id=? AND state='ready')
          AND EXISTS(SELECT 1 FROM cloud_originals WHERE book_id=? AND source_id=? AND state='pending')
          AND EXISTS(SELECT 1 FROM cloud_original_parts_locks WHERE book_id=? AND source_id=? AND token=? AND expires_at>?)`)
          .bind(version,next,...identity,session.object_key,offset,session.integrity_version,row.book_id,row.book_id,...identity,...identity,token,Date.now()),
        db.prepare(`UPDATE cloud_originals SET state='ready',updated_at=? WHERE book_id=? AND source_id=? AND state='pending'
          AND EXISTS(SELECT 1 FROM cloud_books WHERE id=? AND state='ready')
          AND NOT EXISTS(SELECT 1 FROM cloud_book_deletions WHERE id=?)
          AND EXISTS(SELECT 1 FROM cloud_original_multipart WHERE book_id=? AND source_id=? AND object_key=? AND verified_version=?)
          RETURNING source_id`)
          .bind(Date.now(),...identity,row.book_id,row.book_id,...identity,session.object_key,version),
      ]);
    }catch(cause){
      if(matchesDbError(cause,'pending_reservation_fenced')){await cleanUnpublished(env,session).catch(()=>{});return fail(503,'original_publish_failed');}
      throw cause;
    }
    if(proof.meta.changes===1&&publication.results.length===1){
      if(session.recovering_legacy)await legacy?.clean();
      return Response.json({sourceId:row.source_id,sha256:row.sha256,state:'ready'},{status:201});
    }
    if(!await isLive(env,row.book_id)||await isPendingFenced(env,'original',row.book_id,row.source_id))await cleanUnpublished(env,session).catch(()=>{});
    return fail(503,'original_publish_failed');
  }finally{
    await db.prepare('DELETE FROM cloud_original_parts_locks WHERE book_id=? AND source_id=? AND token=?').bind(...identity,token).run();
  }
}
