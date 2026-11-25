import {isAiModelId,type AiModelId} from '../types/ai-models';
import type {PrewarmChapterCount} from './ai-prewarm-queue';

export interface AiBufferTierConfig {
  enabled: boolean;
  high: AiModelId;
  mid: AiModelId;
  fast: AiModelId;
}

export type AiBufferTierLevel = 'high' | 'mid' | 'fast';

export const DEFAULT_AI_BUFFER_TIER: AiBufferTierConfig = {
  enabled: true,
  high: 'gemini-4-hydrogen',
  mid: 'gemma-4-31b-it',
  fast: 'gemma-4-26b-a4b-it',
};

export function normalizeAiBufferTier(value: unknown): AiBufferTierConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ...DEFAULT_AI_BUFFER_TIER };
  }
  const row = value as Record<string, unknown>;
  return {
    enabled: typeof row.enabled === 'boolean' ? row.enabled : DEFAULT_AI_BUFFER_TIER.enabled,
    high: isAiModelId(row.high) ? row.high : DEFAULT_AI_BUFFER_TIER.high,
    mid: isAiModelId(row.mid) ? row.mid : DEFAULT_AI_BUFFER_TIER.mid,
    fast: isAiModelId(row.fast) ? row.fast : DEFAULT_AI_BUFFER_TIER.fast,
  };
}

/**
 * Buffer-based model tiering (inspired by ABR):
 * - Foreground uncached chapter (`!isPrewarm`) always starts on `'fast'` to minimize wait.
 * - Prewarm queue scales up as buffered chapters ahead (`readyCount`) accumulate:
 *   - K = 3: ready >= 2 -> 'high', ready === 1 -> 'mid', ready === 0 -> 'fast'
 *   - K = 2: ready >= 1 -> 'high', ready === 0 -> 'fast'
 *   - K = 1: 'mid'
 */
export function selectBufferTierLevel(
  readyCount: number,
  maxAhead: PrewarmChapterCount,
  isPrewarm: boolean,
): AiBufferTierLevel {
  if (!isPrewarm) return 'fast';
  if (maxAhead >= 3) {
    if (readyCount >= 2) return 'high';
    if (readyCount === 1) return 'mid';
    return 'fast';
  }
  if (maxAhead === 2) {
    return readyCount >= 1 ? 'high' : 'fast';
  }
  return 'mid';
}

export function selectBufferTierModel(
  level: AiBufferTierLevel,
  config: AiBufferTierConfig,
): AiModelId {
  if (level === 'high') return config.high;
  if (level === 'mid') return config.mid;
  return config.fast;
}

/**
 * Builds the runtime fallback chain starting at `level` and only stepping downward,
 * never climbing back up to slower/heavier tiers. Soft-cooling models are moved to
 * the back so a temporarily overloaded high-tier model is skipped without wasting 15-30s.
 */
export function resolveBufferTierModels(
  level: AiBufferTierLevel,
  config: AiBufferTierConfig,
  baseAutoModels: readonly string[],
  isCooling?: (model: string) => boolean,
): string[] {
  const tierChain =
    level === 'high'
      ? [config.high, config.mid, config.fast]
      : level === 'mid'
        ? [config.mid, config.fast]
        : [config.fast];

  const excludedHigher = new Set<string>();
  if (level === 'mid' && config.high !== config.mid && config.high !== config.fast) {
    excludedHigher.add(config.high);
  } else if (level === 'fast') {
    if (config.high !== config.fast) excludedHigher.add(config.high);
    if (config.mid !== config.fast) excludedHigher.add(config.mid);
  }

  const ordered: string[] = [];
  for (const id of [...tierChain, ...baseAutoModels]) {
    if (!isAiModelId(id) || excludedHigher.has(id) || ordered.includes(id)) continue;
    ordered.push(id);
  }

  if (!isCooling || ordered.length <= 1) return ordered;
  const healthy = ordered.filter(id => !isCooling(id));
  const cooling = ordered.filter(id => isCooling(id));
  return healthy.length ? [...healthy, ...cooling] : ordered;
}
