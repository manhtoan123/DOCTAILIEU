import type {CloudLibraryEnv} from './cloud-library';
import {originalPartCount, originalPartKey} from '../src/features/import-export/services/original-parts';
import {originalObjectKey, parseOriginalDescriptorJson} from '../src/features/sync-cloud/services/cloud-original-schema';

export const PENDING_BOOK_STALE_MS = 24 * 60 * 60 * 1000;
export const PENDING_ORIGINAL_STALE_MS = 24 * 60 * 60 * 1000;
const AUTO_SWEEP_INTERVAL_MS = 15 * 60 * 1000;
const GC_LOCK_LIFETIME_MS = 60_000;
const UUID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const SHA256_RE = /^[a-f0-9]{64}$/;

let lastAutoSweepMs = 0;

export interface PendingSweepOptions {
  now?: number;
  bookStaleMs?: number;
  originalStaleMs?: number;
  maxItems?: number;
  targetBytes?: number;
}

export interface PendingSweepResult {
  reclaimedBytes: number;
  reclaimedCount: number;
  locksDeleted: number;
}

export type ReactivateResult =
  | {ok: true; reactivated: boolean}
  | {ok: false; reason: 'budget_exceeded' | 'unavailable'};

interface FenceRow {
  kind: 'book' | 'original';
  book_id: string;
  source_id: string;
  generation: number;
  status: 'active' | 'fencing' | 'reclaimed';
  bytes: number;
}

interface PendingBookCandidate {
  id: string;
  sha256: string;
  bytes: number;
  object_key: string;
  updated_at: number;
  fence_status: 'active' | 'fencing' | 'reclaimed' | null;
}

interface PendingOriginalCandidate {
  book_id: string;
  source_id: string;
  descriptor_json: string;
  sha256: string;
  bytes: number;
  object_key: string;
  updated_at: number;
  fence_status: 'active' | 'fencing' | 'reclaimed' | null;
}

interface OriginalPartRow {
  part: number;
  sha256: string;
  bytes: number;
  object_key: string;
}

interface MultipartRow {
  object_key: string;
  upload_id: string;
  verified_version: string | null;
}

export function matchesDbError(failure: unknown, needle: string): boolean {
  let current: unknown = failure;
  for (let depth = 0; depth < 6 && current !== null && current !== undefined; depth++) {
    if (String(current).includes(needle)) return true;
    if (current instanceof Error) {
      if (current.message.includes(needle)) return true;
      current = current.cause;
    } else if (typeof current === 'object' && 'message' in current) {
      if (String((current as {message?: unknown}).message ?? '').includes(needle)) return true;
      current = 'cause' in current ? (current as {cause?: unknown}).cause : undefined;
    } else {
      break;
    }
  }
  return false;
}

export async function pendingGcInstalled(env: CloudLibraryEnv): Promise<boolean> {
  const result = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM sqlite_master
     WHERE type='table' AND name IN ('cloud_pending_fences', 'cloud_storage_budget_pending_reclaims')`,
  ).first<{n: number}>();
  return Number(result?.n ?? 0) === 2;
}

export async function isPendingFenced(
  env: CloudLibraryEnv,
  kind: 'book' | 'original',
  bookId: string,
  sourceId = '',
): Promise<boolean> {
  if (!await pendingGcInstalled(env)) return false;
  const row = await env.DB.prepare(
    `SELECT 1 FROM cloud_pending_fences
     WHERE kind=? AND book_id=? AND source_id=? AND status IN ('fencing', 'reclaimed')`,
  ).bind(kind, bookId, sourceId).first();
  return !!row;
}

function validBookObjectKey(id: string, sha256: string, objectKey: string): boolean {
  return UUID_RE.test(id) && SHA256_RE.test(sha256) && objectKey === `books/v1/${id}/${sha256}.json`;
}

function validOriginalRow(row: Pick<PendingOriginalCandidate, 'book_id' | 'source_id' | 'descriptor_json' | 'sha256' | 'bytes' | 'object_key'>): boolean {
  if (!UUID_RE.test(row.book_id) || !UUID_RE.test(row.source_id) || !SHA256_RE.test(row.sha256)) return false;
  try {
    const desc = parseOriginalDescriptorJson(row.descriptor_json);
    return desc.sourceId === row.source_id
      && desc.sha256 === row.sha256
      && desc.bytes === row.bytes
      && originalObjectKey(row.book_id, desc) === row.object_key
      && row.object_key.startsWith('originals/v1/');
  } catch {
    return false;
  }
}

async function deleteR2KeysInBatches(bucket: NonNullable<CloudLibraryEnv['LIBRARY_BUCKET']>, keys: string[]): Promise<void> {
  for (let i = 0; i < keys.length; i += 100) {
    await bucket.delete(keys.slice(i, i + 100));
  }
}

async function cleanStagedPartsForOriginal(
  env: CloudLibraryEnv,
  bookId: string,
  sourceId: string,
  baseKey: string,
  totalBytes: number,
): Promise<void> {
  const limit = Math.max(originalPartCount(totalBytes) + 1, 1);
  const parts = await env.DB.prepare(
    'SELECT part, sha256, bytes, object_key FROM cloud_original_parts WHERE book_id=? AND source_id=? ORDER BY part LIMIT ?',
  ).bind(bookId, sourceId, limit).all<OriginalPartRow>();
  const validKeys: string[] = [];
  for (const part of parts.results) {
    if (SHA256_RE.test(part.sha256) && part.object_key === originalPartKey(baseKey, part.part, part.sha256)) {
      validKeys.push(part.object_key);
    }
  }
  if (validKeys.length) {
    await deleteR2KeysInBatches(env.LIBRARY_BUCKET!, validKeys);
  }
  if (parts.results.length) {
    await env.DB.prepare('DELETE FROM cloud_original_parts WHERE book_id=? AND source_id=?')
      .bind(bookId, sourceId).run();
  }
}

async function cleanUnverifiedMultipartForOriginal(
  env: CloudLibraryEnv,
  bookId: string,
  sourceId: string,
  baseKey: string,
): Promise<void> {
  const mp = await env.DB.prepare(
    'SELECT object_key, upload_id, verified_version FROM cloud_original_multipart WHERE book_id=? AND source_id=?',
  ).bind(bookId, sourceId).first<MultipartRow>();
  if (!mp) return;
  if (mp.verified_version !== null) {
    throw new Error('multipart_already_verified');
  }
  if (!mp.object_key.startsWith(`${baseKey}.multipart/`)) {
    throw new Error('invalid_multipart_key');
  }
  const bucket = env.LIBRARY_BUCKET!;
  const object = await bucket.head(mp.object_key);
  if (object) {
    await bucket.delete(mp.object_key);
  } else {
    try {
      await bucket.resumeMultipartUpload(mp.object_key, mp.upload_id).abort();
    } catch (cause) {
      const msg = String(cause);
      if (!/NoSuchUpload|not\s+found|404/i.test(msg)) throw cause;
    }
  }
  await env.DB.batch([
    env.DB.prepare(
      'DELETE FROM cloud_original_multipart_receipts WHERE book_id=? AND source_id=?',
    ).bind(bookId, sourceId),
    env.DB.prepare(
      'DELETE FROM cloud_original_multipart WHERE book_id=? AND source_id=? AND verified_version IS NULL',
    ).bind(bookId, sourceId),
  ]);
}

async function reclaimFencedBook(
  env: CloudLibraryEnv,
  bookId: string,
  generation: number,
  expectedBytes: number,
  now: number,
): Promise<number> {
  const row = await env.DB.prepare(
    "SELECT id, sha256, bytes, object_key, state FROM cloud_books WHERE id=? AND state='pending'",
  ).bind(bookId).first<{id: string; sha256: string; bytes: number; object_key: string; state: string}>();
  if (!row || row.bytes !== expectedBytes || !validBookObjectKey(row.id, row.sha256, row.object_key)) {
    return 0;
  }
  await env.LIBRARY_BUCKET!.delete(row.object_key);
  const [, updated] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO cloud_storage_budget_pending_reclaims(kind, book_id, source_id, generation, bytes, recorded_at)
       VALUES('book', ?, '', ?, ?, ?)
       ON CONFLICT(kind, book_id, source_id, generation) DO NOTHING`,
    ).bind(bookId, generation, expectedBytes, now),
    env.DB.prepare(
      `UPDATE cloud_pending_fences SET status='reclaimed', reclaimed_at=?
       WHERE kind='book' AND book_id=? AND source_id='' AND generation=? AND status='fencing'`,
    ).bind(now, bookId, generation),
  ]);
  return updated.meta?.changes === 1 ? expectedBytes : 0;
}

async function reclaimFencedOriginal(
  env: CloudLibraryEnv,
  bookId: string,
  sourceId: string,
  generation: number,
  expectedBytes: number,
  now: number,
): Promise<number> {
  const row = await env.DB.prepare(
    `SELECT book_id, source_id, descriptor_json, sha256, bytes, object_key, state
     FROM cloud_originals WHERE book_id=? AND source_id=? AND state='pending'`,
  ).bind(bookId, sourceId).first<PendingOriginalCandidate & {state: string}>();
  if (!row || row.bytes !== expectedBytes || !validOriginalRow(row)) return 0;

  const lockToken = crypto.randomUUID();
  const lock = await env.DB.prepare(
    `INSERT INTO cloud_original_parts_locks(book_id, source_id, token, expires_at)
     VALUES(?, ?, ?, ?)
     ON CONFLICT(book_id, source_id) DO UPDATE SET token=excluded.token, expires_at=excluded.expires_at
     WHERE cloud_original_parts_locks.expires_at <= ?
     RETURNING token`,
  ).bind(bookId, sourceId, lockToken, now + GC_LOCK_LIFETIME_MS, now).first<{token: string}>();
  if (lock?.token !== lockToken) return 0;

  try {
    await cleanStagedPartsForOriginal(env, bookId, sourceId, row.object_key, row.bytes);
    await cleanUnverifiedMultipartForOriginal(env, bookId, sourceId, row.object_key);
    await env.LIBRARY_BUCKET!.delete(row.object_key);
    const [, updated] = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO cloud_storage_budget_pending_reclaims(kind, book_id, source_id, generation, bytes, recorded_at)
         VALUES('original', ?, ?, ?, ?, ?)
         ON CONFLICT(kind, book_id, source_id, generation) DO NOTHING`,
      ).bind(bookId, sourceId, generation, expectedBytes, now),
      env.DB.prepare(
        `UPDATE cloud_pending_fences SET status='reclaimed', reclaimed_at=?
         WHERE kind='original' AND book_id=? AND source_id=? AND generation=? AND status='fencing'`,
      ).bind(now, bookId, sourceId, generation),
    ]);
    return updated.meta?.changes === 1 ? expectedBytes : 0;
  } finally {
    await env.DB.prepare(
      'DELETE FROM cloud_original_parts_locks WHERE book_id=? AND source_id=? AND token=?',
    ).bind(bookId, sourceId, lockToken).run().catch(() => undefined);
  }
}

async function fenceOriginal(
  env: CloudLibraryEnv,
  row: PendingOriginalCandidate,
  now: number,
  staleCutoff: number,
): Promise<number | null> {
  const lockToken = crypto.randomUUID();
  const lock = await env.DB.prepare(
    `INSERT INTO cloud_original_parts_locks(book_id, source_id, token, expires_at)
     VALUES(?, ?, ?, ?)
     ON CONFLICT(book_id, source_id) DO UPDATE SET token=excluded.token, expires_at=excluded.expires_at
     WHERE cloud_original_parts_locks.expires_at <= ?
     RETURNING token`,
  ).bind(row.book_id, row.source_id, lockToken, now + GC_LOCK_LIFETIME_MS, now).first<{token: string}>();
  if (lock?.token !== lockToken) return null;

  try {
    const eligibleClause = `EXISTS(
      SELECT 1 FROM cloud_originals o
      LEFT JOIN cloud_original_multipart m ON m.book_id=o.book_id AND m.source_id=o.source_id
      WHERE o.book_id=? AND o.source_id=? AND o.state='pending' AND o.bytes=?
        AND NOT EXISTS(SELECT 1 FROM cloud_book_deletions d WHERE d.id=o.book_id)
        AND NOT EXISTS(SELECT 1 FROM cloud_storage_budget_reclaims r WHERE r.kind='original' AND r.book_id=o.book_id AND r.source_id=o.source_id)
        AND NOT EXISTS(SELECT 1 FROM cloud_original_budget_repairs br WHERE br.book_id=o.book_id AND br.source_id=o.source_id)
        AND NOT EXISTS(SELECT 1 FROM cloud_epub_original_refs er WHERE er.owner_book_id=o.book_id AND er.owner_source_id=o.source_id AND NOT EXISTS(SELECT 1 FROM cloud_book_deletions d2 WHERE d2.id=er.book_id))
        AND (
          (m.book_id IS NOT NULL AND m.verified_version IS NULL AND m.expires_at <= ?)
          OR (
            m.book_id IS NULL AND o.updated_at <= ?
            AND COALESCE((SELECT MAX(p.updated_at) FROM cloud_original_parts p WHERE p.book_id=o.book_id AND p.source_id=o.source_id), 0) <= ?
          )
        )
    )`;
    let generation: number | undefined;
    if (row.fence_status === 'active') {
      const updated = await env.DB.prepare(
        `UPDATE cloud_pending_fences SET status='fencing', fenced_at=?
         WHERE kind='original' AND book_id=? AND source_id=? AND status='active'
           AND ${eligibleClause}
         RETURNING generation`,
      ).bind(now, row.book_id, row.source_id, row.book_id, row.source_id, row.bytes, now, staleCutoff, staleCutoff)
        .first<{generation: number}>();
      generation = updated?.generation;
    } else {
      const inserted = await env.DB.prepare(
        `INSERT INTO cloud_pending_fences(kind, book_id, source_id, generation, status, bytes, fenced_at, reclaimed_at)
         SELECT 'original', ?, ?, 1, 'fencing', ?, ?, NULL
         WHERE ${eligibleClause}
         ON CONFLICT(kind, book_id, source_id) DO NOTHING
         RETURNING generation`,
      ).bind(row.book_id, row.source_id, row.bytes, now, row.book_id, row.source_id, row.bytes, now, staleCutoff, staleCutoff)
        .first<{generation: number}>();
      generation = inserted?.generation;
    }
    return generation ?? null;
  } finally {
    await env.DB.prepare(
      'DELETE FROM cloud_original_parts_locks WHERE book_id=? AND source_id=? AND token=?',
    ).bind(row.book_id, row.source_id, lockToken).run().catch(() => undefined);
  }
}

async function fenceBook(
  env: CloudLibraryEnv,
  row: PendingBookCandidate,
  now: number,
  staleCutoff: number,
): Promise<number | null> {
  const eligibleClause = `EXISTS(
    SELECT 1 FROM cloud_books b
    WHERE b.id=? AND b.state='pending' AND b.bytes=? AND b.updated_at <= ?
      AND NOT EXISTS(SELECT 1 FROM cloud_book_deletions d WHERE d.id=b.id)
      AND NOT EXISTS(SELECT 1 FROM cloud_storage_budget_reclaims r WHERE r.kind='book' AND r.book_id=b.id)
  )`;
  if (row.fence_status === 'active') {
    const updated = await env.DB.prepare(
      `UPDATE cloud_pending_fences SET status='fencing', fenced_at=?
       WHERE kind='book' AND book_id=? AND source_id='' AND status='active'
         AND ${eligibleClause}
       RETURNING generation`,
    ).bind(now, row.id, row.id, row.bytes, staleCutoff).first<{generation: number}>();
    return updated?.generation ?? null;
  }
  const inserted = await env.DB.prepare(
    `INSERT INTO cloud_pending_fences(kind, book_id, source_id, generation, status, bytes, fenced_at, reclaimed_at)
     SELECT 'book', ?, '', 1, 'fencing', ?, ?, NULL
     WHERE ${eligibleClause}
     ON CONFLICT(kind, book_id, source_id) DO NOTHING
     RETURNING generation`,
  ).bind(row.id, row.bytes, now, row.id, row.bytes, staleCutoff).first<{generation: number}>();
  return inserted?.generation ?? null;
}

export async function sweepStalePendingReservations(
  env: CloudLibraryEnv,
  options: PendingSweepOptions = {},
): Promise<PendingSweepResult> {
  if (!env.LIBRARY_BUCKET || !await pendingGcInstalled(env)) {
    return {reclaimedBytes: 0, reclaimedCount: 0, locksDeleted: 0};
  }
  const now = options.now ?? Date.now();
  const bookStaleMs = options.bookStaleMs ?? PENDING_BOOK_STALE_MS;
  const originalStaleMs = options.originalStaleMs ?? PENDING_ORIGINAL_STALE_MS;
  const maxItems = Math.max(0, options.maxItems ?? 10);
  const targetBytes = options.targetBytes ?? Number.POSITIVE_INFINITY;

  let reclaimedBytes = 0;
  let reclaimedCount = 0;

  const lockCleanup = await env.DB.prepare(
    'DELETE FROM cloud_original_parts_locks WHERE expires_at <= ?',
  ).bind(now).run();
  const locksDeleted = Number(lockCleanup.meta?.changes ?? 0);

  if (maxItems === 0) return {reclaimedBytes, reclaimedCount, locksDeleted};

  const budgetDone = () => reclaimedCount >= maxItems || reclaimedBytes >= targetBytes;

  // Pass 1: Resume any stranded fencing entries before opening new fences.
  const fencedRows = await env.DB.prepare(
    `SELECT kind, book_id, source_id, generation, status, bytes
     FROM cloud_pending_fences WHERE status='fencing' ORDER BY fenced_at ASC LIMIT ?`,
  ).bind(maxItems).all<FenceRow>();

  for (const fence of fencedRows.results) {
    if (budgetDone()) break;
    try {
      const gained = fence.kind === 'book'
        ? await reclaimFencedBook(env, fence.book_id, fence.generation, fence.bytes, now)
        : await reclaimFencedOriginal(env, fence.book_id, fence.source_id, fence.generation, fence.bytes, now);
      if (gained > 0) {
        reclaimedBytes += gained;
        reclaimedCount++;
      }
    } catch {
      // Retain 'fencing' status on transient R2 errors so a subsequent sweep retries safely.
    }
  }

  // Pass 2: Sweep genuinely inactive pending originals using the partial index.
  if (!budgetDone()) {
    const origCutoff = now - originalStaleMs;
    const candidates = await env.DB.prepare(
      `SELECT o.book_id, o.source_id, o.descriptor_json, o.sha256, o.bytes, o.object_key, o.updated_at,
              f.status AS fence_status
       FROM cloud_originals o
       LEFT JOIN cloud_pending_fences f
         ON f.kind='original' AND f.book_id=o.book_id AND f.source_id=o.source_id
       LEFT JOIN cloud_original_multipart m
         ON m.book_id=o.book_id AND m.source_id=o.source_id
       WHERE o.state='pending'
         AND NOT EXISTS(SELECT 1 FROM cloud_book_deletions d WHERE d.id=o.book_id)
         AND NOT EXISTS(SELECT 1 FROM cloud_storage_budget_reclaims r WHERE r.kind='original' AND r.book_id=o.book_id AND r.source_id=o.source_id)
         AND NOT EXISTS(SELECT 1 FROM cloud_original_budget_repairs br WHERE br.book_id=o.book_id AND br.source_id=o.source_id)
         AND NOT EXISTS(SELECT 1 FROM cloud_epub_original_refs er WHERE er.owner_book_id=o.book_id AND er.owner_source_id=o.source_id AND NOT EXISTS(SELECT 1 FROM cloud_book_deletions d2 WHERE d2.id=er.book_id))
         AND NOT EXISTS(SELECT 1 FROM cloud_original_parts_locks l WHERE l.book_id=o.book_id AND l.source_id=o.source_id AND l.expires_at > ?)
         AND (f.status IS NULL OR f.status='active')
         AND (
           (m.book_id IS NOT NULL AND m.verified_version IS NULL AND m.expires_at <= ?)
           OR (
             m.book_id IS NULL
             AND o.updated_at <= ?
             AND COALESCE((SELECT MAX(p.updated_at) FROM cloud_original_parts p WHERE p.book_id=o.book_id AND p.source_id=o.source_id), 0) <= ?
           )
         )
       ORDER BY o.updated_at ASC
       LIMIT ?`,
    ).bind(now, now, origCutoff, origCutoff, maxItems - reclaimedCount).all<PendingOriginalCandidate>();

    for (const row of candidates.results) {
      if (budgetDone()) break;
      if (!validOriginalRow(row)) continue;
      try {
        const generation = await fenceOriginal(env, row, now, origCutoff);
        if (generation === null) continue;
        const gained = await reclaimFencedOriginal(env, row.book_id, row.source_id, generation, row.bytes, now);
        if (gained > 0) {
          reclaimedBytes += gained;
          reclaimedCount++;
        }
      } catch {
        // Leave fenced; never reclaim without R2 cleanup confirmation.
      }
    }
  }

  // Pass 3: Sweep genuinely inactive pending snapshots using the partial index.
  if (!budgetDone()) {
    const bookCutoff = now - bookStaleMs;
    const candidates = await env.DB.prepare(
      `SELECT b.id, b.sha256, b.bytes, b.object_key, b.updated_at, f.status AS fence_status
       FROM cloud_books b
       LEFT JOIN cloud_pending_fences f
         ON f.kind='book' AND f.book_id=b.id AND f.source_id=''
       WHERE b.state='pending'
         AND b.updated_at <= ?
         AND NOT EXISTS(SELECT 1 FROM cloud_book_deletions d WHERE d.id=b.id)
         AND NOT EXISTS(SELECT 1 FROM cloud_storage_budget_reclaims r WHERE r.kind='book' AND r.book_id=b.id)
         AND (f.status IS NULL OR f.status='active')
       ORDER BY b.updated_at ASC
       LIMIT ?`,
    ).bind(bookCutoff, maxItems - reclaimedCount).all<PendingBookCandidate>();

    for (const row of candidates.results) {
      if (budgetDone()) break;
      if (!validBookObjectKey(row.id, row.sha256, row.object_key)) continue;
      try {
        const generation = await fenceBook(env, row, now, bookCutoff);
        if (generation === null) continue;
        const gained = await reclaimFencedBook(env, row.id, generation, row.bytes, now);
        if (gained > 0) {
          reclaimedBytes += gained;
          reclaimedCount++;
        }
      } catch {
        // Leave fenced; never reclaim without R2 cleanup confirmation.
      }
    }
  }

  return {reclaimedBytes, reclaimedCount, locksDeleted};
}

export async function reactivatePendingReservation(
  env: CloudLibraryEnv,
  kind: 'book' | 'original',
  bookId: string,
  sourceId: string,
  bytes: number,
  now = Date.now(),
): Promise<ReactivateResult> {
  if (!await pendingGcInstalled(env)) return {ok: true, reactivated: false};
  let fence = await env.DB.prepare(
    'SELECT kind, book_id, source_id, generation, status, bytes FROM cloud_pending_fences WHERE kind=? AND book_id=? AND source_id=?',
  ).bind(kind, bookId, sourceId).first<FenceRow>();
  if (!fence || fence.status === 'active') return {ok: true, reactivated: false};

  if (fence.status === 'fencing') {
    if (!env.LIBRARY_BUCKET) return {ok: false, reason: 'unavailable'};
    try {
      if (kind === 'book') {
        await reclaimFencedBook(env, bookId, fence.generation, fence.bytes, now);
      } else {
        await reclaimFencedOriginal(env, bookId, sourceId, fence.generation, fence.bytes, now);
      }
    } catch {
      return {ok: false, reason: 'unavailable'};
    }
    fence = await env.DB.prepare(
      'SELECT kind, book_id, source_id, generation, status, bytes FROM cloud_pending_fences WHERE kind=? AND book_id=? AND source_id=?',
    ).bind(kind, bookId, sourceId).first<FenceRow>();
    if (!fence || fence.status !== 'reclaimed') {
      return {ok: false, reason: 'unavailable'};
    }
  }

  const attemptReactivate = async (): Promise<boolean> => {
    const updated = await env.DB.prepare(
      `UPDATE cloud_pending_fences
       SET generation=generation+1, status='active', fenced_at=NULL, reclaimed_at=NULL
       WHERE kind=? AND book_id=? AND source_id=? AND status='reclaimed'
       RETURNING generation`,
    ).bind(kind, bookId, sourceId).first<{generation: number}>();
    if (updated?.generation) return true;
    const latest = await env.DB.prepare(
      'SELECT status FROM cloud_pending_fences WHERE kind=? AND book_id=? AND source_id=?',
    ).bind(kind, bookId, sourceId).first<{status: string}>();
    return latest?.status === 'active';
  };

  try {
    await attemptReactivate();
  } catch (failure) {
    if (!matchesDbError(failure, 'cloud_storage_budget_exceeded')) {
      return {ok: false, reason: 'unavailable'};
    }
    const swept = await sweepStalePendingReservations(env, {now, targetBytes: bytes, maxItems: 8});
    if (swept.reclaimedBytes <= 0) return {ok: false, reason: 'budget_exceeded'};
    try {
      await attemptReactivate();
    } catch (retryFailure) {
      return {
        ok: false,
        reason: matchesDbError(retryFailure, 'cloud_storage_budget_exceeded') ? 'budget_exceeded' : 'unavailable',
      };
    }
  }

  if (kind === 'book') {
    await env.DB.prepare("UPDATE cloud_books SET updated_at=? WHERE id=? AND state='pending'")
      .bind(now, bookId).run();
  } else {
    await env.DB.prepare("UPDATE cloud_originals SET updated_at=? WHERE book_id=? AND source_id=? AND state='pending'")
      .bind(now, bookId, sourceId).run();
  }
  return {ok: true, reactivated: true};
}

export function maybeSchedulePendingSweep(
  env: CloudLibraryEnv,
  waitUntil: (promise: Promise<unknown>) => void,
): void {
  if (!env.LIBRARY_BUCKET) return;
  const now = Date.now();
  if (now - lastAutoSweepMs < AUTO_SWEEP_INTERVAL_MS) return;
  lastAutoSweepMs = now;
  waitUntil(
    sweepStalePendingReservations(env, {now, maxItems: 2}).catch(() => undefined),
  );
}
