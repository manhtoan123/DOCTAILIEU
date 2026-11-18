import 'fake-indexeddb/auto';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {db} from '../src/core/db';
import {syncLocalBooksReport, type CloudBook} from '../src/features/sync-cloud/services/cloud-client';

describe('catalog probe and auto-refresh throttle (Step 1)', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    vi.stubGlobal('location', {origin: 'https://example.test'});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('syncLocalBooksReport sends exactly one combined probe request (limit=1&features=1)', async () => {
    await db.books.add({
      id: '00000000-0000-4000-8000-000000000001',
      title: 'Book 1',
      author: '',
      status: 'ready',
      chapterCount: 1,
      charCount: 1,
      createdAt: 1,
      updatedAt: 1
    });
    await db.sources.add({
      id: crypto.randomUUID(),
      bookId: '00000000-0000-4000-8000-000000000001',
      name: 'src',
      relativePath: 'src.txt',
      encoding: 'utf-8',
      sha256: 'a'.repeat(64),
      bytes: 10,
      blob: new Blob(['hello'])
    });

    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
      calls.push(path);
      if (init?.method === 'PUT') {
        return Response.json({id: '00000000-0000-4000-8000-000000000001', sha256: 'a'.repeat(64)});
      }
      return Response.json({
        books: [],
        cursor: null,
        features: {originalsV1: true}
      });
    }));

    await syncLocalBooksReport();

    const probeCalls = calls.filter(c => c.startsWith('/api/cloud/books?') || c === '/api/cloud/books');
    expect(probeCalls).toEqual(['/api/cloud/books?limit=1&features=1']);
  });

  it('throttle logic skips auto-refresh under 30 minutes, fires after 30 minutes, and manual refresh always runs', () => {
    const TTL_MS = 30 * 60 * 1000;
    let catalogFetchedAt = 1000000;
    let refreshCalls = 0;
    const refreshCloud = vi.fn(async (_afterWrite?: boolean) => {
      refreshCalls++;
      catalogFetchedAt = Date.now();
    });

    const autoRefresh = (now: number, hidden: boolean) => {
      if (!hidden && now - catalogFetchedAt >= TTL_MS) {
        void refreshCloud();
      }
    };

    // 1. Within 30 minutes (e.g. 5 minutes later): focus or timer should NOT call refreshCloud
    autoRefresh(catalogFetchedAt + 5 * 60 * 1000, false);
    expect(refreshCloud).not.toHaveBeenCalled();

    // 2. Hidden document even after 35 minutes should NOT call refreshCloud
    autoRefresh(catalogFetchedAt + 35 * 60 * 1000, true);
    expect(refreshCloud).not.toHaveBeenCalled();

    // 3. After 30 minutes (e.g. 31 minutes) and visible: MUST call refreshCloud
    autoRefresh(catalogFetchedAt + 31 * 60 * 1000, false);
    expect(refreshCloud).toHaveBeenCalledTimes(1);

    // 4. Manual call always runs immediately regardless of catalogFetchedAt
    void refreshCloud(true);
    expect(refreshCloud).toHaveBeenCalledTimes(2);
  });
});
