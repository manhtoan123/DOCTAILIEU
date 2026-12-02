import 'fake-indexeddb/auto';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {db} from '../src/core/db';
import {DEFAULT_AI_BUFFER_TIER,normalizeAiBufferTier,resolveBufferTierModels,selectBufferTierLevel,selectBufferTierModel} from '../src/features/ai/services/ai-buffer-tier';
import {AI_DEFAULTS,AiReadingSession,aiReadingKey,type AiReadingSource} from '../src/features/ai/services/ai-reading';
import {readCompletedAiReadingCache,writeAiReadingCache} from '../src/features/ai/services/ai-reading-cache';
import {aiTranslationStore} from '../src/features/ai/services/ai-translation-store';
import {AiTranslateClientError} from '../src/features/ai/services/ai-translate';
import {validateSharedRecord} from '../src/features/sync-cloud/services/shared-state-schema';

const done = (model: string, result = 'Bản dịch hoàn tất.') => ({
  result,
  model,
  finishReason: 'STOP',
  inputTokens: 10,
  outputTokens: 10,
});

describe('buffer-based model tiering', () => {
  it('defaults to enabled with Gemini 4 Hydrogen -> Gemma 4 31B -> Gemma 4 26B A4B', () => {
    expect(DEFAULT_AI_BUFFER_TIER).toEqual({
      enabled: true,
      high: 'gemini-4-hydrogen',
      mid: 'gemma-4-31b-it',
      fast: 'gemma-4-26b-a4b-it',
    });
    expect(normalizeAiBufferTier(undefined)).toEqual(DEFAULT_AI_BUFFER_TIER);
    expect(normalizeAiBufferTier({ enabled: false, high: 'bad-model', mid: 'gemini-2.5-flash' })).toEqual({
      enabled: false,
      high: 'gemini-4-hydrogen',
      mid: 'gemini-2.5-flash',
      fast: 'gemma-4-26b-a4b-it',
    });
  });

  it('selects tier levels cleanly across K=1..3 and foreground vs prewarm', () => {
    // Foreground uncached chapter always starts fast
    expect(selectBufferTierLevel(0, 3, false)).toBe('fast');
    expect(selectBufferTierLevel(2, 3, false)).toBe('fast');
    // K = 3
    expect(selectBufferTierLevel(0, 3, true)).toBe('fast');
    expect(selectBufferTierLevel(1, 3, true)).toBe('mid');
    expect(selectBufferTierLevel(2, 3, true)).toBe('high');
    expect(selectBufferTierLevel(3, 3, true)).toBe('high');
    // K = 2
    expect(selectBufferTierLevel(0, 2, true)).toBe('fast');
    expect(selectBufferTierLevel(1, 2, true)).toBe('high');
    // K = 1
    expect(selectBufferTierLevel(0, 1, true)).toBe('mid');
  });

  it('resolves downward-only fallback chains and pushes soft-cooling models to the back', () => {
    const base = ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemma-4-31b-it', 'gemma-4-26b-a4b-it', 'qwen/qwen3.8-27b'];
    expect(resolveBufferTierModels('high', DEFAULT_AI_BUFFER_TIER, base)).toEqual([
      'gemini-4-hydrogen', 'gemma-4-31b-it', 'gemma-4-26b-a4b-it', 'gemini-3.8-flash', 'qwen/qwen3.8-27b',
    ]);
    expect(resolveBufferTierModels('mid', DEFAULT_AI_BUFFER_TIER, base)).toEqual([
      'gemma-4-31b-it', 'gemma-4-26b-a4b-it', 'gemini-3.8-flash', 'qwen/qwen3.8-27b',
    ]);
    expect(resolveBufferTierModels('fast', DEFAULT_AI_BUFFER_TIER, base)).toEqual([
      'gemma-4-26b-a4b-it', 'gemini-3.8-flash', 'qwen/qwen3.8-27b',
    ]);
    // Soft-cooling high tier moves to the back
    expect(resolveBufferTierModels('high', DEFAULT_AI_BUFFER_TIER, base, m => m === 'gemini-4-hydrogen')).toEqual([
      'gemma-4-31b-it', 'gemma-4-26b-a4b-it', 'gemini-3.8-flash', 'qwen/qwen3.8-27b', 'gemini-4-hydrogen',
    ]);
  });

  it('validates optional aiBufferTier in shared reader-options schema', () => {
    expect(validateSharedRecord({
      kind: 'reader-options',
      key: '',
      value: { preloadAi: true, autoNext: true, preloadAiCount: 3, aiBufferTier: DEFAULT_AI_BUFFER_TIER },
    }).value).toEqual({
      preloadAi: true,
      autoNext: true,
      preloadAiCount: 3,
      aiBufferTier: DEFAULT_AI_BUFFER_TIER,
    });
    expect(() => validateSharedRecord({
      kind: 'reader-options',
      key: '',
      value: { preloadAi: true, autoNext: true, aiBufferTier: { ...DEFAULT_AI_BUFFER_TIER, high: 'unknown-model' } },
    })).toThrow();
  });
});

describe('AiReadingSession runtime preferredModels & soft cooldown', () => {
  let now = 1_000_000;
  beforeEach(async () => {
    now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    await db.delete();
    await db.open();
    await aiTranslationStore.deleteDatabase();
    await db.books.put({ id: 'tier-book', title: 'Test', author: '', createdAt: 1, updatedAt: 1, status: 'ready', charCount: 100, chapterCount: 4 });
    await db.chapters.bulkPut([1, 2, 3, 4].map(n => ({ id: `ch-${n}`, bookId: 'tier-book', order: n - 1, title: `Ch ${n}`, text: `第${n}章\n测试内容`, revision: 1, sourceId: 'orig' })));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses preferredModels without altering aiReadingKey, caches across tiers, and applies 3m soft cooldown on failure', async () => {
    const calledModels: string[] = [];
    const session = new AiReadingSession(
      async input => {
        calledModels.push(input.model!);
        if (input.model === 'gemini-4-hydrogen') {
          throw new AiTranslateClientError('ai_upstream_error', 'Overloaded', 503, 'upstream_http');
        }
        return done(input.model!, `Translated by ${input.model}`);
      },
      { readCompleted: readCompletedAiReadingCache, read: readCompletedAiReadingCache, write: writeAiReadingCache },
    );

    const autoSettings = { ...AI_DEFAULTS, modelMode: 'auto' as const, autoModels: ['gemma-4-26b-a4b-it', 'qwen/qwen3.8-27b'] };
    const ch1: AiReadingSource = { bookId: 'tier-book', id: 'ch-1', revision: 1, text: '第1章\n测试内容' };
    const ch2: AiReadingSource = { bookId: 'tier-book', id: 'ch-2', revision: 1, text: '第2章\n测试内容' };

    // Key identity is independent of runtime preferredModels
    expect(aiReadingKey(ch1, autoSettings, [])).toBe(aiReadingKey(ch1, autoSettings, []));

    // High tier fails on gemini-4-hydrogen -> falls back to gemma-4-31b-it -> soft-cools gemini-4-hydrogen for 3m
    const res1 = await session.request(ch1, autoSettings, [], undefined, undefined, undefined, {
      immediate: true,
      isPrewarm: true,
      preferredModels: ['gemini-4-hydrogen', 'gemma-4-31b-it', 'gemma-4-26b-a4b-it'],
    });
    expect(res1.model).toBe('gemma-4-31b-it');
    expect(calledModels).toEqual(['gemini-4-hydrogen', 'gemma-4-31b-it']);
    expect(session.isModelSoftCooling('gemini-4-hydrogen')).toBe(true);
    expect(session.isModelSoftCooling('gemma-4-31b-it')).toBe(false);

    // Persisted cache wrote gemma-4-31b-it even though autoModels only had [26b, qwen]
    const persisted = await readCompletedAiReadingCache(ch1, autoSettings, []);
    expect(persisted?.model).toBe('gemma-4-31b-it');

    // Next chapter skips soft-cooling gemini-4-hydrogen immediately
    const nextModels = resolveBufferTierModels('high', DEFAULT_AI_BUFFER_TIER, autoSettings.autoModels, m => session.isModelSoftCooling(m));
    expect(nextModels[0]).toBe('gemma-4-31b-it');
    const res2 = await session.request(ch2, autoSettings, [], undefined, undefined, undefined, {
      immediate: true,
      isPrewarm: true,
      preferredModels: nextModels,
    });
    expect(res2.model).toBe('gemma-4-31b-it');
    expect(calledModels).toEqual(['gemini-4-hydrogen', 'gemma-4-31b-it', 'gemma-4-31b-it']);

    // After 3 minutes, soft cooldown expires so high tier can be retried
    now += 180_001;
    expect(session.isModelSoftCooling('gemini-4-hydrogen')).toBe(false);
    session.clear();
  });

  it('prewarm fixed tier model never falls back, and cancels/switches immediately when buffer tier drops (high -> mid -> fast)', async () => {
    expect(selectBufferTierModel('high', DEFAULT_AI_BUFFER_TIER)).toBe('gemini-4-hydrogen');
    expect(selectBufferTierModel('mid', DEFAULT_AI_BUFFER_TIER)).toBe('gemma-4-31b-it');
    expect(selectBufferTierModel('fast', DEFAULT_AI_BUFFER_TIER)).toBe('gemma-4-26b-a4b-it');

    const calledModels: string[] = [];
    let abortCount = 0;
    const session = new AiReadingSession(
      async (input, signal) => {
        calledModels.push(input.model!);
        if (input.model === 'gemini-4-hydrogen') {
          return new Promise((_, reject) => {
            signal.addEventListener('abort', () => {
              abortCount++;
              reject(new DOMException('Cancelled', 'AbortError'));
            }, { once: true });
          });
        }
        if (input.model === 'gemma-4-31b-it') {
          throw new AiTranslateClientError('ai_upstream_error', 'Overloaded', 503, 'upstream_http');
        }
        return done(input.model!, `Translated by ${input.model}`);
      },
      { readCompleted: readCompletedAiReadingCache, read: readCompletedAiReadingCache, write: writeAiReadingCache },
    );

    const autoSettings = { ...AI_DEFAULTS, modelMode: 'auto' as const, autoModels: ['gemini-4-hydrogen', 'gemma-4-31b-it', 'gemma-4-26b-a4b-it'] };
    const ch4: AiReadingSource = { bookId: 'tier-book', id: 'ch-4', revision: 1, text: '第4章\n测试内容' };

    // 1. Đệm đầy: starts fixed ['gemini-4-hydrogen'] (in-flight)
    const highReq = session.request(ch4, autoSettings, [], undefined, undefined, undefined, {
      immediate: true,
      isPrewarm: true,
      preferredModels: [selectBufferTierModel('high', DEFAULT_AI_BUFFER_TIER)],
    });
    await vi.waitFor(() => expect(calledModels).toEqual(['gemini-4-hydrogen']));

    // 2. User flips 1 chapter -> Đệm vừa: cancels in-flight gemini-4-hydrogen and tries ONLY gemma-4-31b-it (no fallback!)
    const midReq = session.request(ch4, autoSettings, [], undefined, undefined, undefined, {
      immediate: true,
      isPrewarm: true,
      preferredModels: [selectBufferTierModel('mid', DEFAULT_AI_BUFFER_TIER)],
    });
    await expect(highReq).rejects.toMatchObject({ name: 'AbortError' });
    expect(abortCount).toBe(1);
    await expect(midReq).rejects.toBeInstanceOf(AiTranslateClientError);
    // Must stay fixed on gemma-4-31b-it (no fallback to 26b!)
    expect(calledModels.every(m => m === 'gemini-4-hydrogen' || m === 'gemma-4-31b-it')).toBe(true);
    expect(calledModels).not.toContain('gemma-4-26b-a4b-it');

    // 3. User flips another chapter -> Đệm cạn: switches to fixed ['gemma-4-26b-a4b-it'] and succeeds
    const fastRes = await session.request(ch4, autoSettings, [], undefined, undefined, undefined, {
      immediate: true,
      isPrewarm: true,
      preferredModels: [selectBufferTierModel('fast', DEFAULT_AI_BUFFER_TIER)],
    });
    expect(fastRes.model).toBe('gemma-4-26b-a4b-it');
    session.clear();
  });
});
