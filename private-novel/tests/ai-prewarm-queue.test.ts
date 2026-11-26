import 'fake-indexeddb/auto';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {db} from '../src/core/db';
import {AI_DEFAULTS,type AiReadingSource} from '../src/features/ai/services/ai-reading';
import {AI_PART_CACHE_PREFIX,AI_READING_CACHE_PREFIX,readAiParts,readAiReadingCache,writeAiPart,writeAiReadingCache} from '../src/features/ai/services/ai-reading-cache';
import {DEFAULT_PREWARM_CHAPTER_COUNT,normalizePrewarmCount,runAiPrewarmQueue,type AiPrewarmQueueStatus} from '../src/features/ai/services/ai-prewarm-queue';
import {handleAiTranslate,resetAiKeyState} from '../server/ai-translate';
import {AI_STREAM_TYPE} from '../src/features/ai/services/ai-stream-protocol';
import {validateSharedRecord} from '../src/features/sync-cloud/services/shared-state-schema';

const encoder = new TextEncoder();
const done = (result: string, model = 'gemma-4-26b-a4b-it') => ({
  result,
  model,
  finishReason: 'STOP',
  inputTokens: 10,
  outputTokens: 10,
});

function sseResponse(events: string[]) {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const item of events) controller.enqueue(encoder.encode(item));
      controller.close();
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
}

describe('sequential prewarm queue (1..3 chapters)', () => {
  it('normalizes prewarm count to 1..3 with default 3', () => {
    expect(DEFAULT_PREWARM_CHAPTER_COUNT).toBe(3);
    expect(normalizePrewarmCount(undefined)).toBe(3);
    expect(normalizePrewarmCount(0)).toBe(3);
    expect(normalizePrewarmCount(4)).toBe(3);
    expect(normalizePrewarmCount('2')).toBe(3);
    expect(normalizePrewarmCount(1)).toBe(1);
    expect(normalizePrewarmCount(2)).toBe(2);
    expect(normalizePrewarmCount(3)).toBe(3);
  });

  it('validates optional preloadAiCount in shared reader-options schema', () => {
    expect(validateSharedRecord({ kind: 'reader-options', key: '', value: { preloadAi: true, autoNext: true } }).value)
      .toEqual({ preloadAi: true, autoNext: true });
    expect(validateSharedRecord({ kind: 'reader-options', key: '', value: { preloadAi: true, autoNext: true, preloadAiCount: 2 } }).value)
      .toEqual({ preloadAi: true, autoNext: true, preloadAiCount: 2 });
    expect(() => validateSharedRecord({ kind: 'reader-options', key: '', value: { preloadAi: true, autoNext: true, preloadAiCount: 4 } })).toThrow();
  });

  it('prewarms N+1 -> N+2 -> N+3 sequentially and retains all lookahead keys without evicting N+1', async () => {
    const order: string[] = [];
    const retainedHistory: string[][] = [];
    const statuses: AiPrewarmQueueStatus[] = [];
    const firstReady = vi.fn();
    const firstError = vi.fn();

    await runAiPrewarmQueue({
      currentKey: 'key-0',
      upcomingIds: ['c1', 'c2', 'c3'],
      isAlive: () => true,
      isStopped: () => false,
      loadChapter: async id => ({ id, bookId: 'b1', revision: 1, text: `Text ${id}` }),
      computeKey: ch => `key-${ch.id}`,
      retain: keys => retainedHistory.push([...keys]),
      requestChapter: async (ch, _key, { onModel }) => {
        order.push(ch.id);
        onModel('gemma-4-26b-a4b-it');
        return done(`Translated ${ch.id}`);
      },
      onFirstReady: firstReady,
      onFirstError: firstError,
      onQueueChange: s => statuses.push({ ...s }),
    });

    expect(order).toEqual(['c1', 'c2', 'c3']);
    expect(firstReady).toHaveBeenCalledOnce();
    expect(firstError).not.toHaveBeenCalled();
    expect(retainedHistory.at(-1)).toEqual(['key-0', 'key-c1', 'key-c2', 'key-c3']);
    expect(statuses.at(-1)).toEqual({ readyCount: 3, totalCount: 3 });
  });

  it('keeps N+1 ready if N+2 fails in background', async () => {
    const firstReady = vi.fn();
    const firstError = vi.fn();
    const statuses: AiPrewarmQueueStatus[] = [];

    await runAiPrewarmQueue({
      currentKey: 'key-0',
      upcomingIds: ['c1', 'c2', 'c3'],
      isAlive: () => true,
      isStopped: () => false,
      loadChapter: async id => ({ id, bookId: 'b1', revision: 1, text: `Text ${id}` }),
      computeKey: ch => `key-${ch.id}`,
      retain: () => {},
      requestChapter: async ch => {
        if (ch.id === 'c2') throw new Error('synthetic background failure');
        return done(`Translated ${ch.id}`);
      },
      onFirstReady: firstReady,
      onFirstError: firstError,
      onQueueChange: s => statuses.push({ ...s }),
    });

    expect(firstReady).toHaveBeenCalledOnce();
    expect(firstError).not.toHaveBeenCalled();
    expect(statuses.at(-1)).toEqual({ readyCount: 1, totalCount: 3 });
  });

  it('continuously retries N+3 with its fixed high-tier model until it succeeds or is aborted by chapter navigation', async () => {
    const attempts: { id: string; attempt: number; renewBudget: boolean }[] = [];
    const statuses: AiPrewarmQueueStatus[] = [];
    const delays: number[] = [];
    const firstReady = vi.fn();
    let c3Calls = 0;

    await runAiPrewarmQueue({
      currentKey: 'key-0',
      upcomingIds: ['c1', 'c2', 'c3'],
      isAlive: () => true,
      isStopped: () => false,
      loadChapter: async id => ({ id, bookId: 'b1', revision: 1, text: `Text ${id}` }),
      computeKey: ch => `key-${ch.id}`,
      retain: () => {},
      requestChapter: async (ch, _key, { onModel }, ctx) => {
        attempts.push({ id: ch.id, attempt: ctx.attempt, renewBudget: ctx.renewBudget });
        if (ch.id === 'c3') {
          onModel('gemini-4-hydrogen');
          c3Calls++;
          if (c3Calls < 3) throw new Error('503 overloaded');
          return done('Translated c3', 'gemini-4-hydrogen');
        }
        onModel(ch.id === 'c1' ? 'gemma-4-26b-a4b-it' : 'gemma-4-31b-it');
        return done(`Translated ${ch.id}`);
      },
      retryPlan: (_error, attempt) => ({ delay: attempt === 0 ? 2000 : 60000, renewBudget: attempt > 0 }),
      wait: async ms => { delays.push(ms); },
      onFirstReady: firstReady,
      onQueueChange: s => statuses.push({ ...s }),
    });

    expect(firstReady).toHaveBeenCalledOnce();
    expect(attempts.filter(a => a.id === 'c3')).toEqual([
      { id: 'c3', attempt: 0, renewBudget: false },
      { id: 'c3', attempt: 1, renewBudget: false },
      { id: 'c3', attempt: 2, renewBudget: true },
    ]);
    expect(delays).toEqual([2000, 60000]);
    expect(statuses.some(s => s.activeOffset === 2 && s.activeModel === 'gemini-4-hydrogen' && s.retrying === true)).toBe(true);
    expect(statuses.at(-1)).toEqual({ readyCount: 3, totalCount: 3 });

    // Abort while waiting for retry exits cleanly
    const abort = new AbortController();
    let waitAborted = false;
    const running = runAiPrewarmQueue({
      currentKey: 'key-0',
      upcomingIds: ['c1', 'c2'],
      signal: abort.signal,
      isAlive: () => true,
      isStopped: () => false,
      loadChapter: async id => ({ id, bookId: 'b1', revision: 1, text: `Text ${id}` }),
      computeKey: ch => `key-${ch.id}`,
      retain: () => {},
      requestChapter: async ch => {
        if (ch.id === 'c2') throw new Error('503 overloaded');
        return done('Translated c1');
      },
      retryPlan: () => ({ delay: 30000, renewBudget: false }),
      wait: (_ms, sig) => new Promise(resolve => {
        sig?.addEventListener('abort', () => { waitAborted = true; resolve(); }, { once: true });
        abort.abort();
      }),
    });
    await running;
    expect(waitAborted).toBe(true);
  });

  it('emits per-offset item callbacks for targets, models, progress, retries, errors, stops, and ready results', async () => {
    const events: string[] = [];
    let retried = false;

    await runAiPrewarmQueue({
      currentKey: 'key-0',
      upcomingIds: ['c1', 'c2', 'c3'],
      isAlive: () => true,
      isStopped: key => key === 'key-c3',
      loadChapter: async id => ({ id, bookId: 'b1', revision: 1, text: `Text ${id}` }),
      computeKey: ch => `key-${ch.id}`,
      retain: () => {},
      requestChapter: async (ch, _key, { onModel, onProgress }) => {
        onModel(ch.id === 'c1' ? 'gemma-4-26b-a4b-it' : 'gemma-4-31b-it');
        onProgress({ total: 2, done: 1, active: [0], parallel: 1, text: 'part-1', leafProgress: { done: 1, total: 2 } });
        if (ch.id === 'c2' && !retried) {
          retried = true;
          throw new Error('503 overloaded');
        }
        return done(`Translated ${ch.id}`, ch.id === 'c1' ? 'gemma-4-26b-a4b-it' : 'gemma-4-31b-it');
      },
      retryPlan: () => ({ delay: 2500, renewBudget: false }),
      wait: async () => {},
      onTarget: (offset, ch, key) => events.push(`target:${offset}:${ch.id}:${key}`),
      onItemModel: (offset, key, model) => events.push(`model:${offset}:${key}:${model}`),
      onItemProgress: (offset, key, p) => events.push(`progress:${offset}:${key}:${p.leafProgress?.done}/${p.leafProgress?.total}`),
      onItemRetry: (offset, key, _err, delay) => events.push(`retry:${offset}:${key}:${delay}`),
      onItemReady: (offset, ch, key, res) => events.push(`ready:${offset}:${ch.id}:${key}:${res.model}`),
      onItemStopped: (offset, key) => events.push(`stopped:${offset}:${key}`),
    });

    expect(events).toEqual([
      'target:0:c1:key-c1',
      'model:0:key-c1:gemma-4-26b-a4b-it',
      'progress:0:key-c1:1/2',
      'ready:0:c1:key-c1:gemma-4-26b-a4b-it',
      'target:1:c2:key-c2',
      'model:1:key-c2:gemma-4-31b-it',
      'progress:1:key-c2:1/2',
      'retry:1:key-c2:2500',
      'model:1:key-c2:gemma-4-31b-it',
      'progress:1:key-c2:1/2',
      'ready:1:c2:key-c2:gemma-4-31b-it',
      'stopped:2:key-c3',
    ]);

    const errorEvents: string[] = [];
    await runAiPrewarmQueue({
      currentKey: 'key-0',
      upcomingIds: ['c1', 'c2'],
      isAlive: () => true,
      isStopped: () => false,
      loadChapter: async id => ({ id, bookId: 'b1', revision: 1, text: `Text ${id}` }),
      computeKey: ch => `key-${ch.id}`,
      retain: () => {},
      requestChapter: async ch => {
        if (ch.id === 'c2') throw new Error('fatal');
        return done('ok');
      },
      onItemError: (offset, key, error) => errorEvents.push(`error:${offset}:${key}:${(error as Error).message}`),
    });
    expect(errorEvents).toEqual(['error:1:key-c2:fatal']);
  });
});

describe('server key pool rotation on pre-chunk SSE drop and in-band SSE error', () => {
  const keys = ['synthetic-sse-key-alpha', 'synthetic-sse-key-beta', 'synthetic-sse-key-gamma'];
  const env = { GEMINI_API_KEYS: JSON.stringify(keys) };
  const model = 'gemma-4-26b-a4b-it';
  const makeRequest = () => new Request('https://reader.example/api/ai/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: AI_STREAM_TYPE, 'X-AI-Immediate': '1' },
    body: JSON.stringify({ text: '你好', model }),
  });

  beforeEach(() => { resetAiKeyState(); });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); resetAiKeyState(); });

  it('rotates to next free key in same request when Key #1 closes HTTP 200 SSE without finishReason', async () => {
    const used: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      used.push(new Headers(init?.headers).get('x-goog-api-key')!);
      if (used.length === 1) return sseResponse([': keepalive\n\n']);
      return sseResponse([
        `data: ${JSON.stringify({ candidates: [{ index: 0, content: { parts: [{ text: 'Xin chào.' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 3 } })}\n\n`,
      ]);
    });

    const response = await handleAiTranslate(makeRequest(), env);
    const lines = (await response.text()).trim().split('\n').map(row => JSON.parse(row));
    const finalRow = lines.at(-1);
    expect(finalRow.status).toBe(200);
    expect(finalRow.data.result).toBe('Xin chào.');
    expect(used).toEqual([keys[0], keys[1]]);
    expect(JSON.stringify(lines)).not.toContain('synthetic-sse-key');
  });

  it('rotates to next free key in same request on in-band SSE 503 error event', async () => {
    const used: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      used.push(new Headers(init?.headers).get('x-goog-api-key')!);
      if (used.length === 1) {
        return sseResponse([`data: ${JSON.stringify({ error: { code: 503, status: 'UNAVAILABLE', message: 'overloaded' } })}\n\n`]);
      }
      return sseResponse([
        `data: ${JSON.stringify({ candidates: [{ index: 0, content: { parts: [{ text: 'Hoàn tất.' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 3 } })}\n\n`,
      ]);
    });

    const response = await handleAiTranslate(makeRequest(), env);
    const lines = (await response.text()).trim().split('\n').map(row => JSON.parse(row));
    expect(lines.at(-1).status).toBe(200);
    expect(lines.at(-1).data.result).toBe('Hoàn tất.');
    expect(used).toEqual([keys[0], keys[1]]);
  });

  it('aborts hung Key #1 header after 15s and rotates to Key #2', async () => {
    vi.useFakeTimers();
    const used: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      used.push(new Headers(init?.headers).get('x-goog-api-key')!);
      if (used.length === 1) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
        });
      }
      return sseResponse([
        `data: ${JSON.stringify({ candidates: [{ index: 0, content: { parts: [{ text: 'Nhanh gọn.' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 3 } })}\n\n`,
      ]);
    });

    const response = await handleAiTranslate(makeRequest(), env);
    const textPromise = response.text();
    await vi.waitFor(() => expect(used).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(15_100);
    const lines = (await textPromise).trim().split('\n').map(row => JSON.parse(row));
    expect(lines.at(-1).status).toBe(200);
    expect(lines.at(-1).data.result).toBe('Nhanh gọn.');
    expect(used).toEqual([keys[0], keys[1]]);
  });
});

describe('cache prunes superseded part checkpoints on whole-chapter commit', () => {
  const source: AiReadingSource = { bookId: 'prune-book', id: 'prune-ch', revision: 1, text: '林儿来到这里。' };
  const result = done('Lâm Nhi đến đây.', AI_DEFAULTS.model);
  const names = [{ key: '林儿', value: 'Lâm Nhi' }];

  beforeEach(async () => {
    await db.delete();
    await db.open();
    await db.books.put({ id: source.bookId, title: 'Synthetic', author: '', createdAt: 1, updatedAt: 1, status: 'ready', charCount: source.text.length, chapterCount: 1 });
    await db.chapters.put({ ...source, order: 0, title: 'Ch 1', sourceId: 'orig' });
  });

  it('removes parts-1 rows for the chapter once v1 whole chapter is saved', async () => {
    const plan = JSON.stringify(['txt-parallel-1', [[0, 3], [3, source.text.length]]]);
    expect(await writeAiPart(source, AI_DEFAULTS, names, plan, '0', result)).toBe(true);
    expect(await writeAiPart(source, AI_DEFAULTS, names, plan, '1', result)).toBe(true);
    expect(await readAiParts(source, AI_DEFAULTS, names, plan)).toHaveLength(2);

    expect(await writeAiReadingCache(source, AI_DEFAULTS, names, result)).toBe(true);
    expect(await readAiReadingCache(source, AI_DEFAULTS, names)).toEqual(result);
    const remainingParts = await db.settings.where('key').startsWith(AI_PART_CACHE_PREFIX).toArray();
    const remainingV1 = await db.settings.where('key').startsWith(AI_READING_CACHE_PREFIX).toArray();
    expect(remainingParts).toHaveLength(0);
    expect(remainingV1).toHaveLength(1);
  });
});
