import 'fake-indexeddb/auto';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync, type SQLInputValue} from 'node:sqlite';
import type {D1Database, R2Bucket} from '@cloudflare/workers-types';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {handleStv17Release, STV17_RELEASE_MANIFEST_KEY} from '../server/stv17-release';
import {handleStv17Sync} from '../server/stv17-sync';
import {db} from '../src/core/db';
import {
  deleteNamePackEntry,
  ensureStv17NamePack,
  readNamePacks,
  STV17_NAME_PACK_ID,
  STV17_NAME_PACK_TITLE,
  upsertNamePackEntries,
} from '../src/features/names-convert/services/name-packs';
import {readStv17Excludes, saveStv17Excludes} from '../src/features/names-convert/services/stv17-excludes';
import {validateSharedRecord} from '../src/features/sync-cloud/services/shared-state-schema';

class SqliteD1Mock {
  native = new DatabaseSync(':memory:');

  constructor() {
    this.native.exec(readFileSync(join(process.cwd(), 'migrations/0010_shared_state.sql'), 'utf8'));
  }

  prepare(sql: string) {
    const stmt = this.native.prepare(sql);
    let args: SQLInputValue[] = [];
    const runQuery = () => {
      const returnsRows = /^\s*SELECT\b|\bRETURNING\b/i.test(sql);
      if (returnsRows) {
        return {success: true, results: stmt.all(...args), meta: {changes: 0}};
      }
      const info = stmt.run(...args);
      return {success: true, results: [] as Record<string, unknown>[], meta: {changes: Number(info.changes)}};
    };
    const prepared = {
      bind: (...values: unknown[]) => {
        args = values as SQLInputValue[];
        return prepared;
      },
      first: async <T = Record<string, unknown>>() => {
        const res = runQuery();
        return (res.results[0] as T | undefined) ?? null;
      },
      all: async <T = Record<string, unknown>>() => {
        const res = runQuery();
        return {success: true, results: res.results as T[], meta: res.meta};
      },
      run: async () => runQuery(),
      execute: () => runQuery(),
    };
    return prepared;
  }

  async batch(statements: Array<{execute: () => {success: boolean; results: unknown[]; meta: {changes: number}}}>) {
    this.native.exec('BEGIN');
    try {
      const results = statements.map(s => s.execute());
      this.native.exec('COMMIT');
      return results;
    } catch (error) {
      this.native.exec('ROLLBACK');
      throw error;
    }
  }
}

function makeMemoryR2(files: Record<string, Uint8Array>): R2Bucket {
  const toStream = (bytes: Uint8Array) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    });
  return {
    async get(key: string) {
      const data = files[key];
      if (!data) return null;
      const digest = new Uint8Array(createHash('sha256').update(data).digest());
      return {
        key,
        size: data.byteLength,
        checksums: {sha256: digest.buffer},
        body: toStream(data),
      };
    },
    async head(key: string) {
      const data = files[key];
      if (!data) return null;
      const digest = new Uint8Array(createHash('sha256').update(data).digest());
      return {
        key,
        size: data.byteLength,
        checksums: {sha256: digest.buffer},
      };
    },
  } as unknown as R2Bucket;
}

describe('STV17 Sync & Release API + Local Shared State', () => {
  let d1: SqliteD1Mock;

  beforeEach(async () => {
    d1 = new SqliteD1Mock();
    const target = new EventTarget();
    const mockWindow = {
      location: {origin: 'https://thu-phong-private.pages.dev'},
      addEventListener: target.addEventListener.bind(target),
      removeEventListener: target.removeEventListener.bind(target),
      dispatchEvent: target.dispatchEvent.bind(target),
      postMessage(data: unknown) {
        target.dispatchEvent(new MessageEvent('message', {data}));
      },
    };
    vi.stubGlobal('window', mockWindow);
    vi.stubGlobal('location', mockWindow.location);
    await db.delete();
    await db.open();
  });

  afterEach(() => {
    d1.native.close();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('handles GET/POST /api/stv17/sync with CAS revisions, concurrent merges, and extension CORS', async () => {
    const extOrigin = 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const env = {
      DB: d1 as unknown as D1Database,
      PUBLIC_LIBRARY: '1',
      SHARED_STATE_ENABLED: '1',
    };

    const preflight = await handleStv17Sync(
      new Request('https://thu-phong-private.pages.dev/api/stv17/sync', {
        method: 'OPTIONS',
        headers: {
          Origin: extOrigin,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Content-Type',
        },
      }),
      env,
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe(extOrigin);

    const initialGet = await handleStv17Sync(
      new Request('https://thu-phong-private.pages.dev/api/stv17/sync', {headers: {Origin: extOrigin}}),
      env,
    );
    expect(initialGet.status).toBe(200);
    expect(initialGet.headers.get('Access-Control-Allow-Origin')).toBe(extOrigin);
    expect(await initialGet.json()).toMatchObject({
      ok: true,
      packId: 'stv17',
      title: 'STV17',
      namedata: '',
      nameRevision: 0,
      excludeDomains: [],
      excludesRevision: 0,
    });

    const upsertRes = await handleStv17Sync(
      new Request('https://thu-phong-private.pages.dev/api/stv17/sync', {
        method: 'POST',
        headers: {Origin: extOrigin, 'Content-Type': 'application/json'},
        body: JSON.stringify({
          action: 'upsertNames',
          namedata: '@张三=Trương Tam\n$李四=Lý Tứ',
          baseNameRevision: 0,
        }),
      }),
      env,
    );
    expect(upsertRes.status).toBe(200);
    const upJson = await upsertRes.json() as {nameRevision: number; namedata: string};
    expect(upJson.nameRevision).toBeGreaterThan(0);
    expect(upJson.namedata).toContain('$张三=Trương Tam');
    expect(upJson.namedata).toContain('$李四=Lý Tứ');

    // Stale replace merges rather than blindly dropping server additions.
    const staleReplace = await handleStv17Sync(
      new Request('https://thu-phong-private.pages.dev/api/stv17/sync', {
        method: 'POST',
        headers: {Origin: extOrigin, 'Content-Type': 'application/json'},
        body: JSON.stringify({
          action: 'replaceNames',
          namedata: '$王五=Vương Ngũ',
          baseNameRevision: 0,
        }),
      }),
      env,
    );
    const mergedJson = await staleReplace.json() as {namedata: string; nameRevision: number};
    expect(mergedJson.namedata).toContain('$张三=Trương Tam');
    expect(mergedJson.namedata).toContain('$王五=Vương Ngũ');

    const excludesRes = await handleStv17Sync(
      new Request('https://thu-phong-private.pages.dev/api/stv17/sync', {
        method: 'POST',
        headers: {Origin: extOrigin, 'Content-Type': 'application/json'},
        body: JSON.stringify({
          action: 'replaceExcludes',
          domains: ['https://www.Pixiv.net/novel', 'example.com', '*.example.com'],
        }),
      }),
      env,
    );
    expect(excludesRes.status).toBe(200);
    expect(await excludesRes.json()).toMatchObject({
      ok: true,
      excludeDomains: ['pixiv.net', 'example.com'],
    });

    // Accidental empty replaceNames / replaceExcludes without allowClear must not wipe non-empty cloud data.
    const emptyNameReplace = await handleStv17Sync(
      new Request('https://thu-phong-private.pages.dev/api/stv17/sync', {
        method: 'POST',
        headers: {Origin: extOrigin, 'Content-Type': 'application/json'},
        body: JSON.stringify({
          action: 'replaceNames',
          namedata: '',
          baseNameRevision: mergedJson.nameRevision,
        }),
      }),
      env,
    );
    expect(emptyNameReplace.status).toBe(200);
    const preservedNames = await emptyNameReplace.json() as {namedata: string};
    expect(preservedNames.namedata).toContain('$张三=Trương Tam');
    expect(preservedNames.namedata).toContain('$王五=Vương Ngũ');

    const emptyExcludesReplace = await handleStv17Sync(
      new Request('https://thu-phong-private.pages.dev/api/stv17/sync', {
        method: 'POST',
        headers: {Origin: extOrigin, 'Content-Type': 'application/json'},
        body: JSON.stringify({
          action: 'replaceExcludes',
          domains: [],
        }),
      }),
      env,
    );
    expect(emptyExcludesReplace.status).toBe(200);
    expect(await emptyExcludesReplace.json()).toMatchObject({
      ok: true,
      excludeDomains: ['pixiv.net', 'example.com'],
    });

    const disabled = await handleStv17Sync(
      new Request('https://thu-phong-private.pages.dev/api/stv17/sync'),
      {...env, SHARED_STATE_ENABLED: 'false'},
    );
    expect(disabled.status).toBe(503);
  });

  it('serves /api/stv17/release manifest and streams verified ZIP with HEAD support', async () => {
    const extOrigin = 'chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5]);
    const sha256 = createHash('sha256').update(zipBytes).digest('hex');
    const objectKey = `app-releases/v1/stv17/${sha256}.zip`;
    const manifestBytes = new TextEncoder().encode(
      JSON.stringify({
        version: 1,
        updatedAt: '2026-11-26T12:00:00Z',
        release: {
          version: '1.8.0',
          buildId: '1.8.0-test',
          bytes: zipBytes.byteLength,
          sha256,
          objectKey,
          notes: 'Bản thử nghiệm',
        },
      }),
    );

    const env = {
      LIBRARY_BUCKET: makeMemoryR2({
        [STV17_RELEASE_MANIFEST_KEY]: manifestBytes,
        [objectKey]: zipBytes,
      }),
      PUBLIC_LIBRARY: '1',
    };

    const emptyEnv = {LIBRARY_BUCKET: makeMemoryR2({}), PUBLIC_LIBRARY: '1'};
    const emptyRes = await handleStv17Release(new Request('https://thu-phong-private.pages.dev/api/stv17/release'), emptyEnv);
    expect(emptyRes.status).toBe(200);
    expect(await emptyRes.json()).toEqual({version: 1, updatedAt: null, release: null});

    const manifestRes = await handleStv17Release(
      new Request('https://thu-phong-private.pages.dev/api/stv17/release', {headers: {Origin: extOrigin}}),
      env,
    );
    expect(manifestRes.status).toBe(200);
    expect(manifestRes.headers.get('Access-Control-Allow-Origin')).toBe(extOrigin);
    expect(await manifestRes.json()).toMatchObject({
      version: 1,
      release: {
        version: '1.8.0',
        sha256,
        downloadPath: `/api/stv17/release/${sha256}`,
      },
    });

    const headRes = await handleStv17Release(
      new Request(`https://thu-phong-private.pages.dev/api/stv17/release/${sha256}`, {method: 'HEAD'}),
      env,
    );
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get('Content-Length')).toBe(String(zipBytes.byteLength));
    expect(headRes.headers.get('X-Content-SHA256')).toBe(sha256);

    const zipRes = await handleStv17Release(
      new Request(`https://thu-phong-private.pages.dev/api/stv17/release/${sha256}`),
      env,
    );
    expect(zipRes.status).toBe(200);
    expect(zipRes.headers.get('Content-Type')).toBe('application/zip');
    expect(new Uint8Array(await zipRes.arrayBuffer())).toEqual(zipBytes);

    const badHashRes = await handleStv17Release(
      new Request('https://thu-phong-private.pages.dev/api/stv17/release/invalid-hash'),
      env,
    );
    expect(badHashRes.status).toBe(400);
  });

  it('manages local STV17 Name pack, excludes persistence, and shared-state schema validation', async () => {
    const events: unknown[] = [];
    const listener = (e: MessageEvent) => events.push(e.data);
    window.addEventListener('message', listener);

    const pack = await ensureStv17NamePack();
    expect(pack.id).toBe(STV17_NAME_PACK_ID);
    expect(pack.title).toBe(STV17_NAME_PACK_TITLE);

    const added = await upsertNamePackEntries(STV17_NAME_PACK_ID, [
      {key: '萧炎', value: 'Tiêu Viêm'},
      {key: '$美杜莎', value: 'Mỹ Đỗ Toa'},
    ]);
    expect(added.added).toBe(2);
    expect((await readNamePacks()).find(p => p.id === STV17_NAME_PACK_ID)?.content).toContain('$萧炎=Tiêu Viêm');

    const afterDelete = await deleteNamePackEntry(STV17_NAME_PACK_ID, '萧炎');
    expect(afterDelete.content).not.toContain('萧炎');
    expect(afterDelete.content).toContain('$美杜莎=Mỹ Đỗ Toa');

    const excludes = await saveStv17Excludes('https://www.pixiv.net/\nB.example.com:8080\nb.example.com');
    expect(excludes.domains).toEqual(['pixiv.net', 'b.example.com']);
    expect((await readStv17Excludes()).domains).toEqual(['pixiv.net', 'b.example.com']);

    expect(
      validateSharedRecord({
        kind: 'stv17-excludes',
        key: '',
        value: {domains: ['pixiv.net'], updatedAt: 10},
      }),
    ).toBeTruthy();
    expect(
      validateSharedRecord({
        kind: 'book-source',
        bookId: 'book-1',
        key: '',
        value: {url: 'https://ixdzs8.com/read/603821/', updatedAt: 10},
      }),
    ).toBeTruthy();

    window.removeEventListener('message', listener);
  });
});
