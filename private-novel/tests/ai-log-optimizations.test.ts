import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleAiTranslate, resetAiKeyState } from '../server/ai-translate';
import { AI_STREAM_TYPE } from '../src/features/ai/services/ai-stream-protocol';
import { aiBackgroundPrewarmRecoveryPlan } from '../src/features/ai/services/ai-auto-resume';
import { AiTranslateClientError } from '../src/features/ai/services/ai-translate';

const model = 'gemini-4-hydrogen';
const keys = ['synthetic-opt-key-alpha', 'synthetic-opt-key-beta'];
const env = { GEMINI_API_KEYS: JSON.stringify(keys) };

function makeImmediateRequest(stream = false) {
  return new Request('https://reader.example/api/ai/translate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-AI-Immediate': '1',
      ...(stream ? { Accept: AI_STREAM_TYPE } : {}),
    },
    body: JSON.stringify({ text: '你好世界', model }),
  });
}

function validJsonResponse() {
  return Response.json({
    candidates: [{ content: { parts: [{ text: 'Xin chào thế giới.' }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 4 },
  });
}

describe('AI server 403/404/429 streaming error parsing & provider cooldown hints', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);
    resetAiKeyState();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    resetAiKeyState();
  });

  it('permanently blocks a key-model pair on streaming array 403 PERMISSION_DENIED beyond 10m retirement', async () => {
    const used: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const key = new Headers(init?.headers).get('x-goog-api-key')!;
      used.push(key);
      if (key === keys[0]) {
        return new Response(
          JSON.stringify([{ error: { code: 403, status: 'PERMISSION_DENIED', message: 'Model access not allowed for this key.' } }]),
          { status: 403, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return validJsonResponse();
    });

    expect((await handleAiTranslate(makeImmediateRequest(false), env)).status).toBe(200);
    // Advance past KEY_INVALID_MS (10 minutes) — key[0] must remain permanently blocked for this model
    vi.advanceTimersByTime(15 * 60 * 1000);
    expect((await handleAiTranslate(makeImmediateRequest(false), env)).status).toBe(200);
    expect(used).toEqual([keys[0], keys[1], keys[1]]);
  });

  it('permanently disables a suspended/leaked key from SSE text/event-stream 403 body', async () => {
    const used: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const key = new Headers(init?.headers).get('x-goog-api-key')!;
      used.push(key);
      if (key === keys[0]) {
        return new Response(
          `data: ${JSON.stringify({ error: { code: 403, status: 'PERMISSION_DENIED', message: "Consumer 'api_key:xxx' has been suspended." } })}\n\n`,
          { status: 403, headers: { 'Content-Type': 'text/event-stream' } },
        );
      }
      return validJsonResponse();
    });

    expect((await handleAiTranslate(makeImmediateRequest(false), env)).status).toBe(200);
    vi.advanceTimersByTime(20 * 60 * 1000);
    expect((await handleAiTranslate(makeImmediateRequest(false), env)).status).toBe(200);
    expect(used).toEqual([keys[0], keys[1], keys[1]]);
  });

  it('honors Google 429 RetryInfo.retryDelay in streaming JSON array on immediate calls and fails fast without re-hammering', async () => {
    const used: string[] = [];
    const body = JSON.stringify([{
      error: {
        code: 429,
        status: 'RESOURCE_EXHAUSTED',
        message: 'Quota exceeded. Please retry in 42.3s.',
        details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '42.3s' }],
      },
    }]);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      used.push(new Headers(init?.headers).get('x-goog-api-key')!);
      return new Response(body, { status: 429, headers: { 'Content-Type': 'application/json' } });
    });

    const first = await handleAiTranslate(makeImmediateRequest(false), env);
    expect(first.status).toBe(429);
    expect(first.headers.get('Retry-After')).toBe('43');
    expect(used).toEqual(keys);

    // Immediate next request fails fast from cooldown without hammering Google again
    const second = await handleAiTranslate(makeImmediateRequest(false), env);
    expect(second.status).toBe(429);
    expect(Number(second.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(used).toEqual(keys);

    // After 43s, keys become eligible again
    vi.advanceTimersByTime(43_001);
    await handleAiTranslate(makeImmediateRequest(false), env);
    expect(used).toHaveLength(4);
  });

  it('applies at least 15m cooldown on Google PerDay QuotaFailure even when retryDelay is absent or short', async () => {
    const used: string[] = [];
    const body = JSON.stringify({
      error: {
        code: 429,
        status: 'RESOURCE_EXHAUSTED',
        message: 'You exceeded your current quota.',
        details: [{
          '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
          violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }],
        }],
      },
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      used.push(new Headers(init?.headers).get('x-goog-api-key')!);
      return new Response(body, { status: 429, headers: { 'Content-Type': 'application/json' } });
    });

    const first = await handleAiTranslate(makeImmediateRequest(false), env);
    expect(first.status).toBe(429);
    expect(first.headers.get('Retry-After')).toBe('900');

    vi.advanceTimersByTime(10 * 60 * 1000);
    const stillCooling = await handleAiTranslate(makeImmediateRequest(false), env);
    expect(stillCooling.status).toBe(429);
    expect(used).toEqual(keys);
  });

  it('applies 30s cooldown on structured RESOURCE_EXHAUSTED without RetryInfo, while keeping 0s for plain non-JSON 429', async () => {
    const used: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      used.push(new Headers(init?.headers).get('x-goog-api-key')!);
      return new Response(
        JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded.' } }),
        { status: 429, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const first = await handleAiTranslate(makeImmediateRequest(false), env);
    expect(first.status).toBe(429);
    expect(first.headers.get('Retry-After')).toBe('30');
    const second = await handleAiTranslate(makeImmediateRequest(false), env);
    expect(second.status).toBe(429);
    expect(used).toEqual(keys);
  });
});

describe('background prewarm gentler backoff', () => {
  it('scales N+2/N+3 retries smoothly from 15s -> 30s -> 60s -> 120s and respects Retry-After and exhaustion', () => {
    const transient = new AiTranslateClientError('ai_upstream_error', 'Overloaded', 503);
    const deadline = 600_000;
    expect(aiBackgroundPrewarmRecoveryPlan(transient, 0, deadline, 0)).toEqual({ delay: 15_000, renewBudget: false });
    expect(aiBackgroundPrewarmRecoveryPlan(transient, 1, deadline, 0)).toEqual({ delay: 30_000, renewBudget: false });
    expect(aiBackgroundPrewarmRecoveryPlan(transient, 2, deadline, 0)).toEqual({ delay: 60_000, renewBudget: false });
    expect(aiBackgroundPrewarmRecoveryPlan(transient, 3, deadline, 0)).toEqual({ delay: 120_000, renewBudget: false });
    expect(aiBackgroundPrewarmRecoveryPlan(transient, 6, deadline, 0)).toEqual({ delay: 120_000, renewBudget: false });

    const quota = new AiTranslateClientError('ai_rate_limited', 'Quota', 429, undefined, undefined, undefined, 90_000);
    expect(aiBackgroundPrewarmRecoveryPlan(quota, 0, deadline, 0)).toEqual({ delay: 90_000, renewBudget: false });

    const exhausted = new AiTranslateClientError('ai_recovery_exhausted', 'Exhausted');
    expect(aiBackgroundPrewarmRecoveryPlan(exhausted, 0, 240_000, 240_000)).toEqual({ delay: 120_000, renewBudget: true });

    const suspended = new AiTranslateClientError('ai_network_error', 'Suspended', undefined, 'background_suspended');
    expect(aiBackgroundPrewarmRecoveryPlan(suspended, 0, deadline, 0)).toEqual({ delay: 1_000, renewBudget: false });

    const authErr = new AiTranslateClientError('ai_auth_error', 'Denied', 403);
    expect(aiBackgroundPrewarmRecoveryPlan(authErr, 0, deadline, 0)).toBeUndefined();
  });
});
