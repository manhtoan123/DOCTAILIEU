import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
vi.mock('../src/features/sync-cloud/services/cloud-device', () => ({getCloudDeviceToken: async () => undefined}));
import type {D1Database} from '@cloudflare/workers-types';
import {handleAiLogs, AI_LOG_LIMIT, AI_LOG_RETENTION_DAYS} from '../server/ai-log';
import type {CloudDeviceEnv} from '../server/cloud-device-auth';

describe('3.1 AI Log Capabilities server (handleAiLogs)', () => {
  it('serves capabilities=1 without touching D1 and falls back to full query without parameter', async () => {
    let prepareCount = 0;
    const preparedSqls: string[] = [];

    const mockDb = {
      prepare(sql: string) {
        prepareCount++;
        preparedSqls.push(sql);
        return {
          bind(..._args: unknown[]) { return this; },
          async all() { return {results: []}; },
          async first() { return null; },
          async run() { return {meta: {changes: 0}}; },
        };
      }
    };

    const env: CloudDeviceEnv = {
      DB: mockDb as unknown as D1Database,
      PUBLIC_LIBRARY: '1',
      AUTH_PASSWORD_HASH: '',
    };

    // 1. Request with ?capabilities=1
    const reqCap = new Request('https://example.test/api/ai/logs?capabilities=1', {
      headers: {Origin: 'https://example.test'},
    });
    const resCap = await handleAiLogs(reqCap, env);
    expect(resCap.status).toBe(200);

    const bodyCap = await resCap.json() as Record<string, unknown>;
    expect(bodyCap.schemaVersions).toEqual([1, 2]);
    expect(bodyCap.rows).toEqual([]);
    expect(bodyCap).toMatchObject({limit:AI_LOG_LIMIT,pageSize:0});
    expect(bodyCap.retentionDays).toBe(AI_LOG_RETENTION_DAYS);
    expect(typeof bodyCap.serverNow).toBe('number');

    // CRUCIAL: 0 SQL queries executed on D1 for ai_log
    expect(prepareCount).toBe(0);
    expect(preparedSqls).toHaveLength(0);

    // 2. Request without capabilities parameter runs legacy query
    const reqFull = new Request('https://example.test/api/ai/logs', {
      headers: {Origin: 'https://example.test'},
    });
    const resFull = await handleAiLogs(reqFull, env);
    expect(resFull.status).toBe(200);

    expect(prepareCount).toBe(1);
    expect(preparedSqls[0]).toContain('SELECT event FROM ai_log');
  });
});

describe('3.1 AI Log Capabilities client (probe)', () => {
  beforeEach(() => {
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('navigator', {onLine: true});
    vi.stubGlobal('localStorage', {
      getItem: () => '[]',
      setItem: () => {},
      removeItem: () => {},
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('calls /api/ai/logs?capabilities=1, updates capabilities, and does not probe again once successful', async () => {
    const fetchCalls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      fetchCalls.push(url);
      return Response.json({
        schemaVersions: [1, 2],
        rows: [],
        serverNow: Date.now(),
        limit: 5000,
        retentionDays: 30,
      });
    }));

    const client = await import('../src/features/ai/services/ai-log-client');
    client.resetAiLogProbedForTesting();

    // 1. First probe via initializeAiLogOutbox
    client.initializeAiLogOutbox();
    await vi.waitFor(() => expect(fetchCalls).toHaveLength(1));
    expect(fetchCalls[0]).toBe('/api/ai/logs?capabilities=1');
    expect(client.supportsAiLogV2()).toBe(true);

    // 2. Subsequent calls or online events should NOT trigger another fetch
    window.dispatchEvent(new Event('online'));
    client.initializeAiLogOutbox();
    await new Promise(r => setTimeout(r, 50));
    expect(fetchCalls).toHaveLength(1);
  });

  it('retries probe on next trigger if initial fetch failed', async () => {
    let callCount = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      callCount++;
      if (callCount === 1) {
        return Response.json({error: 'network'}, {status: 500});
      }
      return Response.json({schemaVersions: [1, 2]});
    }));

    const client = await import('../src/features/ai/services/ai-log-client');
    client.resetAiLogProbedForTesting();

    // 1. Initial attempt fails
    client.initializeAiLogOutbox();
    await vi.waitFor(() => expect(callCount).toBe(1));
    expect(client.supportsAiLogV2()).toBe(false);

    // 2. Next trigger (e.g. online) attempts probe again because it previously failed
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(callCount).toBe(2));
    expect(client.supportsAiLogV2()).toBe(true);
  });
});
