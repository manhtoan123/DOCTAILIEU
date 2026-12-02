import {createHash} from 'node:crypto';
import {readdirSync, readFileSync} from 'node:fs';
import {DatabaseSync, type SQLInputValue} from 'node:sqlite';
import {build} from 'esbuild';
import {Miniflare, convertV4MiniflareOptions} from 'miniflare';
import type {D1Database, R2Bucket} from '@cloudflare/workers-types';
import {afterAll, afterEach, beforeAll, describe, expect, it, vi} from 'vitest';
import {handleCloudLibrary, CLOUD_STORAGE_BUDGET_BYTES, type CloudLibraryEnv} from '../server/cloud-library';
import {PENDING_BOOK_STALE_MS, PENDING_ORIGINAL_STALE_MS, sweepStalePendingReservations} from '../server/cloud-pending-gc';
import {originalPartKey} from '../src/features/import-export/services/original-parts';
import {originalObjectKey, type OriginalDescriptor} from '../src/features/sync-cloud/services/cloud-original-schema';

const digest = (body: Uint8Array | string) => createHash('sha256').update(body).digest('hex');
const databases: DatabaseSync[] = [];
const migrationFiles = readdirSync(new URL('../migrations/', import.meta.url))
  .filter(file => file.endsWith('.sql'))
  .sort();

function execMigrationSplitter(sqlText: string): string[] {
  return sqlText
    .replace(/^--.*$/gm, '')
    .trim()
    .split(/;\s*(?=(?:CREATE|INSERT|ALTER|DROP|UPDATE)\s)/i)
    .map(s => s.trim())
    .filter(Boolean);
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const db of databases.splice(0)) db.close();
});

function setupSqliteHarness() {
  const sql = new DatabaseSync(':memory:');
  databases.push(sql);
  for (const file of migrationFiles) {
    sql.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'));
  }

  let failDelete = false;
  let putHook: (() => Promise<void> | void) | undefined;
  const abortedUploads: Array<{key: string; uploadId: string}> = [];
  let abortError: Error | null = null;
  const objects = new Map<string, Uint8Array<ArrayBuffer>>();
  const checksum = new Map<string, string>();

  const db = {
    prepare(query: string) {
      let args: SQLInputValue[] = [];
      return {
        bind(...input: SQLInputValue[]) { args = input; return this; },
        async first() { return sql.prepare(query).get(...args) ?? null; },
        async all() { return {success: true, results: sql.prepare(query).all(...args)}; },
        async run() {
          const result = sql.prepare(query).run(...args);
          return {success: true, meta: {changes: Number(result.changes)}};
        },
      };
    },
    async batch(statements: {run: () => Promise<unknown>}[]) {
      const out = [];
      for (const stmt of statements) out.push(await stmt.run());
      return out;
    },
  };

  const metadata = (key: string) => objects.has(key) ? {
    key,
    size: objects.get(key)!.length,
    customMetadata: {sha256: checksum.get(key)!},
    checksums: {sha256: Uint8Array.from(Buffer.from(checksum.get(key)!, 'hex')).buffer},
  } : null;

  const bucket = {
    head: vi.fn(async (key: string) => metadata(key)),
    put: vi.fn(async (key: string, body: ReadableStream<Uint8Array> | Uint8Array, options: {sha256: string}) => {
      const raw = body instanceof Uint8Array
        ? new Uint8Array(body)
        : new Uint8Array(await new Response(body).arrayBuffer());
      if (digest(raw) !== options.sha256) throw new Error('checksum mismatch');
      await putHook?.();
      if (objects.has(key)) return null;
      objects.set(key, raw);
      checksum.set(key, options.sha256);
      return metadata(key);
    }),
    get: vi.fn(async (key: string) => {
      const obj = metadata(key);
      return obj ? {...obj, body: new Response(objects.get(key)!).body} : null;
    }),
    delete: vi.fn(async (key: string | string[]) => {
      if (failDelete) throw new Error('simulated R2 delete failure');
      for (const item of typeof key === 'string' ? [key] : key) {
        objects.delete(item);
        checksum.delete(item);
      }
    }),
    resumeMultipartUpload: vi.fn((key: string, uploadId: string) => ({
      async abort() {
        if (abortError) throw abortError;
        abortedUploads.push({key, uploadId});
      },
    })),
  };

  const env: CloudLibraryEnv = {
    DB: db as unknown as D1Database,
    LIBRARY_BUCKET: bucket as unknown as R2Bucket,
    AUTH_PASSWORD_HASH: '',
    PUBLIC_LIBRARY: '1',
    ORIGINAL_MULTIPART_ENABLED: '1',
  };

  const req = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set('Origin', 'https://synthetic.test');
    return new Request('https://synthetic.test' + path, {...init, headers});
  };
  const run = (request: Request) => handleCloudLibrary(request, env);
  const putBook = async (bookId: string, payload = '{"book":1}') => {
    const body = new TextEncoder().encode(payload);
    const sha = digest(body);
    const res = await run(req(`/api/cloud/books/${bookId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Content-SHA256': sha,
        'X-Book-Title': encodeURIComponent(`Book ${bookId.slice(0, 8)}`),
      },
      body,
    }));
    return {res, bytes: body.byteLength, sha};
  };
  const budget = () => sql.prepare('SELECT used_bytes, reclaimed_bytes FROM cloud_storage_budget WHERE id=1').get() as {used_bytes: number; reclaimed_bytes: number};
  const partsMeta = () => sql.prepare('SELECT used_bytes, row_count FROM cloud_original_parts_meta WHERE id=1').get() as {used_bytes: number; row_count: number};

  return {
    sql, env, objects, bucket, abortedUploads, req, run, putBook, budget, partsMeta,
    setFailDelete(v: boolean) { failDelete = v; },
    setPutHook(fn: (() => Promise<void> | void) | undefined) { putHook = fn; },
    setAbortError(err: Error | null) { abortError = err; },
  };
}

describe('cloud pending GC, fencing, reactivation & replacement tracking (node:sqlite)', () => {
  const bookA = '11111111-1111-4000-8000-000000000001';
  const bookB = '11111111-1111-4000-8000-000000000002';
  const bookC = '11111111-1111-4000-8000-000000000003';
  const srcA = '22222222-2222-4000-8000-000000000001';
  const srcB = '22222222-2222-4000-8000-000000000002';

  it('reclaims stale pending books and single originals, cleans R2, and stays idempotent', async () => {
    const s = setupSqliteHarness();
    const {res: readyRes, bytes: readyBytes} = await s.putBook(bookA, '{"ready":true}');
    expect(readyRes.status).toBe(201);

    const raw = new Uint8Array(4096).fill(65);
    const desc: OriginalDescriptor = {
      version: 1, sourceId: srcA, name: 'stale.txt', relativePath: 'stale.txt',
      encoding: 'utf-8', sha256: digest(raw), bytes: raw.byteLength,
    };
    expect((await s.run(s.req(`/api/cloud/books/${bookA}/originals/${srcA}`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(desc),
    }))).status).toBe(201);
    const origKey = originalObjectKey(bookA, desc);
    s.objects.set(origKey, raw); // Simulate partial/stranded object left in R2

    // Stale pending bookB
    const bookBBody = new TextEncoder().encode('{"pending":"book"}');
    const bookBSha = digest(bookBBody);
    const bookBKey = `books/v1/${bookB}/${bookBSha}.json`;
    s.sql.prepare("INSERT INTO cloud_books(id,title,sha256,bytes,state,object_key,updated_at) VALUES(?,'Pending',?,?,'pending',?,?)")
      .run(bookB, bookBSha, bookBBody.byteLength, bookBKey, 1000);
    s.objects.set(bookBKey, bookBBody);

    // Age stale original
    const now = Date.now();
    s.sql.prepare('UPDATE cloud_originals SET updated_at=? WHERE book_id=? AND source_id=?')
      .run(now - PENDING_ORIGINAL_STALE_MS - 10_000, bookA, srcA);

    const beforeTotal = readyBytes + raw.byteLength + bookBBody.byteLength;
    expect(s.budget()).toEqual({used_bytes: beforeTotal, reclaimed_bytes: 0});

    const first = await sweepStalePendingReservations(s.env, {now});
    expect(first.reclaimedCount).toBe(2);
    expect(first.reclaimedBytes).toBe(raw.byteLength + bookBBody.byteLength);
    expect(s.objects.has(origKey)).toBe(false);
    expect(s.objects.has(bookBKey)).toBe(false);
    expect(s.objects.size).toBe(1); // bookA ready snapshot untouched
    expect(s.budget()).toEqual({
      used_bytes: readyBytes,
      reclaimed_bytes: raw.byteLength + bookBBody.byteLength,
    });

    // Repeat sweep must reclaim 0
    const second = await sweepStalePendingReservations(s.env, {now: now + 1000});
    expect(second.reclaimedCount).toBe(0);
    expect(second.reclaimedBytes).toBe(0);
    expect(s.budget()).toEqual({
      used_bytes: readyBytes,
      reclaimed_bytes: raw.byteLength + bookBBody.byteLength,
    });
  });

  it('never touches active uploads even when cloud_originals.updated_at is > 24h old', async () => {
    const s = setupSqliteHarness();
    const {bytes: bookABytes} = await s.putBook(bookA, '{"active":1}');
    const now = 1_800_000_000_000;
    const veryOld = now - 5 * 24 * 60 * 60 * 1000;

    // 1) Active multipart session (expires_at > now)
    const srcMp = '22222222-2222-4000-8000-000000000011';
    const descMp: OriginalDescriptor = {
      version: 1, sourceId: srcMp, name: 'mp.epub', relativePath: 'mp.epub',
      encoding: 'epub', sha256: 'a'.repeat(64), bytes: 40 * 1024 * 1024,
    };
    s.sql.prepare("INSERT INTO cloud_originals VALUES(?,?,?,?,?,?,'pending',?)")
      .run(bookA, srcMp, JSON.stringify(descMp), descMp.sha256, descMp.bytes, originalObjectKey(bookA, descMp), veryOld);
    s.sql.prepare('INSERT INTO cloud_original_multipart(book_id,source_id,object_key,upload_id,expires_at) VALUES(?,?,?,?,?)')
      .run(bookA, srcMp, `${originalObjectKey(bookA, descMp)}.multipart/sess-1`, 'up-1', now + 60_000);

    // 2) Legacy parts with recent part updated_at
    const srcPart = '22222222-2222-4000-8000-000000000012';
    const partSize = 68 * 1024 * 1024;
    const descPart: OriginalDescriptor = {
      version: 1, sourceId: srcPart, name: 'parts.epub', relativePath: 'parts.epub',
      encoding: 'epub', sha256: 'b'.repeat(64), bytes: partSize,
    };
    const partBaseKey = originalObjectKey(bookA, descPart);
    s.sql.prepare("INSERT INTO cloud_originals VALUES(?,?,?,?,?,?,'pending',?)")
      .run(bookA, srcPart, JSON.stringify(descPart), descPart.sha256, descPart.bytes, partBaseKey, veryOld);
    s.sql.prepare("INSERT INTO cloud_original_parts VALUES(?,?,1,?,16777216,?,'ready',?)")
      .run(bookA, srcPart, 'c'.repeat(64), originalPartKey(partBaseKey, 1, 'c'.repeat(64)), now - 60_000);

    // 3) Unexpired lock
    const srcLock = '22222222-2222-4000-8000-000000000013';
    const descLock: OriginalDescriptor = {
      version: 1, sourceId: srcLock, name: 'locked.txt', relativePath: 'locked.txt',
      encoding: 'utf-8', sha256: 'd'.repeat(64), bytes: 2048,
    };
    s.sql.prepare("INSERT INTO cloud_originals VALUES(?,?,?,?,?,?,'pending',?)")
      .run(bookA, srcLock, JSON.stringify(descLock), descLock.sha256, descLock.bytes, originalObjectKey(bookA, descLock), veryOld);
    s.sql.prepare('INSERT INTO cloud_original_parts_locks VALUES(?,?,?,?)')
      .run(bookA, srcLock, 'active-tok', now + 30_000);

    const swept = await sweepStalePendingReservations(s.env, {now});
    expect(swept.reclaimedCount).toBe(0);
    expect(swept.reclaimedBytes).toBe(0);
    expect(s.budget().used_bytes).toBe(bookABytes + descMp.bytes + descPart.bytes + descLock.bytes);
  });

  it('reclaims expired multipart sessions and tolerates R2 NoSuchUpload already aborted by lifecycle', async () => {
    const s = setupSqliteHarness();
    const {bytes: bookABytes} = await s.putBook(bookA, '{"mp":1}');
    const now = 1_800_000_000_000;
    const desc: OriginalDescriptor = {
      version: 1, sourceId: srcA, name: 'expired.epub', relativePath: 'expired.epub',
      encoding: 'epub', sha256: 'e'.repeat(64), bytes: 50_000_000,
    };
    const baseKey = originalObjectKey(bookA, desc);
    s.sql.prepare("INSERT INTO cloud_originals VALUES(?,?,?,?,?,?,'pending',?)")
      .run(bookA, srcA, JSON.stringify(desc), desc.sha256, desc.bytes, baseKey, now - 7 * 86_400_000);
    s.sql.prepare('INSERT INTO cloud_original_multipart(book_id,source_id,object_key,upload_id,expires_at) VALUES(?,?,?,?,?)')
      .run(bookA, srcA, `${baseKey}.multipart/exp-1`, 'up-exp-1', now - 1000);
    s.sql.prepare('INSERT INTO cloud_original_multipart_receipts VALUES(?,?,1,16777216,?,?)')
      .run(bookA, srcA, 'f'.repeat(64), 'etag-1');
    s.setAbortError(new Error('NoSuchUpload: The specified upload does not exist'));

    const swept = await sweepStalePendingReservations(s.env, {now});
    expect(swept.reclaimedCount).toBe(1);
    expect(swept.reclaimedBytes).toBe(desc.bytes);
    expect(s.sql.prepare('SELECT COUNT(*) AS n FROM cloud_original_multipart').get()?.n).toBe(0);
    expect(s.sql.prepare('SELECT COUNT(*) AS n FROM cloud_original_multipart_receipts').get()?.n).toBe(0);
    expect(s.budget()).toEqual({used_bytes: bookABytes, reclaimed_bytes: desc.bytes});
  });

  it('frees stale pending reservation automatically before returning 507 on a full budget', async () => {
    const s = setupSqliteHarness();
    const {bytes: bookABytes} = await s.putBook(bookA, '{"quota":1}');
    const staleDesc: OriginalDescriptor = {
      version: 1, sourceId: srcA, name: 'hog.txt', relativePath: 'hog.txt',
      encoding: 'utf-8', sha256: 'a'.repeat(64), bytes: 10000,
    };
    s.sql.prepare("INSERT INTO cloud_originals VALUES(?,?,?,?,?,?,'pending',?)")
      .run(bookA, srcA, JSON.stringify(staleDesc), staleDesc.sha256, staleDesc.bytes, originalObjectKey(bookA, staleDesc), 1000);
    // Artificially bring budget close to cap while preserving delta consistency
    let remainingPad = CLOUD_STORAGE_BUDGET_BYTES - bookABytes - staleDesc.bytes - 5;
    let padIdx = 0;
    const seedPad = s.sql.prepare("INSERT INTO cloud_books(id,title,sha256,bytes,state,object_key,updated_at) VALUES(?,'Pad',?,?,'ready',?,?)");
    while (remainingPad > 0) {
      const chunk = Math.min(remainingPad, 64 * 1024 * 1024);
      seedPad.run(`seed-pad-${padIdx}`, 'b'.repeat(64), chunk, `seed/pad-${padIdx}`, Date.now());
      remainingPad -= chunk;
      padIdx++;
    }
    expect(s.budget().used_bytes).toBe(CLOUD_STORAGE_BUDGET_BYTES - 5);

    // Uploading a 200-byte book would exceed 9 GB without lazy GC -> should sweep stale original and succeed!
    const {res, bytes: newBookBytes} = await s.putBook(bookB, '{"recovered":true,"pad":"' + 'x'.repeat(200) + '"}');
    expect(res.status).toBe(201);
    expect(s.budget()).toEqual({
      used_bytes: CLOUD_STORAGE_BUDGET_BYTES - 5 - staleDesc.bytes + newBookBytes,
      reclaimed_bytes: staleDesc.bytes,
    });

    // Also verify POST /originals triggers lazy GC before returning 507 when full
    const secondStaleBytes = staleDesc.bytes - newBookBytes - 50;
    s.sql.prepare("INSERT INTO cloud_books(id,title,sha256,bytes,state,object_key,updated_at) VALUES(?,'StaleB',?,?,'pending',?,1000)")
      .run(bookC, 'c'.repeat(64), secondStaleBytes, `books/v1/${bookC}/${'c'.repeat(64)}.json`);
    expect(s.budget().used_bytes).toBe(CLOUD_STORAGE_BUDGET_BYTES - 55);
    const orig2Payload = new Uint8Array(256).fill(42);
    const orig2Desc: OriginalDescriptor = {
      version: 1, sourceId: srcB, name: 'rec.txt', relativePath: 'rec.txt',
      encoding: 'utf-8', sha256: digest(orig2Payload), bytes: orig2Payload.byteLength,
    };
    const orig2Res = await s.run(s.req(`/api/cloud/books/${bookA}/originals/${srcB}`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(orig2Desc),
    }));
    expect(orig2Res.status).toBe(201);
    expect(s.budget()).toEqual({
      used_bytes: CLOUD_STORAGE_BUDGET_BYTES - 55 - secondStaleBytes + orig2Desc.bytes,
      reclaimed_bytes: staleDesc.bytes + secondStaleBytes,
    });
  });

  it('fences concurrent PUT streaming to R2, cleans late R2 object, and stays safe on R2 delete failure', async () => {
    const s = setupSqliteHarness();
    await s.putBook(bookA, '{"race":1}');
    const payload = new Uint8Array(2048).fill(77);
    const desc: OriginalDescriptor = {
      version: 1, sourceId: srcA, name: 'race.txt', relativePath: 'race.txt',
      encoding: 'utf-8', sha256: digest(payload), bytes: payload.byteLength,
    };
    expect((await s.run(s.req(`/api/cloud/books/${bookA}/originals/${srcA}`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(desc),
    }))).status).toBe(201);

    const now = Date.now();
    s.sql.prepare('UPDATE cloud_originals SET updated_at=? WHERE book_id=? AND source_id=?')
      .run(now - PENDING_ORIGINAL_STALE_MS - 60_000, bookA, srcA);

    // Simulate GC fencing right while PUT is mid-upload before R2 write completes
    s.setPutHook(async () => {
      s.sql.prepare(
        "INSERT INTO cloud_pending_fences VALUES('original', ?, ?, 1, 'fencing', ?, ?, NULL)",
      ).run(bookA, srcA, desc.bytes, now);
    });

    const uploadRes = await s.run(s.req(`/api/cloud/books/${bookA}/originals/${srcA}/data`, {
      method: 'PUT', headers: {'Content-Type': 'application/octet-stream'}, body: payload,
    }));
    expect(uploadRes.status).toBe(503);
    // Late R2 object MUST have been cleaned up and row remains pending!
    expect(s.objects.has(originalObjectKey(bookA, desc))).toBe(false);
    expect(s.sql.prepare('SELECT state FROM cloud_originals WHERE book_id=? AND source_id=?').get(bookA, srcA)).toEqual({state: 'pending'});

    // Now test R2 delete failure during GC -> must NOT decrement budget, retry succeeds
    s.setFailDelete(true);
    const failedSweep = await sweepStalePendingReservations(s.env, {now});
    expect(failedSweep.reclaimedCount).toBe(0);
    expect(s.sql.prepare("SELECT status FROM cloud_pending_fences WHERE book_id=? AND source_id=?").get(bookA, srcA)).toEqual({status: 'fencing'});

    s.setFailDelete(false);
    const recoveredSweep = await sweepStalePendingReservations(s.env, {now: now + 1000});
    expect(recoveredSweep.reclaimedCount).toBe(1);
    expect(recoveredSweep.reclaimedBytes).toBe(desc.bytes);
    expect(s.sql.prepare("SELECT status FROM cloud_pending_fences WHERE book_id=? AND source_id=?").get(bookA, srcA)).toEqual({status: 'reclaimed'});

    // Deleting parent book afterwards must NOT double-reclaim the already-reclaimed pending original
    const beforeDelete = s.budget();
    expect((await s.run(s.req(`/api/cloud/books/${bookA}`, {method: 'DELETE'}))).status).toBe(200);
    expect(s.budget().reclaimed_bytes).toBe(beforeDelete.reclaimed_bytes + beforeDelete.used_bytes);
    expect(s.budget().used_bytes).toBe(0);
    expect(s.sql.prepare("SELECT COUNT(*) AS c FROM cloud_storage_budget_reclaims WHERE kind='original'").get()?.c).toBe(0);
  });

  it('unblocks sharedEpub when pending owner is fenced/reclaimed', async () => {
    const s = setupSqliteHarness();
    await s.putBook(bookA, '{"sharedA":1}');
    await s.putBook(bookB, '{"sharedB":2}');
    const epub = new Uint8Array(4096).fill(88);
    const sha = digest(epub);
    const descA: OriginalDescriptor = {
      version: 1, sourceId: srcA, name: 'shared.epub', relativePath: 'shared.epub',
      encoding: 'epub', sha256: sha, bytes: epub.byteLength, sharedEpub: true,
    };
    const descB: OriginalDescriptor = {
      version: 1, sourceId: srcB, name: 'shared.epub', relativePath: 'shared.epub',
      encoding: 'epub', sha256: sha, bytes: epub.byteLength, sharedEpub: true,
    };
    expect((await s.run(s.req(`/api/cloud/books/${bookA}/originals/${srcA}`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(descA),
    }))).status).toBe(201);
    // While A is active pending, B gets 503 shared_epub_upload_pending
    expect((await s.run(s.req(`/api/cloud/books/${bookB}/originals/${srcB}`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(descB),
    }))).status).toBe(503);

    // Age & sweep A -> B can now reserve & upload cleanly
    const now = Date.now();
    s.sql.prepare('UPDATE cloud_originals SET updated_at=? WHERE book_id=? AND source_id=?')
      .run(now - PENDING_ORIGINAL_STALE_MS - 10_000, bookA, srcA);
    expect((await sweepStalePendingReservations(s.env, {now})).reclaimedCount).toBe(1);
    expect((await s.run(s.req(`/api/cloud/books/${bookB}/originals/${srcB}`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(descB),
    }))).status).toBe(201);
    expect((await s.run(s.req(`/api/cloud/books/${bookB}/originals/${srcB}/data`, {
      method: 'PUT', headers: {'Content-Type': 'application/octet-stream'}, body: epub,
    }))).status).toBe(201);
  });

  it('enforces adversarial SQLite trigger invariants, replacement prior_bytes, and partial index usage', async () => {
    const s = setupSqliteHarness();
    const {bytes: bookABytes, sha: shaA} = await s.putBook(bookA, '{"adv":1}');
    const raw = new Uint8Array(1024).fill(90);
    const desc: OriginalDescriptor = {
      version: 1, sourceId: srcA, name: 'adv.txt', relativePath: 'adv.txt',
      encoding: 'utf-8', sha256: digest(raw), bytes: raw.byteLength,
    };
    await s.run(s.req(`/api/cloud/books/${bookA}/originals/${srcA}`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(desc),
    }));
    await s.run(s.req(`/api/cloud/books/${bookA}/originals/${srcA}/data`, {
      method: 'PUT', headers: {'Content-Type': 'application/octet-stream'}, body: raw,
    }));

    // Cannot fence ready rows
    expect(() => s.sql.prepare(
      "INSERT INTO cloud_pending_fences VALUES('book', ?, '', 1, 'fencing', ?, 1, NULL)",
    ).run(bookA, bookABytes)).toThrow('invalid_pending_fence');
    expect(() => s.sql.prepare(
      "INSERT INTO cloud_pending_fences VALUES('original', ?, ?, 1, 'fencing', ?, 1, NULL)",
    ).run(bookA, srcA, raw.byteLength)).toThrow('invalid_pending_fence');

    // Cannot insert pending reclaim without fencing row
    expect(() => s.sql.prepare(
      "INSERT INTO cloud_storage_budget_pending_reclaims VALUES('book', ?, '', 1, ?, 1)",
    ).run(bookB, 100)).toThrow('invalid_pending_reclaim');

    // Replacement auto-records prior_bytes and allows exact once-only replacement_prior reclaim
    const nextPayload = '{"adv":2,"extra":"updated"}';
    const nextBytes = Buffer.byteLength(nextPayload);
    const nextSha = digest(nextPayload);
    s.sql.prepare('INSERT INTO cloud_snapshot_replacements(book_id,prior_sha256,next_sha256,next_bytes,expires_at) VALUES(?,?,?,?,?)')
      .run(bookA, shaA, nextSha, nextBytes, Date.now() + 60_000);
    expect(s.sql.prepare('SELECT prior_bytes FROM cloud_snapshot_replacements WHERE book_id=?').get(bookA)).toEqual({prior_bytes: bookABytes});

    // Cannot reclaim prior_sha256 before publish (while cloud_books.sha256 == prior_sha256)
    expect(() => s.sql.prepare(
      "INSERT INTO cloud_storage_budget_pending_reclaims VALUES('replacement_prior', ?, ?, 1, ?, 1)",
    ).run(bookA, shaA, bookABytes)).toThrow('invalid_pending_reclaim');

    // Publish replacement, then reclaim prior_bytes once
    expect((await s.putBook(bookA, nextPayload)).res.status).toBe(200);
    expect(() => s.sql.prepare(
      "INSERT INTO cloud_storage_budget_pending_reclaims VALUES('replacement_prior', ?, ?, 1, ?, 1)",
    ).run(bookA, shaA, bookABytes + 1)).toThrow('invalid_pending_reclaim');
    s.sql.prepare(
      "INSERT INTO cloud_storage_budget_pending_reclaims VALUES('replacement_prior', ?, ?, 1, ?, 1)",
    ).run(bookA, shaA, bookABytes);
    expect(s.budget()).toEqual({used_bytes: nextBytes + raw.byteLength, reclaimed_bytes: bookABytes});

    // Receipt and fence immutability + direct budget decrease blocked
    expect(() => s.sql.exec('DELETE FROM cloud_storage_budget_pending_reclaims')).toThrow('storage_reservation_retained');
    expect(() => s.sql.exec('UPDATE cloud_storage_budget_pending_reclaims SET bytes=1')).toThrow('storage_reservation_retained');
    expect(() => s.sql.exec('UPDATE cloud_storage_budget SET used_bytes=0 WHERE id=1')).toThrow('storage_budget_decrease_forbidden');

    // Partial index check via EXPLAIN QUERY PLAN
    const plan = s.sql.prepare(
      "EXPLAIN QUERY PLAN SELECT book_id, source_id FROM cloud_originals WHERE state='pending' ORDER BY updated_at ASC LIMIT 5",
    ).all() as Array<{detail: string}>;
    expect(plan.map(p => p.detail).join(' ')).toContain('cloud_originals_pending_updated');

    // Cannot delete fence rows
    const {bytes: cBytes, sha: cSha} = await s.putBook(bookC, '{"fence":1}');
    s.sql.prepare("UPDATE cloud_books SET state='pending' WHERE id=?").run(bookC);
    s.sql.prepare("INSERT INTO cloud_pending_fences VALUES('book', ?, '', 1, 'fencing', ?, 1, NULL)").run(bookC, cBytes);
    expect(() => s.sql.exec('DELETE FROM cloud_pending_fences')).toThrow('storage_reservation_retained');
    expect(cSha).toHaveLength(64);
  });
});

describe('real Miniflare/Workerd D1 + R2 full pending GC & reactivation lifecycle', () => {
  let runtime: Miniflare;
  const entry = `
    import {handleCloudLibrary} from './server/cloud-library';
    import {sweepStalePendingReservations} from './server/cloud-pending-gc';
    export default {
      async fetch(request, env, ctx) {
        const url = new URL(request.url);
        if (url.pathname === '/__test/sweep' && request.method === 'POST') {
          const body = await request.json();
          const result = await sweepStalePendingReservations(env, body);
          return Response.json(result);
        }
        return handleCloudLibrary(request, env, p => ctx.waitUntil(p));
      }
    };
  `;

  beforeAll(async () => {
    const compiled = await build({
      stdin: {contents: entry, resolveDir: process.cwd(), sourcefile: 'cloud-pending-gc-entry.ts', loader: 'ts'},
      bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022',
    });
    runtime = new Miniflare(convertV4MiniflareOptions({
      modules: true,
      script: compiled.outputFiles[0].text,
      compatibilityDate: '2026-01-01',
      bindings: {PUBLIC_LIBRARY: '1', ORIGINAL_MULTIPART_ENABLED: '1'},
      d1Databases: ['DB'],
      r2Buckets: ['LIBRARY_BUCKET'],
    }));
    const db = await runtime.getD1Database('DB');
    for (const file of migrationFiles) {
      const sqlText = readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8');
      const statements = execMigrationSplitter(sqlText);
      await db.batch(statements.map(s => db.prepare(s)));
    }
  }, 60_000);

  afterAll(async () => {
    await runtime?.dispose();
  });

  const call = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set('Origin', 'https://synthetic.test');
    return runtime.dispatchFetch('https://synthetic.test' + path, {
      ...init,
      headers: Object.fromEntries(headers.entries()),
    } as NonNullable<Parameters<Miniflare['dispatchFetch']>[1]>);
  };

  it('completes stall -> GC -> re-upload same book_id & source_id -> GET SHA match -> DELETE reclaim generation 2', async () => {
    const db = await runtime.getD1Database('DB');
    const bucket = await runtime.getR2Bucket('LIBRARY_BUCKET');
    const bookId = 'aaaaaaaa-aaaa-4000-8000-000000000001';
    const staleBookId = 'aaaaaaaa-aaaa-4000-8000-000000000002';
    const srcId = 'bbbbbbbb-bbbb-4000-8000-000000000001';

    // 1. Seed a stale pending book (stall -> GC -> retry same book_id -> ready -> delete)
    const stalePayload = new TextEncoder().encode('{"title":"Retryable Book","chapters":["one"]}');
    const staleSha = digest(stalePayload);
    const staleBookKey = `books/v1/${staleBookId}/${staleSha}.json`;
    await db.prepare(
      "INSERT INTO cloud_books(id,title,sha256,bytes,state,object_key,updated_at) VALUES(?,'Retryable Book',?,?,'pending',?,1000)",
    ).bind(staleBookId, staleSha, stalePayload.byteLength, staleBookKey).run();
    await bucket.put(staleBookKey, stalePayload, {customMetadata: {sha256: staleSha}, sha256: staleSha});

    const sweepBookRes = await (await call('/__test/sweep', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({now: Date.now()}),
    })).json() as {reclaimedBytes: number; reclaimedCount: number};
    expect(sweepBookRes.reclaimedCount).toBe(1);
    expect(sweepBookRes.reclaimedBytes).toBe(stalePayload.byteLength);
    expect(await bucket.head(staleBookKey)).toBeNull();
    expect(await db.prepare('SELECT used_bytes, reclaimed_bytes FROM cloud_storage_budget WHERE id=1').first())
      .toEqual({used_bytes: 0, reclaimed_bytes: stalePayload.byteLength});

    // Retry uploading SAME staleBookId -> reactivates generation 2, charges bytes, publishes 201
    const reuploadBook = await call(`/api/cloud/books/${staleBookId}`, {
      method: 'PUT',
      headers: {'Content-Type': 'application/json', 'X-Content-SHA256': staleSha, 'X-Book-Title': encodeURIComponent('Retryable Book')},
      body: stalePayload,
    });
    expect(reuploadBook.status).toBe(201);
    expect(await db.prepare('SELECT used_bytes, reclaimed_bytes FROM cloud_storage_budget WHERE id=1').first())
      .toEqual({used_bytes: stalePayload.byteLength, reclaimed_bytes: stalePayload.byteLength});
    expect((await call(`/api/cloud/books/${staleBookId}`, {method: 'DELETE'})).status).toBe(200);
    expect(await db.prepare('SELECT used_bytes, reclaimed_bytes FROM cloud_storage_budget WHERE id=1').first())
      .toEqual({used_bytes: 0, reclaimed_bytes: stalePayload.byteLength * 2});

    // 2. Upload ready bookId, reserve original -> stall -> GC -> retry SAME sourceId -> GET SHA verify -> DELETE reclaim gen 2
    const bookPayload = new TextEncoder().encode('{"title":"Host Book","chapters":[]}');
    const bookSha = digest(bookPayload);
    expect((await call(`/api/cloud/books/${bookId}`, {
      method: 'PUT',
      headers: {'Content-Type': 'application/json', 'X-Content-SHA256': bookSha, 'X-Book-Title': encodeURIComponent('Host Book')},
      body: bookPayload,
    })).status).toBe(201);

    const origBytes = new Uint8Array(8192).fill(52);
    const desc: OriginalDescriptor = {
      version: 1, sourceId: srcId, name: 'novel.txt', relativePath: 'novel.txt',
      encoding: 'utf-8', sha256: digest(origBytes), bytes: origBytes.byteLength,
    };
    const origKey = originalObjectKey(bookId, desc);
    expect((await call(`/api/cloud/books/${bookId}/originals/${srcId}`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(desc),
    })).status).toBe(201);
    expect(await db.prepare('SELECT used_bytes FROM cloud_storage_budget WHERE id=1').first('used_bytes'))
      .toBe(bookPayload.byteLength + origBytes.byteLength);

    // Age original and sweep
    const now = Date.now();
    await db.prepare('UPDATE cloud_originals SET updated_at=? WHERE book_id=? AND source_id=?')
      .bind(now - PENDING_ORIGINAL_STALE_MS - 5000, bookId, srcId).run();
    const sweepOrig = await (await call('/__test/sweep', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({now}),
    })).json() as {reclaimedBytes: number; reclaimedCount: number};
    expect(sweepOrig.reclaimedCount).toBe(1);
    expect(sweepOrig.reclaimedBytes).toBe(origBytes.byteLength);
    expect(await db.prepare('SELECT used_bytes FROM cloud_storage_budget WHERE id=1').first('used_bytes'))
      .toBe(bookPayload.byteLength);

    // Retry SAME book_id/source_id -> POST returns 201 & re-charges, PUT publishes 201
    expect((await call(`/api/cloud/books/${bookId}/originals/${srcId}`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(desc),
    })).status).toBe(201);
    expect(await db.prepare('SELECT used_bytes FROM cloud_storage_budget WHERE id=1').first('used_bytes'))
      .toBe(bookPayload.byteLength + origBytes.byteLength);
    expect((await call(`/api/cloud/books/${bookId}/originals/${srcId}/data`, {
      method: 'PUT', headers: {'Content-Type': 'application/octet-stream'}, body: origBytes,
    })).status).toBe(201);

    const downloaded = await call(`/api/cloud/books/${bookId}/originals/${srcId}/data`);
    expect(downloaded.status).toBe(200);
    const dlBuf = new Uint8Array(await downloaded.arrayBuffer());
    expect(digest(dlBuf)).toBe(desc.sha256);
    expect(await bucket.head(origKey)).not.toBeNull();

    // DELETE parent book reclaims generation 2 + bookPayload cleanly
    expect((await call(`/api/cloud/books/${bookId}`, {method: 'DELETE'})).status).toBe(200);
    expect(await bucket.head(origKey)).toBeNull();
    expect(await db.prepare('SELECT used_bytes, reclaimed_bytes FROM cloud_storage_budget WHERE id=1').first())
      .toEqual({
        used_bytes: 0,
        reclaimed_bytes: stalePayload.byteLength * 2 + bookPayload.byteLength + origBytes.byteLength * 2,
      });

    // 3. Race in real Miniflare: GC runs concurrently while PUT /data is in flight
    const raceBookId = 'aaaaaaaa-aaaa-4000-8000-000000000003';
    const raceSrcId = 'bbbbbbbb-bbbb-4000-8000-000000000002';
    const raceBookBytes = new TextEncoder().encode('{"title":"Race Book","chapters":[]}');
    const raceBookSha = digest(raceBookBytes);
    expect((await call(`/api/cloud/books/${raceBookId}`, {
      method: 'PUT',
      headers: {'Content-Type': 'application/json', 'X-Content-SHA256': raceBookSha, 'X-Book-Title': encodeURIComponent('Race Book')},
      body: raceBookBytes,
    })).status).toBe(201);
    const raceOrigBytes = new Uint8Array(64 * 1024).fill(33);
    const raceDesc: OriginalDescriptor = {
      version: 1, sourceId: raceSrcId, name: 'race.txt', relativePath: 'race.txt',
      encoding: 'utf-8', sha256: digest(raceOrigBytes), bytes: raceOrigBytes.byteLength,
    };
    const raceOrigKey = originalObjectKey(raceBookId, raceDesc);
    expect((await call(`/api/cloud/books/${raceBookId}/originals/${raceSrcId}`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(raceDesc),
    })).status).toBe(201);
    await db.prepare('UPDATE cloud_originals SET updated_at=? WHERE book_id=? AND source_id=?')
      .bind(now - PENDING_ORIGINAL_STALE_MS - 10_000, raceBookId, raceSrcId).run();

    // Start slow streaming PUT /data and trigger GC sweep mid-stream before EOF
    let sendSecondChunk!: () => void;
    const secondChunkGate = new Promise<void>(resolve => { sendSecondChunk = resolve; });
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(raceOrigBytes.subarray(0, 32 * 1024));
        await secondChunkGate;
        controller.enqueue(raceOrigBytes.subarray(32 * 1024));
        controller.close();
      },
    });
    const putPromise = call(`/api/cloud/books/${raceBookId}/originals/${raceSrcId}/data`, {
      method: 'PUT',
      headers: {'Content-Type': 'application/octet-stream'},
      body: stream,
      duplex: 'half',
    } as RequestInit);
    const sweepPromise = call('/__test/sweep', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({now}),
    });
    await new Promise(r => setTimeout(r, 80));
    sendSecondChunk();
    const [putRes, sweepRaceRes] = await Promise.all([putPromise, sweepPromise]);
    const sweepRaceJson = await sweepRaceRes.json() as {reclaimedCount: number; reclaimedBytes: number};
    expect([201, 503]).toContain(putRes.status);
    if (putRes.status === 503) {
      expect(sweepRaceJson.reclaimedCount).toBe(1);
      expect(await bucket.head(raceOrigKey)).toBeNull();
      expect(await db.prepare('SELECT state FROM cloud_originals WHERE book_id=? AND source_id=?').bind(raceBookId, raceSrcId).first())
        .toEqual({state: 'pending'});
      expect(await db.prepare('SELECT used_bytes FROM cloud_storage_budget WHERE id=1').first('used_bytes'))
        .toBe(raceBookBytes.byteLength);
    } else {
      expect(sweepRaceJson.reclaimedCount).toBe(0);
      expect(await bucket.head(raceOrigKey)).not.toBeNull();
      expect(await db.prepare('SELECT state FROM cloud_originals WHERE book_id=? AND source_id=?').bind(raceBookId, raceSrcId).first())
        .toEqual({state: 'ready'});
      expect(await db.prepare('SELECT used_bytes FROM cloud_storage_budget WHERE id=1').first('used_bytes'))
        .toBe(raceBookBytes.byteLength + raceOrigBytes.byteLength);
    }
  }, 60_000);
});
