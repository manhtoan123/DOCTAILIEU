import 'fake-indexeddb/auto';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {DatabaseSync, type SQLInputValue} from 'node:sqlite';
import {readFileSync, readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import type {D1Database, R2Bucket} from '@cloudflare/workers-types';
import {handleCloudLibrary, type CloudLibraryEnv} from '../server/cloud-library';
import {db} from '../src/core/db';
import {
  listCloudBooks,
  refreshCloudCatalog,
  readCachedCloudCatalog,
  clearCachedCloudCatalog,
  type CloudBook,
} from '../src/features/sync-cloud/services/cloud-client';

const origin = 'https://example.test';
const token = 'b'.repeat(64);
const authHash = `pbkdf2-sha256:600000:${'a'.repeat(32)}:${'a'.repeat(64)}`;
const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

function setupServer(options: {includeCatalogMeta?: boolean; publicLibrary?: string} = {}) {
  const sqlite = new DatabaseSync(':memory:');
  databases.push(sqlite);
  sqlite.exec(readFileSync(new URL('../migrations/0001_auth.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../migrations/0002_cloud_library.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../migrations/0003_cloud_book_deletions.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../migrations/0004_cloud_book_albums.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../migrations/0005_cloud_originals.sql', import.meta.url), 'utf8'));

  const includeCatalogMeta = options.includeCatalogMeta ?? true;
  if (includeCatalogMeta) {
    const migrations = new URL('../migrations/', import.meta.url);
    for (const file of readdirSync(migrations).filter(f => f.endsWith('.sql') && Number(f.slice(0, 4)) > 5).sort()) {
      sqlite.exec(readFileSync(new URL(file, migrations), 'utf8'));
    }
  }

  sqlite.prepare('INSERT INTO sessions VALUES (?, ?)').run(digest(token), Date.now() + 60_000);

  const d1 = {
    prepare(sql: string) {
      let bindings: SQLInputValue[] = [];
      return {
        bind(...args: SQLInputValue[]) { bindings = args; return this; },
        async first() { return sqlite.prepare(sql).get(...bindings) ?? null; },
        async all() { return {success: true, results: sqlite.prepare(sql).all(...bindings)}; },
        async run() { const result = sqlite.prepare(sql).run(...bindings); return {success: true, meta: {changes: Number(result.changes)}}; },
      };
    }
  };

  const bucket = {
    put: vi.fn(),
    head: vi.fn(),
    get: vi.fn(),
    delete: vi.fn(),
  };

  const env: CloudLibraryEnv = {
    DB: d1 as unknown as D1Database,
    AUTH_PASSWORD_HASH: authHash,
    LIBRARY_BUCKET: bucket as unknown as R2Bucket,
    SHARED_STATE_ENABLED: '0',
    ...(options.publicLibrary !== undefined ? {PUBLIC_LIBRARY: options.publicLibrary} : {}),
  };

  const request = (path = '/api/cloud/books', init: RequestInit = {}) => {
    const headers = new Headers({Cookie: `__Host-session=${token}`});
    new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    return new Request(origin + path, {...init, headers});
  };

  const run = (req: Request) => handleCloudLibrary(req, env);

  return {sqlite, env, bucket, request, run};
}

describe('Server catalog revision (handleCloudLibrary)', () => {
  it('returns revision on first page and handles ?rev conditional checks correctly', async () => {
    const s = setupServer();
    // Seed one ready book
    const bookId = '00000000-0000-4000-8000-000000000001';
    s.sqlite.prepare(`
      INSERT INTO cloud_books (id, title, sha256, bytes, state, object_key, updated_at, album)
      VALUES (?, 'Book 1', ?, 100, 'ready', 'books/v1/1.json', 1000, '')
    `).run(bookId, 'a'.repeat(64));

    // Current revision after ready insert should be 2 (initial was 1)
    const revRow = s.sqlite.prepare('SELECT revision FROM catalog_meta WHERE id = 1').get() as {revision: number};
    expect(revRow.revision).toBe(2);

    // 1. First page without ?rev returns books and revision
    const res1 = await s.run(s.request('/api/cloud/books'));
    expect(res1.status).toBe(200);
    const data1 = await res1.json() as {books: unknown[]; revision?: number; unchanged?: boolean};
    expect(data1.revision).toBe(2);
    expect(data1.books).toHaveLength(1);
    expect(data1.unchanged).toBeUndefined();

    // 2. Matching ?rev=2 returns {unchanged: true, revision: 2} without query list
    const res2 = await s.run(s.request('/api/cloud/books?rev=2'));
    expect(res2.status).toBe(200);
    const data2 = await res2.json() as {books?: unknown[]; revision: number; unchanged?: boolean};
    expect(data2).toEqual({unchanged: true, revision: 2});

    // 3. Stale ?rev=1 returns full books and current revision: 2
    const res3 = await s.run(s.request('/api/cloud/books?rev=1'));
    expect(res3.status).toBe(200);
    const data3 = await res3.json() as {books: unknown[]; revision: number; unchanged?: boolean};
    expect(data3.revision).toBe(2);
    expect(data3.books).toHaveLength(1);
    expect(data3.unchanged).toBeUndefined();

    // 4. Invalid ?rev string (e.g. letters or negative) is ignored, returns full catalog
    const res4 = await s.run(s.request('/api/cloud/books?rev=invalid'));
    expect(res4.status).toBe(200);
    const data4 = await res4.json() as {books: unknown[]; revision: number; unchanged?: boolean};
    expect(data4.revision).toBe(2);
    expect(data4.books).toHaveLength(1);

    // 5. ?features=1 with matching ?rev=2 still returns full catalog with features
    const res5 = await s.run(s.request('/api/cloud/books?rev=2&features=1'));
    expect(res5.status).toBe(200);
    const data5 = await res5.json() as {books: unknown[]; revision: number; features?: unknown; unchanged?: boolean};
    expect(data5.revision).toBe(2);
    expect(data5.books).toHaveLength(1);
    expect(data5.features).toBeDefined();
    expect(data5.unchanged).toBeUndefined();

    // 6. Pagination cursor page does not include revision
    const resCursor = await s.run(s.request(`/api/cloud/books?cursor=${bookId}`));
    expect(resCursor.status).toBe(200);
    const dataCursor = await resCursor.json() as {books: unknown[]; revision?: number};
    expect(dataCursor.revision).toBeUndefined();
  });

  it('falls back gracefully when catalog_meta table does not exist', async () => {
    // Setup server without migrations > 0005 (so no catalog_meta)
    const s = setupServer({includeCatalogMeta: false});
    const bookId = '00000000-0000-4000-8000-000000000001';
    s.sqlite.prepare(`
      INSERT INTO cloud_books (id, title, sha256, bytes, state, object_key, updated_at, album)
      VALUES (?, 'Book 1', ?, 100, 'ready', 'books/v1/1.json', 1000, '')
    `).run(bookId, 'a'.repeat(64));

    // Request with ?rev=1 without table: does not throw, serves legacy response without revision
    const res = await s.run(s.request('/api/cloud/books?rev=1'));
    expect(res.status).toBe(200);
    const data = await res.json() as {books: unknown[]; revision?: number; unchanged?: boolean};
    expect(data.books).toHaveLength(1);
    expect(data.revision).toBeUndefined();
    expect(data.unchanged).toBeUndefined();
  });

  it('server sets X-Library-Access header consistently on both unchanged and full responses', async () => {
    const bookId = '00000000-0000-4000-8000-000000000001';

    // 1. PUBLIC_LIBRARY = '1' (Public mode) -> anonymous unauthenticated request with matching rev gets 200 {unchanged: true} and X-Library-Access: public
    const sPublic = setupServer({publicLibrary: '1'});
    sPublic.sqlite.prepare(`
      INSERT INTO cloud_books (id, title, sha256, bytes, state, object_key, updated_at, album)
      VALUES (?, 'Book 1', ?, 100, 'ready', 'books/v1/1.json', 1000, '')
    `).run(bookId, 'a'.repeat(64));

    // Current rev is 2. Unchanged branch on public library with matching rev=2 without auth
    const reqUnchangedPublic = new Request(origin + '/api/cloud/books?rev=2');
    const resUnchangedPublic = await sPublic.run(reqUnchangedPublic);
    expect(resUnchangedPublic.status).toBe(200);
    expect(await resUnchangedPublic.json()).toEqual({unchanged: true, revision: 2});
    expect(resUnchangedPublic.headers.get('X-Library-Access')).toBe('public');

    // Full catalog branch on public library without rev
    const reqFullPublic = new Request(origin + '/api/cloud/books');
    const resFullPublic = await sPublic.run(reqFullPublic);
    expect(resFullPublic.status).toBe(200);
    expect(resFullPublic.headers.get('X-Library-Access')).toBe('public');

    // 2. Private mode -> authenticated with session cookie or token gets 200 {unchanged: true} WITHOUT 'public' header
    const sPrivate = setupServer({publicLibrary: '0'});
    sPrivate.sqlite.prepare(`
      INSERT INTO cloud_books (id, title, sha256, bytes, state, object_key, updated_at, album)
      VALUES (?, 'Book 1', ?, 100, 'ready', 'books/v1/1.json', 1000, '')
    `).run(bookId, 'a'.repeat(64));

    // Unchanged branch with authenticated session
    const resUnchangedPrivate = await sPrivate.run(sPrivate.request('/api/cloud/books?rev=2'));
    expect(resUnchangedPrivate.status).toBe(200);
    expect(await resUnchangedPrivate.json()).toEqual({unchanged: true, revision: 2});
    expect(resUnchangedPrivate.headers.get('X-Library-Access')).toBeNull();

    // Full catalog branch with authenticated session
    const resFullPrivate = await sPrivate.run(sPrivate.request('/api/cloud/books'));
    expect(resFullPrivate.status).toBe(200);
    expect(resFullPrivate.headers.get('X-Library-Access')).toBeNull();

    // Unauthenticated request in private mode fails with 401
    const resUnauth = await sPrivate.run(new Request(origin + '/api/cloud/books?rev=2'));
    expect(resUnauth.status).toBe(401);
  });
});

describe('Client refreshCloudCatalog with catalog revision cache', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    vi.stubGlobal('location', {origin: 'https://example.test'});
    vi.stubGlobal('navigator', {storage: {estimate: async () => ({})}});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('persists revision in IndexedDB cache on full fetch and reuses cached books on unchanged response', async () => {
    const book1: CloudBook = {
      id: '00000000-0000-4000-8000-000000000001',
      title: 'Book One',
      sha256: 'a'.repeat(64),
      bytes: 100,
      updatedAt: 1000,
    };
    const book2: CloudBook = {
      id: '00000000-0000-4000-8000-000000000002',
      title: 'Book Two',
      sha256: 'b'.repeat(64),
      bytes: 200,
      updatedAt: 2000,
    };

    let serverRevision = 5;
    const requestsMade: string[] = [];

    vi.stubGlobal('fetch', vi.fn(async (path: string) => {
      requestsMade.push(path);
      if (path === '/api/cloud/device') {
        return Response.json({deviceToken: 'device-token-123'});
      }
      if (path === '/api/cloud/deletions') {
        return Response.json({ids: [], cursor: null});
      }
      if (path.startsWith('/api/cloud/books')) {
        const url = new URL(path, 'https://example.test');
        const rev = url.searchParams.get('rev');
        if (rev === String(serverRevision)) {
          return new Response(JSON.stringify({unchanged: true, revision: serverRevision}), {
            status: 200,
            headers: {'Content-Type': 'application/json', 'X-Library-Access': 'public'},
          });
        }
        return new Response(JSON.stringify({books: [book1, book2], cursor: null, revision: serverRevision}), {
          status: 200,
          headers: {'Content-Type': 'application/json', 'X-Library-Access': 'public'},
        });
      }
      return Response.json({error: 'not_found'}, {status: 404});
    }));

    // 1. First refresh: no cache exists, fetches full catalog
    const result1 = await refreshCloudCatalog();
    expect(result1.books).toEqual([book1, book2]);
    expect(result1.publicAccess).toBe(true);

    // Verify cache has been written with revision
    const cachedEntry = (await db.settings.get('cloud-public-catalog:v1:https://example.test'))?.value as {
      books: CloudBook[];
      publicAccess: boolean;
      revision: number;
    };
    expect(cachedEntry).toBeDefined();
    expect(cachedEntry.revision).toBe(5);
    expect(cachedEntry.books).toHaveLength(2);

    // readCachedCloudCatalog should also read it
    const quickCache = await readCachedCloudCatalog();
    expect(quickCache).toEqual([book1, book2]);

    // Check request made during first fetch: called books without ?rev (or rev=undefined)
    const booksCall1 = requestsMade.find(r => r.startsWith('/api/cloud/books'));
    expect(booksCall1).toBe('/api/cloud/books');

    // 2. Second refresh: has cached revision=5, sends /api/cloud/books?rev=5 and DOES NOT fetch deletions
    requestsMade.length = 0;
    const result2 = await refreshCloudCatalog();
    expect(result2.books).toEqual([book1, book2]);
    expect(result2.publicAccess).toBe(true);

    const booksCall2 = requestsMade.find(r => r.startsWith('/api/cloud/books'));
    expect(booksCall2).toBe('/api/cloud/books?rev=5');
    // Crucial: unchanged branch must NEVER request deletions (goal: 1 single row read)
    expect(requestsMade).not.toContain('/api/cloud/deletions');

    // 3. When deletions or changes happen on server, server revision bumps (e.g. 6), so server returns new catalog + deletions are fetched
    serverRevision = 6;
    requestsMade.length = 0;
    vi.stubGlobal('fetch', vi.fn(async (path: string) => {
      requestsMade.push(path);
      if (path === '/api/cloud/device') return Response.json({deviceToken: 'device-token-123'});
      if (path === '/api/cloud/deletions') {
        return Response.json({ids: [book1.id], cursor: null});
      }
      if (path.startsWith('/api/cloud/books')) {
        return new Response(JSON.stringify({books: [book2], cursor: null, revision: serverRevision}), {
          status: 200,
          headers: {'Content-Type': 'application/json', 'X-Library-Access': 'public'},
        });
      }
      return Response.json({error: 'not_found'}, {status: 404});
    }));

    const result3 = await refreshCloudCatalog();
    expect(result3.books).toEqual([book2]);
    expect(requestsMade).toContain('/api/cloud/deletions');

    // 4. clearCachedCloudCatalog clears the cache
    await clearCachedCloudCatalog();
    expect(await readCachedCloudCatalog()).toBeUndefined();
    expect(await db.settings.get('cloud-public-catalog:v1:https://example.test')).toBeUndefined();
  });

  it('handles public->private transition when server returns unchanged: discards cache, fetches full private catalog once, evicts public cache, does not repeat', async () => {
    const bookPublic: CloudBook = {
      id: '00000000-0000-4000-8000-000000000001',
      title: 'Public Book',
      sha256: 'a'.repeat(64),
      bytes: 100,
      updatedAt: 1000,
    };
    const bookPrivate: CloudBook = {
      id: '00000000-0000-4000-8000-000000000002',
      title: 'Private Book',
      sha256: 'b'.repeat(64),
      bytes: 200,
      updatedAt: 2000,
    };

    // Pre-seed cache as public with revision 10
    await db.settings.put({
      key: 'cloud-public-catalog:v1:https://example.test',
      value: {
        books: [bookPublic],
        publicAccess: true,
        revision: 10,
      },
    });

    const requestsMade: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (path: string) => {
      requestsMade.push(path);
      if (path === '/api/cloud/device') return Response.json({deviceToken: 'device-token-123'});
      if (path === '/api/cloud/deletions') return Response.json({ids: [], cursor: null});
      if (path.startsWith('/api/cloud/books')) {
        const url = new URL(path, 'https://example.test');
        const rev = url.searchParams.get('rev');
        if (rev === '10') {
          // Unchanged response in private mode (no X-Library-Access: public)
          return new Response(JSON.stringify({unchanged: true, revision: 10}), {
            status: 200,
            headers: {'Content-Type': 'application/json'},
          });
        }
        // Full catalog fetch without rev in private mode
        expect(await db.settings.get('cloud-public-catalog:v1:https://example.test')).toBeUndefined();
        return new Response(JSON.stringify({books: [bookPrivate], cursor: null, revision: 10}), {
          status: 200,
          headers: {'Content-Type': 'application/json'},
        });
      }
      return Response.json({error: 'not_found'}, {status: 404});
    }));

    // First refresh: switches from public to private
    const result1 = await refreshCloudCatalog();
    expect(result1.publicAccess).toBe(false);
    // MUST NOT return cached bookPublic! Must return full private catalog
    expect(result1.books).toEqual([bookPrivate]);

    // Verify requests made: 1) books?rev=10, 2) books (full reload without rev), 3) deletions
    expect(requestsMade.filter(r => r.startsWith('/api/cloud/books'))).toEqual([
      '/api/cloud/books?rev=10',
      '/api/cloud/books',
    ]);
    expect(requestsMade).toContain('/api/cloud/deletions');

    // Public cache in IndexedDB must be evicted (not stored for private mode)
    expect(await db.settings.get('cloud-public-catalog:v1:https://example.test')).toBeUndefined();

    // Second refresh: cache was evicted, so client simply performs a standard full fetch without cached rev
    requestsMade.length = 0;
    const result2 = await refreshCloudCatalog();
    expect(result2.publicAccess).toBe(false);
    expect(result2.books).toEqual([bookPrivate]);
    // Does not call books?rev=10 because cache is gone; fetches books without rev directly
    expect(requestsMade.filter(r => r.startsWith('/api/cloud/books'))).toEqual(['/api/cloud/books']);
  });

  it('handles private->public transition when server returns unchanged: discards cache, fetches full public catalog once, saves cache, does not repeat', async () => {
    const bookPrivate: CloudBook = {
      id: '00000000-0000-4000-8000-000000000002',
      title: 'Private Book',
      sha256: 'b'.repeat(64),
      bytes: 200,
      updatedAt: 2000,
    };
    const bookPublic: CloudBook = {
      id: '00000000-0000-4000-8000-000000000001',
      title: 'Public Book',
      sha256: 'a'.repeat(64),
      bytes: 100,
      updatedAt: 1000,
    };

    // Pre-seed cache with publicAccess: false and revision 10
    await db.settings.put({
      key: 'cloud-public-catalog:v1:https://example.test',
      value: {
        books: [bookPrivate],
        publicAccess: false,
        revision: 10,
      },
    });

    const requestsMade: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (path: string) => {
      requestsMade.push(path);
      if (path === '/api/cloud/device') return Response.json({deviceToken: 'device-token-123'});
      if (path === '/api/cloud/deletions') return Response.json({ids: [], cursor: null});
      if (path.startsWith('/api/cloud/books')) {
        const url = new URL(path, 'https://example.test');
        const rev = url.searchParams.get('rev');
        if (rev === '10') {
          // Server is in public mode, returns unchanged
          return new Response(JSON.stringify({unchanged: true, revision: 10}), {
            status: 200,
            headers: {'Content-Type': 'application/json', 'X-Library-Access': 'public'},
          });
        }
        // Full catalog fetch without rev in public mode
        return new Response(JSON.stringify({books: [bookPublic], cursor: null, revision: 10}), {
          status: 200,
          headers: {'Content-Type': 'application/json', 'X-Library-Access': 'public'},
        });
      }
      return Response.json({error: 'not_found'}, {status: 404});
    }));

    // First refresh: transitions from private to public
    const result1 = await refreshCloudCatalog();
    expect(result1.publicAccess).toBe(true);
    // MUST NOT return cached bookPrivate! Must return full public catalog
    expect(result1.books).toEqual([bookPublic]);

    // Check that public cache is now updated and saved in IndexedDB
    const savedCache = (await db.settings.get('cloud-public-catalog:v1:https://example.test'))?.value as {
      books: CloudBook[];
      publicAccess: boolean;
      revision: number;
    };
    expect(savedCache).toBeDefined();
    expect(savedCache.publicAccess).toBe(true);
    expect(savedCache.books).toEqual([bookPublic]);
    expect(savedCache.revision).toBe(10);

    // Second refresh: now cached.publicAccess === true matches catalog.publicAccess === true
    // Server returns unchanged, client reuses cache without full refetch!
    requestsMade.length = 0;
    const result2 = await refreshCloudCatalog();
    expect(result2.publicAccess).toBe(true);
    expect(result2.books).toEqual([bookPublic]);
    // Single request to books?rev=10, no deletions, no full reload!
    expect(requestsMade.filter(r => r.startsWith('/api/cloud/books'))).toEqual(['/api/cloud/books?rev=10']);
    expect(requestsMade).not.toContain('/api/cloud/deletions');
  });

  it('fails safely without corrupting cache or exposing deleted books when deletions request fails during catalog change', async () => {
    const originalBook: CloudBook = {
      id: '00000000-0000-4000-8000-000000000001',
      title: 'Original Cached Book',
      sha256: 'a'.repeat(64),
      bytes: 100,
      updatedAt: 1000,
    };
    const incomingBook: CloudBook = {
      id: '00000000-0000-4000-8000-000000000002',
      title: 'Incoming Book (Might be deleted)',
      sha256: 'b'.repeat(64),
      bytes: 200,
      updatedAt: 2000,
    };

    // Pre-populate IndexedDB cache with revision 10
    await db.settings.put({
      key: 'cloud-public-catalog:v1:https://example.test',
      value: {
        books: [originalBook],
        publicAccess: true,
        revision: 10,
      },
    });

    // Server has revision 11 (catalog changed)
    // /api/cloud/books succeeds with incomingBook
    // /api/cloud/deletions fails with 500
    vi.stubGlobal('fetch', vi.fn(async (path: string) => {
      if (path === '/api/cloud/device') return Response.json({deviceToken: 'device-token-123'});
      if (path.startsWith('/api/cloud/books')) {
        return new Response(JSON.stringify({books: [incomingBook], cursor: null, revision: 11}), {
          status: 200,
          headers: {'Content-Type': 'application/json', 'X-Library-Access': 'public'},
        });
      }
      if (path.startsWith('/api/cloud/deletions')) {
        return new Response(JSON.stringify({error: 'deletions_temporary_down'}), {status: 500});
      }
      return Response.json({error: 'not_found'}, {status: 404});
    }));

    const onDeletionsError=vi.fn();
    await expect(refreshCloudCatalog(undefined,onDeletionsError)).rejects.toThrow();
    expect(onDeletionsError).toHaveBeenCalledWith(new Set([incomingBook.id]));

    // The existing cache must remain completely untouched (not overwritten by unfiltered incomingBook)
    const preservedCache = (await db.settings.get('cloud-public-catalog:v1:https://example.test'))?.value as {
      books: CloudBook[];
      publicAccess: boolean;
      revision: number;
    };
    expect(preservedCache).toBeDefined();
    expect(preservedCache.revision).toBe(10);
    expect(preservedCache.books).toEqual([originalBook]);
  });

  it('fails safely and preserves existing cache when catalog request fails on cached client', async () => {
    const cachedBook: CloudBook = {
      id: '00000000-0000-4000-8000-000000000001',
      title: 'Safe Cached Book',
      sha256: 'a'.repeat(64),
      bytes: 100,
      updatedAt: 1000,
    };

    // Pre-populate IndexedDB cache with revision 15
    await db.settings.put({
      key: 'cloud-public-catalog:v1:https://example.test',
      value: {
        books: [cachedBook],
        publicAccess: true,
        revision: 15,
      },
    });

    // Mock fetch where /api/cloud/books network fails
    vi.stubGlobal('fetch', vi.fn(async (path: string) => {
      if (path === '/api/cloud/device') return Response.json({deviceToken: 'device-token-123'});
      if (path.startsWith('/api/cloud/books')) {
        return new Response(JSON.stringify({error: 'network_failure'}), {status: 502});
      }
      return Response.json({error: 'not_found'}, {status: 404});
    }));

    await expect(refreshCloudCatalog()).rejects.toThrow();

    // Cache is still preserved and safe
    const preservedCache = (await db.settings.get('cloud-public-catalog:v1:https://example.test'))?.value as {
      books: CloudBook[];
      publicAccess: boolean;
      revision: number;
    };
    expect(preservedCache).toBeDefined();
    expect(preservedCache.revision).toBe(15);
    expect(preservedCache.books).toEqual([cachedBook]);
  });

  it('listCloudBooks requests format metadata so refreshCloudCatalog hits unchanged without a second full scan', async () => {
    const formattedBook: CloudBook = {
      id: '00000000-0000-4000-8000-000000000001',
      title: 'Formatted Book',
      sha256: 'a'.repeat(64),
      bytes: 120,
      updatedAt: 1000,
      format: 'txt',
    };

    const seen: {path: string; formatHeader: string | null}[] = [];
    vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
      const formatHeader = new Headers(init?.headers).get('X-Catalog-Format');
      seen.push({path, formatHeader});
      if (path.startsWith('/api/cloud/books')) {
        const url = new URL(path, 'https://example.test');
        if (url.searchParams.get('rev') === '9' && formatHeader !== 'refresh') {
          return new Response(JSON.stringify({unchanged: true, revision: 9}), {
            status: 200,
            headers: {'Content-Type': 'application/json', 'X-Library-Access': 'public'},
          });
        }
        return new Response(JSON.stringify({books: [formattedBook], cursor: null, revision: 9}), {
          status: 200,
          headers: {'Content-Type': 'application/json', 'X-Library-Access': 'public'},
        });
      }
      return Response.json({error: 'not_found'}, {status: 404});
    }));

    expect(await listCloudBooks()).toEqual([formattedBook]);
    expect(seen).toEqual([{path: '/api/cloud/books', formatHeader: '1'}]);

    seen.length = 0;
    const refreshed = await refreshCloudCatalog();
    expect(refreshed).toEqual({books: [formattedBook], publicAccess: true});
    expect(seen).toEqual([{path: '/api/cloud/books?rev=9', formatHeader: '1'}]);
  });

  it('listCloudBooks does not overwrite formatted cache when a legacy response omits format', async () => {
    const cachedBook: CloudBook = {
      id: '00000000-0000-4000-8000-000000000001',
      title: 'Cached Formatted',
      sha256: 'a'.repeat(64),
      bytes: 120,
      updatedAt: 1000,
      format: 'epub',
    };
    const legacyBook: CloudBook = {
      id: '00000000-0000-4000-8000-000000000002',
      title: 'Legacy Unformatted',
      sha256: 'b'.repeat(64),
      bytes: 140,
      updatedAt: 2000,
    };

    await db.settings.put({
      key: 'cloud-public-catalog:v1:https://example.test',
      value: {books: [cachedBook], publicAccess: true, revision: 4},
    });

    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({books: [legacyBook], cursor: null, revision: 5}), {
      status: 200,
      headers: {'Content-Type': 'application/json', 'X-Library-Access': 'public'},
    })));

    expect(await listCloudBooks()).toEqual([legacyBook]);
    const preserved = (await db.settings.get('cloud-public-catalog:v1:https://example.test'))?.value as {
      books: CloudBook[];
      revision: number;
    };
    expect(preserved.revision).toBe(4);
    expect(preserved.books).toEqual([cachedBook]);
  });
});

describe('Server single-pass catalog format precedence', () => {
  it('resolves epub ref, epub original, txt original, pending/unknown to expected formats', async () => {
    const s = setupServer();
    const ids = [1, 2, 3, 4, 5].map(n => `00000000-0000-4000-8000-00000000000${n}`);
    for (const [index, bookId] of ids.entries()) {
      s.sqlite.prepare(`
        INSERT INTO cloud_books (id, title, sha256, bytes, state, object_key, updated_at, album)
        VALUES (?, ?, ?, 100, 'ready', ?, 1000, '')
      `).run(bookId, `Book ${index + 1}`, 'a'.repeat(64), `books/v1/${bookId}.json`);
    }
    // Book 1: both txt and epub ready -> epub wins
    s.sqlite.prepare(`INSERT INTO cloud_originals(book_id,source_id,descriptor_json,sha256,bytes,object_key,state,updated_at)
      VALUES(?,?,?,?,1,?,'ready',1)`).run(ids[0], 'src-1', JSON.stringify({encoding: 'utf-8'}), 'a'.repeat(64), 'orig-1a');
    s.sqlite.prepare(`INSERT INTO cloud_originals(book_id,source_id,descriptor_json,sha256,bytes,object_key,state,updated_at)
      VALUES(?,?,?,?,1,?,'ready',1)`).run(ids[0], 'src-2', JSON.stringify({encoding: 'epub'}), 'b'.repeat(64), 'orig-1b');
    // Book 2: txt ready only -> txt
    s.sqlite.prepare(`INSERT INTO cloud_originals(book_id,source_id,descriptor_json,sha256,bytes,object_key,state,updated_at)
      VALUES(?,?,?,?,1,?,'ready',1)`).run(ids[1], 'src-1', JSON.stringify({encoding: 'gb18030'}), 'c'.repeat(64), 'orig-2');
    // Book 3: shared epub reference -> epub
    s.sqlite.prepare(`INSERT INTO cloud_epub_original_refs(book_id,source_id,owner_book_id,owner_source_id,descriptor_json,updated_at)
      VALUES(?,?,?,?,?,1)`).run(ids[2], 'ref-1', ids[0], 'src-2', JSON.stringify({encoding: 'epub', sharedEpub: true}));
    // Book 4: pending txt only -> null
    s.sqlite.prepare(`INSERT INTO cloud_originals(book_id,source_id,descriptor_json,sha256,bytes,object_key,state,updated_at)
      VALUES(?,?,?,?,1,?,'pending',1)`).run(ids[3], 'src-1', JSON.stringify({encoding: 'utf-8'}), 'd'.repeat(64), 'orig-4');
    // Book 5: no originals -> null

    const res = await s.run(s.request('/api/cloud/books', {headers: {'X-Catalog-Format': '1'}}));
    expect(res.status).toBe(200);
    const body = await res.json() as {books: {id: string; format: 'txt' | 'epub' | null}[]};
    expect(body.books.map(b => [b.id, b.format])).toEqual([
      [ids[0], 'epub'],
      [ids[1], 'txt'],
      [ids[2], 'epub'],
      [ids[3], null],
      [ids[4], null],
    ]);
  });
});
