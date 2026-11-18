import {afterEach, describe, expect, it} from 'vitest';
import {DatabaseSync, type SQLInputValue} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import type {D1Database} from '@cloudflare/workers-types';
import {handleAiLogs} from '../server/ai-log';
import type {CloudDeviceEnv} from '../server/cloud-device-auth';
import type {AiLogResponse} from '../src/shared/types/ai-log';

const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

function setupPaginationDb() {
  const sqlite = new DatabaseSync(':memory:');
  databases.push(sqlite);
  sqlite.exec(readFileSync(new URL('../migrations/0016_ai_log.sql', import.meta.url), 'utf8'));

  const executedSqls: string[] = [];
  const d1 = {
    prepare(sql: string) {
      executedSqls.push(sql);
      let bindings: SQLInputValue[] = [];
      return {
        bind(...args: SQLInputValue[]) { bindings = args; return this; },
        async first() { return sqlite.prepare(sql).get(...bindings) ?? null; },
        async all() { return {success: true, results: sqlite.prepare(sql).all(...bindings)}; },
        async run() { const result = sqlite.prepare(sql).run(...bindings); return {success: true, meta: {changes: Number(result.changes)}}; },
      };
    }
  };

  const env: CloudDeviceEnv = {
    DB: d1 as unknown as D1Database,
    PUBLIC_LIBRARY: '1',
    AUTH_PASSWORD_HASH: '',
  };

  return {sqlite, env, executedSqls};
}

describe('3.2 AI Log Keyset Pagination (handleAiLogs)', () => {
  it('paginates correctly across identical started_at timestamps without duplicates or omissions and rejects invalid cursor', async () => {
    const {sqlite, env, executedSqls} = setupPaginationDb();
    const now = Date.now();

    // Insert 120 total events:
    // Rows 1..40: distinct started_at
    // Rows 41..70: IDENTICAL started_at = sameTick
    // Rows 71..120: distinct older started_at
    const sameTick = now - 50_000;
    const allInsertedIds: string[] = [];

    const insertStmt = sqlite.prepare(`
      INSERT INTO ai_log (id, kind, started_at, updated_at, received_at, status, attempts, event)
      VALUES (?, 'chapter', ?, ?, ?, 'success', 1, ?)
    `);

    for (let i = 0; i < 120; i++) {
      const id = `chapter:00000000-0000-4000-8000-${i.toString(16).padStart(12, '0')}`;
      allInsertedIds.push(id);
      let startedAt: number;
      if (i < 40) {
        startedAt = now - (i * 1000);
      } else if (i < 70) {
        startedAt = sameTick;
      } else {
        startedAt = sameTick - ((i - 69) * 1000);
      }
      const eventJson = JSON.stringify({
        id,
        kind: 'chapter',
        startedAt,
        updatedAt: startedAt + 10,
        durationMs: 10,
        status: 'success',
        model: 'gemini-2.5-flash',
        sourceChars: 100,
        attempts: 1,
      });
      insertStmt.run(id, startedAt, startedAt + 10, startedAt + 10, eventJson);
    }

    // 1. Page 1: default limit 50 rows
    const req1 = new Request('https://example.test/api/ai/logs', {headers: {Origin: 'https://example.test'}});
    const res1 = await handleAiLogs(req1, env);
    expect(res1.status).toBe(200);
    const data1 = await res1.json() as AiLogResponse;
    expect(data1.rows).toHaveLength(50);
    expect(data1.limit).toBe(50);
    expect(typeof data1.cursor).toBe('string');
    expect(data1.cursor).toBeTruthy();

    // 2. Page 2: with cursor from page 1 -> next 50 rows
    const req2 = new Request(`https://example.test/api/ai/logs?cursor=${encodeURIComponent(data1.cursor!)}`, {headers: {Origin: 'https://example.test'}});
    const res2 = await handleAiLogs(req2, env);
    expect(res2.status).toBe(200);
    const data2 = await res2.json() as AiLogResponse;
    expect(data2.rows).toHaveLength(50);
    expect(data2.cursor).toBeTruthy();

    // 3. Page 3: with cursor from page 2 -> remaining 20 rows
    const req3 = new Request(`https://example.test/api/ai/logs?cursor=${encodeURIComponent(data2.cursor!)}`, {headers: {Origin: 'https://example.test'}});
    const res3 = await handleAiLogs(req3, env);
    expect(res3.status).toBe(200);
    const data3 = await res3.json() as AiLogResponse;
    expect(data3.rows).toHaveLength(20);
    expect(data3.cursor).toBeNull(); // No more pages

    // CRITICAL: Ensure NO DUPLICATES and NO OMISSIONS across pages
    const gatheredIds = [
      ...data1.rows.map(r => r.id),
      ...data2.rows.map(r => r.id),
      ...data3.rows.map(r => r.id),
    ];
    expect(gatheredIds).toHaveLength(120);
    const uniqueIds = new Set(gatheredIds);
    expect(uniqueIds.size).toBe(120);
    expect(gatheredIds.sort()).toEqual(allInsertedIds.sort());

    // 4. Invalid cursor returns 400 invalid_cursor
    for (const badCursor of ['invalid', 'abc_123', '-10_abc', '12345', '12345_']) {
      const badReq = new Request(`https://example.test/api/ai/logs?cursor=${encodeURIComponent(badCursor)}`, {headers: {Origin: 'https://example.test'}});
      const badRes = await handleAiLogs(badReq, env);
      expect(badRes.status).toBe(400);
      expect(await badRes.json()).toEqual({error: 'invalid_cursor'});
    }

    // 5. Invalid limit returns 400 invalid_limit
    for (const badLimit of ['0', '501', '-5', 'abc', '10.5']) {
      const badReq = new Request(`https://example.test/api/ai/logs?limit=${encodeURIComponent(badLimit)}`, {headers: {Origin: 'https://example.test'}});
      const badRes = await handleAiLogs(badReq, env);
      expect(badRes.status).toBe(400);
      expect(await badRes.json()).toEqual({error: 'invalid_limit'});
    }

    // 6. Explicit all=1 fetches entire log up to AI_LOG_LIMIT without pagination cursor
    const reqAll = new Request('https://example.test/api/ai/logs?all=1', {headers: {Origin: 'https://example.test'}});
    const resAll = await handleAiLogs(reqAll, env);
    expect(resAll.status).toBe(200);
    const dataAll = await resAll.json() as AiLogResponse;
    expect(dataAll.rows).toHaveLength(120);
    expect(dataAll.cursor).toBeNull();

    // 7. ABSOLUTE CONSTRAINT: No executed SQL contains OFFSET
    for (const sql of executedSqls) {
      expect(sql.toUpperCase()).not.toContain('OFFSET');
    }
  });

  it('correctly parses cursors with multiple underscores and colons in ID, and handles page boundary when all rows share identical started_at', async () => {
    const {sqlite, env} = setupPaginationDb();
    const fixedTime = Date.now() - 10_000;

    const insertStmt = sqlite.prepare(`
      INSERT INTO ai_log (id, kind, started_at, updated_at, received_at, status, attempts, event)
      VALUES (?, 'request', ?, ?, ?, 'success', 1, ?)
    `);

    // Insert 60 rows all having IDENTICAL started_at = fixedTime, with realistic and complex IDs containing ':' and '_'
    const insertedIds: string[] = [];
    for (let i = 0; i < 60; i++) {
      // Real format: request:<uuid>, plus stress test containing underscores and multiple colons
      const uuid = crypto.randomUUID();
      const id = i % 2 === 0
        ? `request:${uuid}`
        : `request:sub_work_${i}_tag:${uuid}`;
      insertedIds.push(id);
      const eventJson = JSON.stringify({
        id,
        kind: 'request',
        startedAt: fixedTime,
        updatedAt: fixedTime + 10,
        durationMs: 10,
        status: 'success',
        model: 'gemini-2.5-flash',
        sourceChars: 50,
        attempts: 1,
      });
      insertStmt.run(id, fixedTime, fixedTime + 10, fixedTime + 10, eventJson);
    }

    // Page 1 with limit 50 -> returns 50 rows
    const req1 = new Request('https://example.test/api/ai/logs?limit=50', {headers: {Origin: 'https://example.test'}});
    const res1 = await handleAiLogs(req1, env);
    expect(res1.status).toBe(200);
    const data1 = await res1.json() as AiLogResponse;
    expect(data1.rows).toHaveLength(50);
    expect(data1.cursor).toBeTruthy();

    // Verify cursor splits at FIRST underscore: started_at_id
    const cursor = data1.cursor!;
    const firstUnderscore = cursor.indexOf('_');
    expect(cursor.slice(0, firstUnderscore)).toBe(String(fixedTime));
    expect(cursor.slice(firstUnderscore + 1)).toBe(data1.rows[49].id);

    // Page 2 (final page) -> returns remaining 10 rows with identical started_at
    const req2 = new Request(`https://example.test/api/ai/logs?cursor=${encodeURIComponent(cursor)}&limit=50`, {headers: {Origin: 'https://example.test'}});
    const res2 = await handleAiLogs(req2, env);
    expect(res2.status).toBe(200);
    const data2 = await res2.json() as AiLogResponse;
    expect(data2.rows).toHaveLength(10);
    expect(data2.cursor).toBeNull(); // Last page null cursor

    // No duplicates and no missing items across identical timestamp boundaries
    const totalIds = [...data1.rows.map(r => r.id), ...data2.rows.map(r => r.id)];
    expect(totalIds).toHaveLength(60);
    expect(new Set(totalIds).size).toBe(60);
    expect(totalIds.sort()).toEqual(insertedIds.sort());
  });
});
