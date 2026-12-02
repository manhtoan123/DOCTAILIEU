import {BOOK_METADATA_MAX_CHARS,BOOK_METADATA_MAX_ENCODED_CHARS,CLOUD_DELETE_METADATA_MAX_BYTES} from '../src/shared/constants/book-metadata';
import type {R2Bucket, R2Object} from '@cloudflare/workers-types';
import {streamR2Body} from './r2-stream';
import {handleCloudDeviceAuth, type CloudDeviceEnv} from './cloud-device-auth';
import {routeCloudOriginals,cleanupCloudOriginals} from './cloud-originals';
import {multipartInstalled} from './cloud-original-multipart';
import {recordBookBudgetReclaim} from './cloud-budget-reclaim';
import {isPendingFenced,matchesDbError,maybeSchedulePendingSweep,reactivatePendingReservation,sweepStalePendingReservations} from './cloud-pending-gc';

export interface CloudLibraryEnv extends CloudDeviceEnv { LIBRARY_BUCKET?: R2Bucket;SHARED_STATE_ENABLED?:string;ORIGINAL_MULTIPART_ENABLED?:string }
export const MAX_CLOUD_SNAPSHOT_BYTES = 64 * 1024 * 1024;
export const CLOUD_STORAGE_BUDGET_BYTES = 9_000_000_000;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const hashPattern = /^[a-f0-9]{64}$/;
interface CatalogRow {
  id: string; title: string; displayTitle?: string; album: string; author?:string; cover?:string; sha256: string; bytes: number;
  state: 'pending' | 'ready'; object_key: string; updated_at: number;
  format?:'txt'|'epub'|null;
}
const catalogFormatSql=`, CASE
  WHEN EXISTS (SELECT 1 FROM cloud_epub_original_refs ref WHERE ref.book_id=b.id)
    THEN 'epub'
  ELSE (
    SELECT CASE MAX(CASE
      WHEN json_extract(src.descriptor_json,'$.encoding')='epub' THEN 2
      WHEN json_extract(src.descriptor_json,'$.encoding') IN ('utf-8','utf-16le','utf-16be','gb18030') THEN 1
    END)
      WHEN 2 THEN 'epub'
      WHEN 1 THEN 'txt'
    END
    FROM cloud_originals src WHERE src.book_id=b.id AND src.state='ready'
  )
  END AS format`;
const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
const error = (status: number, code: string) => Response.json({error: code}, {status});
class BodyTooLarge extends Error {}

// Never trust Content-Length: count actual streamed bytes before any reservation/write.
async function boundedBody(request: Request,limit=MAX_CLOUD_SNAPSHOT_BYTES): Promise<Uint8Array<ArrayBuffer>> {
  const declared = request.headers.get('Content-Length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > limit)) throw new BodyTooLarge();
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel().catch(() => undefined);
        throw new BodyTooLarge();
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

function matchingObject(object: R2Object | null, row: Pick<CatalogRow,'object_key'|'sha256'|'bytes'>): boolean {
  return object !== null && object.key === row.object_key && object.size === row.bytes
    && object.customMetadata?.sha256 === row.sha256
    && object.checksums.sha256 !== undefined && hex(object.checksums.sha256) === row.sha256;
}

async function isDeleted(env: CloudLibraryEnv, id: string): Promise<boolean> {
  return (await env.DB.prepare('SELECT id FROM cloud_book_deletions WHERE id=?').bind(id).first()) !== null;
}

async function cleanupDeletedObject(env: CloudLibraryEnv, row: CatalogRow): Promise<void> {
  // Never trust an arbitrary stored path for deletion. This exact immutable key
  // belongs to this UUID/hash only. Budget is reclaimed only after R2 delete succeeds.
  if (!uuid.test(row.id) || !hashPattern.test(row.sha256)
    || row.object_key !== `books/v1/${row.id}/${row.sha256}.json`) return;
  // Tombstone is already committed. R2 failure must not undo logical deletion;
  // repeating DELETE retries cleanup and then records the idempotent reclaim receipt.
  let removed = false;
  try {
    await env.LIBRARY_BUCKET!.delete(row.object_key);
    removed = true;
  } catch {
    removed = false;
  }
  if (removed) {
    await recordBookBudgetReclaim(env, row.id, row.bytes).catch(() => undefined);
  }
}

async function replacementTableExists(env:CloudLibraryEnv):Promise<boolean>{
  return !!await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='cloud_snapshot_replacements'").first();
}

async function replaceApprovedSnapshot(env:CloudLibraryEnv,id:string,sha256:string,bytes:Uint8Array<ArrayBuffer>,objectKey:string):Promise<Response>{
  const conflict=()=>error(409,'immutable_snapshot_conflict');
  if(!await replacementTableExists(env))return conflict();
  const permit=await env.DB.prepare(`SELECT r.prior_sha256 FROM cloud_snapshot_replacements r JOIN cloud_books b
    ON b.id=r.book_id AND b.sha256=r.prior_sha256
    WHERE r.book_id=? AND r.next_sha256=? AND r.next_bytes=? AND r.published_at IS NULL AND r.expires_at>?
    AND NOT EXISTS(SELECT 1 FROM cloud_book_deletions WHERE id=b.id)
    AND NOT EXISTS(SELECT 1 FROM shared_state WHERE scope=b.id AND kind IN ('chapter','chapter-append','chapter-append-packet','chapter-state') AND deleted=0)`)
    .bind(id,sha256,bytes.byteLength,Date.now()).first<{prior_sha256:string}>();
  if(!permit)return conflict();
  const written=await env.LIBRARY_BUCKET!.put(objectKey,bytes,{
    onlyIf:{etagDoesNotMatch:'*'},sha256,
    httpMetadata:{contentType:'application/json'},customMetadata:{sha256},
  });
  const stored=written??await env.LIBRARY_BUCKET!.head(objectKey);
  if(await isDeleted(env,id)){
    await env.LIBRARY_BUCKET!.delete(objectKey).catch(()=>{});
    return error(410,'book_deleted');
  }
  if(!matchingObject(stored,{object_key:objectKey,sha256,bytes:bytes.byteLength}))return error(503,'snapshot_unavailable');
  const changed=await env.DB.prepare(`UPDATE cloud_books SET sha256=?,bytes=?,object_key=?,updated_at=?,state='ready'
    WHERE id=? AND sha256=?
    AND NOT EXISTS(SELECT 1 FROM cloud_book_deletions WHERE id=cloud_books.id)
    AND NOT EXISTS(SELECT 1 FROM shared_state WHERE scope=cloud_books.id AND kind IN ('chapter','chapter-append','chapter-append-packet','chapter-state') AND deleted=0)
    AND EXISTS(SELECT 1 FROM cloud_snapshot_replacements r WHERE r.book_id=cloud_books.id
      AND r.prior_sha256=cloud_books.sha256 AND r.next_sha256=? AND r.next_bytes=? AND r.published_at IS NULL AND r.expires_at>?)
    RETURNING id`).bind(sha256,bytes.byteLength,objectKey,Date.now(),id,permit.prior_sha256,sha256,bytes.byteLength,Date.now()).first();
  if(await isDeleted(env,id)){
    await env.LIBRARY_BUCKET!.delete(objectKey).catch(()=>{});
    return error(410,'book_deleted');
  }
  if(!changed){
    const same=await env.DB.prepare("SELECT id FROM cloud_books WHERE id=? AND sha256=? AND state='ready'").bind(id,sha256).first();
    if(!same)return conflict();
  }
  return Response.json({id,sha256});
}

async function route(request: Request, env: CloudLibraryEnv, waitUntil:(promise:Promise<unknown>)=>void): Promise<Response> {
  if (!env.LIBRARY_BUCKET) return error(503, 'cloud_not_configured');
  const url = new URL(request.url);
  if(/^\/api\/cloud\/books\/[^/]+\/originals(?:\/|$)/.test(url.pathname))return routeCloudOriginals(request,env,waitUntil);
  const deletions = url.pathname === '/api/cloud/deletions';
  const match = /^\/api\/cloud\/books(?:\/([^/]+))?$/.exec(url.pathname);
  if (!match && !deletions) return error(404, 'not_found');
  const id = match?.[1];
  if (id !== undefined && !uuid.test(id)) return error(400, 'invalid_book_id');
  if (request.method !== 'GET' && !(['PUT', 'DELETE'].includes(request.method) && id)) {
    return new Response(null, {status: 405, headers: {Allow: id ? 'GET, PUT, DELETE' : 'GET'}});
  }
  if (request.method === 'GET' && !id) {
    const cursor = url.searchParams.get('cursor') ?? '';
    const explicitLimit = url.searchParams.get('limit');
    const bulkMode = explicitLimit === null && request.headers.get('X-Catalog-Bulk') === '1';
    const rawLimit = explicitLimit ?? '100';
    if ((cursor && !uuid.test(cursor)) || !/^\d{1,3}$/.test(rawLimit) || Number(rawLimit) < 1 || Number(rawLimit) > 100) return error(400, 'invalid_pagination');
    const limit = bulkMode ? (deletions ? 1000 : 500) : Number(rawLimit);
    if (deletions) {
      const result = await env.DB.prepare('SELECT id FROM cloud_book_deletions WHERE id > ? ORDER BY id LIMIT ?')
        .bind(cursor, limit + 1).all<{id: string}>();
      const ids = result.results.slice(0, limit).map(row => row.id);
      return Response.json({ids, cursor: result.results.length > limit ? ids[ids.length - 1] : null});
    }
    const formatMode=request.headers.get('X-Catalog-Format');
    let catalogRevision: number | undefined;
    if (!cursor) {
      try {
        const meta = await env.DB.prepare('SELECT revision FROM catalog_meta WHERE id=1').first<{revision: number}>();
        if (meta && Number.isSafeInteger(meta.revision)) catalogRevision = meta.revision;
      } catch { /* missing table falls back to legacy behavior */ }
      const revParam = url.searchParams.get('rev');
      if (catalogRevision !== undefined && revParam !== null && /^\d{1,15}$/.test(revParam) && Number(revParam) === catalogRevision && url.searchParams.get('features') !== '1' && formatMode!=='refresh') {
        return Response.json({unchanged: true, revision: catalogRevision});
      }
    }
    const formatSql=formatMode==='1'||formatMode==='refresh'?catalogFormatSql:'';
    const page=env.SHARED_STATE_ENABLED==='1'?"SELECT b.id,COALESCE(json_extract(s.record,'$.value.title'),b.title) title,json_extract(s.record,'$.value.displayTitle') displayTitle,json_extract(s.record,'$.value.cover') cover,COALESCE(json_extract(s.record,'$.value.author'),'') author,CASE WHEN s.id IS NULL THEN b.album ELSE COALESCE(json_extract(s.record,'$.value.album'),'') END album,b.sha256,b.bytes,b.updated_at FROM cloud_books b LEFT JOIN shared_state s ON s.scope=b.id AND s.kind='book' AND s.deleted=0 WHERE b.state='ready' AND b.id>? AND NOT EXISTS(SELECT 1 FROM cloud_book_deletions WHERE id=b.id) ORDER BY b.id LIMIT ?":"SELECT id, title, album, sha256, bytes, updated_at FROM cloud_books WHERE state='ready' AND id > ? AND NOT EXISTS (SELECT 1 FROM cloud_book_deletions WHERE id=cloud_books.id) ORDER BY id LIMIT ?";
    let includeFormat=!!formatSql;
    let result:{results:CatalogRow[]};
    try{
      result=await env.DB.prepare(formatSql?`WITH page AS (${page}) SELECT b.*${formatSql} FROM page b ORDER BY b.id`:page)
        .bind(cursor, limit + 1).all<CatalogRow>();
    }catch(cause){
      if(!formatSql||!/no such table/i.test(String(cause)))throw cause;
      includeFormat=false;
      result=await env.DB.prepare(page).bind(cursor, limit + 1).all<CatalogRow>();
    }
    const rows = result.results.slice(0, limit);
    let features: {originalsV1:boolean;originalsMultipart?:true}|undefined;
    if(url.searchParams.get('features')==='1'){
      let originalsV1=false;
      try{originalsV1=!!await env.DB.prepare('SELECT used_bytes FROM cloud_storage_budget WHERE id=1').first()&&!!await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='cloud_originals'").first();}catch{/* Old schema still serves v1 catalog. */}
      features={originalsV1};
      if(originalsV1&&env.ORIGINAL_MULTIPART_ENABLED==='1'&&await multipartInstalled(env))features.originalsMultipart=true;
    }
    return Response.json({books: rows.map(row => ({id: row.id, title: row.title, ...(row.displayTitle?{displayTitle:row.displayTitle}:{}), ...(row.album?{album:row.album}:{}),...(row.author?{author:row.author}:{}),...(row.cover?{cover:JSON.parse(row.cover)}:{}),...(includeFormat?{format:row.format??null}:{}), sha256: row.sha256, bytes: row.bytes, updatedAt: row.updated_at})), cursor: result.results.length > limit ? rows[rows.length - 1].id : null,...(features?{features}:{}),...(!cursor&&catalogRevision!==undefined?{revision:catalogRevision}:{})});
  }
  if (!id) return error(404, 'not_found');
  if (request.method === 'DELETE') {
    // Optional reviewed owner/content precondition; legacy callers retain ID-only deletion.
    // Guarded callers declare their JSON body with Content-Type. Do not use
    // Request.body truthiness here: Pages may expose a stream and Content-Length: 0
    // for a bodyless DELETE. A positive or malformed length still gets validated.
    const declaredLength=request.headers.get('Content-Length');
    if(request.headers.has('Content-Type')||declaredLength!==null&&(!/^\d+$/.test(declaredLength)||Number(declaredLength)>0)){
      let expected:{title:string;album?:string;sha256:string;bytes:number;updatedAt:number;metadataRevision?:number|null}|null;
      try{const value=JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:false}).decode(await boundedBody(request,CLOUD_DELETE_METADATA_MAX_BYTES)));if(!value||!Object.hasOwn(value,'expected'))throw Error();expected=value.expected;
        if(expected!==null&&(!expected||typeof expected.title!=='string'||!expected.title||expected.title.length>BOOK_METADATA_MAX_CHARS||expected.album!==undefined&&(typeof expected.album!=='string'||expected.album.length>4096)||!hashPattern.test(expected.sha256)||!Number.isSafeInteger(expected.bytes)||expected.bytes<1||!Number.isSafeInteger(expected.updatedAt)||expected.updatedAt<0||expected.metadataRevision!==undefined&&expected.metadataRevision!==null&&(!Number.isSafeInteger(expected.metadataRevision)||expected.metadataRevision<0)))throw Error();
      }catch{return error(400,'invalid_delete_precondition');}
      const query=expected===null?"SELECT b.id FROM cloud_books b WHERE b.id=? AND b.state='ready'":env.SHARED_STATE_ENABLED==='1'?"SELECT b.id FROM cloud_books b LEFT JOIN shared_state s ON s.scope=b.id AND s.kind='book' AND s.deleted=0 WHERE b.id=? AND b.state='ready' AND COALESCE(json_extract(s.record,'$.value.title'),b.title)=? AND (CASE WHEN s.id IS NULL THEN COALESCE(b.album,'') ELSE COALESCE(json_extract(s.record,'$.value.album'),'') END)=? AND b.sha256=? AND b.bytes=? AND b.updated_at=?":"SELECT b.id FROM cloud_books b WHERE b.id=? AND b.state='ready' AND b.title=? AND COALESCE(b.album,'')=? AND b.sha256=? AND b.bytes=? AND b.updated_at=?";
      const metadataRevision=expected?.metadataRevision;
      const revisionClause=metadataRevision===undefined?'':env.SHARED_STATE_ENABLED==='1'?' AND s.revision IS ?':' AND ? IS NULL';
      const condition=expected===null?`NOT EXISTS(${query})`:`EXISTS(${query}${revisionClause})`;
      const bindings=expected===null?[id]:[id,expected.title,expected.album??'',expected.sha256,expected.bytes,expected.updatedAt,...(metadataRevision===undefined?[]:[metadataRevision])];
      await env.DB.prepare(`INSERT INTO cloud_book_deletions(id,deleted_at) SELECT ?,? WHERE ${condition} ON CONFLICT(id) DO NOTHING`).bind(id,Date.now(),...bindings).run();
      if(!await isDeleted(env,id))return error(409,'delete_selection_changed');
    }else{
    // This single primary-key write is the linearization point. It precedes all
    // cleanup and blocks both reservation and publication in concurrent PUTs.
    await env.DB.prepare('INSERT INTO cloud_book_deletions (id, deleted_at) VALUES (?, ?) ON CONFLICT(id) DO NOTHING')
      .bind(id, Date.now()).run();
    }
    const row = await env.DB.prepare('SELECT * FROM cloud_books WHERE id=?').bind(id).first<CatalogRow>();
    if (row) await cleanupDeletedObject(env, row);
    if(await replacementTableExists(env)){
      const archived=await env.DB.prepare('SELECT prior_sha256,next_sha256 FROM cloud_snapshot_replacements WHERE book_id=? LIMIT 100').bind(id).all<{prior_sha256:string;next_sha256:string}>();
      const keys=[...new Set(archived.results.flatMap(({prior_sha256,next_sha256})=>[prior_sha256,next_sha256]))]
        .filter(hash=>hashPattern.test(hash)).map(hash=>`books/v1/${id}/${hash}.json`);
      if(keys.length)await env.LIBRARY_BUCKET.delete(keys).catch(()=>{});
    }
    await cleanupCloudOriginals(env,id);
    return Response.json({id, deleted: true});
  }
  if (request.method === 'GET') {
    const row = await env.DB.prepare("SELECT * FROM cloud_books WHERE id=? AND state='ready' AND NOT EXISTS (SELECT 1 FROM cloud_book_deletions WHERE id=cloud_books.id)").bind(id).first<CatalogRow>();
    if (!row) return error(404, 'not_found');
    const object = await env.LIBRARY_BUCKET.get(row.object_key);
    if (await isDeleted(env, id)) {
      if (object) await object.body.cancel().catch(() => undefined);
      return error(404, 'not_found');
    }
    if (!matchingObject(object, row)) {
      if (object) await object.body.cancel().catch(() => undefined);
      return error(503, 'snapshot_unavailable');
    }
    const body=streamR2Body(object!,row.bytes,waitUntil);
    return new Response(body, {headers: {'Content-Type': 'application/json; charset=utf-8', 'Content-Length': String(row.bytes), 'X-Content-SHA256': row.sha256}});
  }
  if (await isDeleted(env, id)) return error(410, 'book_deleted');
  // No original-writer enablement without migration; old v1 SQL is also guarded
  // by migration triggers during a mixed-version rollout.
  const ledger=await env.DB.prepare('SELECT used_bytes FROM cloud_storage_budget WHERE id=1').first<{used_bytes:number}>();
  if(!ledger)return error(503,'storage_migration_required');
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('Content-Type') ?? '')) return error(415, 'json_required');
  const expectedHash = request.headers.get('X-Content-SHA256') ?? '';
  const encodedTitle = request.headers.get('X-Book-Title') ?? '';
  let title: string;
  try { title = encodedTitle.length <= BOOK_METADATA_MAX_ENCODED_CHARS ? decodeURIComponent(encodedTitle) : ''; } catch { return error(400, 'invalid_title'); }
  if (!title.trim() || title.length > BOOK_METADATA_MAX_CHARS || /[\u0000-\u001f\u007f]/.test(title)) return error(400, 'invalid_title');
  // Optional v1 extension; bound encoded input before decoding or any write.
  const encodedAlbum = request.headers.get('X-Book-Album') ?? '';
  let album: string;
  try {
    if (encodedAlbum.length > 1080) return error(400, 'invalid_album');
    album = decodeURIComponent(encodedAlbum);
    if (/[\u0000-\u001f\u007f]/.test(album)) return error(400, 'invalid_album');
    album = album.trim();
    if (album.length > 120) return error(400, 'invalid_album');
  } catch { return error(400, 'invalid_album'); }
  if (!hashPattern.test(expectedHash)) return error(400, 'invalid_sha256');
  let bytes: Uint8Array<ArrayBuffer>;
  try { bytes = await boundedBody(request); } catch (cause) {
    if (cause instanceof BodyTooLarge) return error(413, 'snapshot_too_large');
    return error(400, 'snapshot_read_failed');
  }
  if (!bytes.byteLength) return error(400, 'empty_snapshot');
  const sha256 = hex(await crypto.subtle.digest('SHA-256', bytes));
  if (sha256 !== expectedHash) return error(400, 'snapshot_hash_mismatch');
  // Opaque version-1 snapshot: client validates its JSON schema before import. Do not
  // parse text here (large Unicode/JSON copies multiply the bounded Worker memory).
  const objectKey = `books/v1/${id}/${sha256}.json`;
  maybeSchedulePendingSweep(env, waitUntil);
  // One SQLite statement serializes both the budget check and reservation. Pending
  // entries count until reclaimed by bounded GC; retries reactivate cleanly.
  const tryInsertBook = () => env.DB.prepare(`INSERT INTO cloud_books (id, title, album, sha256, bytes, state, object_key, updated_at)
    SELECT ?, ?, ?, ?, ?, 'pending', ?, ?
    WHERE (SELECT used_bytes FROM cloud_storage_budget WHERE id=1) + ? <= ?
      AND NOT EXISTS (SELECT 1 FROM cloud_book_deletions WHERE id=?)
    ON CONFLICT(id) DO NOTHING`)
    .bind(id, title, album, sha256, bytes.byteLength, objectKey, Date.now(), bytes.byteLength, CLOUD_STORAGE_BUDGET_BYTES, id).run();
  const reserveBook = async (): Promise<Response | null> => {
    try {
      await tryInsertBook();
      return null;
    } catch (e) {
      if (matchesDbError(e, 'immutable_storage_bytes')) return replaceApprovedSnapshot(env, id, sha256, bytes, objectKey);
      if (matchesDbError(e, 'cloud_storage_budget_exceeded')) {
        const swept = await sweepStalePendingReservations(env, {targetBytes: bytes.byteLength, maxItems: 8});
        if (swept.reclaimedBytes <= 0) return error(507, 'cloud_storage_budget_exceeded');
        try {
          await tryInsertBook();
          return null;
        } catch (retryError) {
          if (matchesDbError(retryError, 'cloud_storage_budget_exceeded')) return error(507, 'cloud_storage_budget_exceeded');
          if (matchesDbError(retryError, 'immutable_storage_bytes')) return replaceApprovedSnapshot(env, id, sha256, bytes, objectKey);
          throw retryError;
        }
      }
      throw e;
    }
  };
  const reserveConflict = await reserveBook();
  if (reserveConflict) return reserveConflict;
  let row = await env.DB.prepare('SELECT * FROM cloud_books WHERE id=?').bind(id).first<CatalogRow>();
  if (await isDeleted(env, id)) return error(410, 'book_deleted');
  if (!row) {
    const swept = await sweepStalePendingReservations(env, {targetBytes: bytes.byteLength, maxItems: 8});
    if (swept.reclaimedBytes > 0) {
      const retryConflict = await reserveBook();
      if (retryConflict) return retryConflict;
      if (await isDeleted(env, id)) return error(410, 'book_deleted');
      row = await env.DB.prepare('SELECT * FROM cloud_books WHERE id=?').bind(id).first<CatalogRow>();
    }
    if (!row) return error(507, 'cloud_storage_budget_exceeded');
  }
  if (row.sha256 !== sha256 || row.bytes !== bytes.byteLength || row.object_key !== objectKey) return replaceApprovedSnapshot(env,id,sha256,bytes,objectKey);
  if (row.state === 'ready') return Response.json({id, sha256});
  const reactivated = await reactivatePendingReservation(env, 'book', id, '', row.bytes);
  if (!reactivated.ok) {
    return error(
      reactivated.reason === 'budget_exceeded' ? 507 : 503,
      reactivated.reason === 'budget_exceeded' ? 'cloud_storage_budget_exceeded' : 'snapshot_unavailable',
    );
  }
  // Conditional create prevents retry/concurrent writes from replacing an object.
  const written = await env.LIBRARY_BUCKET.put(objectKey, bytes, {
    onlyIf: {etagDoesNotMatch: '*'}, sha256,
    httpMetadata: {contentType: 'application/json'}, customMetadata: {sha256},
  });
  const stored = written ?? await env.LIBRARY_BUCKET.head(objectKey);
  if (await isDeleted(env, id)) {
    await cleanupDeletedObject(env, row);
    return error(410, 'book_deleted');
  }
  if (!matchingObject(stored, row)) return error(503, 'snapshot_unavailable');
  let published: {id: string} | null = null;
  try {
    published = await env.DB.prepare("UPDATE cloud_books SET state='ready' WHERE id=? AND sha256=? AND bytes=? AND object_key=? AND NOT EXISTS (SELECT 1 FROM cloud_book_deletions WHERE id=cloud_books.id) RETURNING id")
      .bind(id, sha256, bytes.byteLength, objectKey).first<{id: string}>();
  } catch (cause) {
    if (matchesDbError(cause, 'pending_reservation_fenced')) {
      await env.LIBRARY_BUCKET.delete(row.object_key).catch(() => undefined);
      return error(503, 'snapshot_publish_failed');
    }
    throw cause;
  }
  if (!published) {
    if (await isDeleted(env, id)) {
      await cleanupDeletedObject(env, row);
      return error(410, 'book_deleted');
    }
    if (await isPendingFenced(env, 'book', id)) {
      await env.LIBRARY_BUCKET.delete(row.object_key).catch(() => undefined);
    }
    return error(503, 'snapshot_publish_failed');
  }
  return Response.json({id, sha256}, {status: 201});
}

export function handleCloudLibrary(request: Request, env: CloudLibraryEnv, waitUntil:(promise:Promise<unknown>)=>void=promise=>{void promise.catch(()=>{});}): Promise<Response> {
  // Required even when the outer Pages middleware intentionally permits public UI.
  return handleCloudDeviceAuth(request, env, async () => {
    try { return await route(request, env, waitUntil); } catch (failure) {
      // D1 wraps binding failures in Error.cause. Expose only an allowlisted
      // category, never exception text, SQL, credentials or stored content.
      let cause:unknown=failure;
      for(let depth=0;depth<4&&cause instanceof Error;depth++,cause=cause.cause){
        if(/exceeded D1's free tier daily row read limit/i.test(cause.message)){
          const now=new Date(),reset=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()+1);
          return Response.json({error:'cloud_read_limit'},{status:503,headers:{'Retry-After':String(Math.max(1,Math.ceil((reset-now.getTime())/1000)))}});
        }
      }
      return error(503, 'cloud_unavailable');
    }
  });
}
