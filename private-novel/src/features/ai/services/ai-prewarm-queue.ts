import type {AiPartsProgress} from './ai-parts';
import type {AiTranslateClientResponse} from './ai-translate';

export type PrewarmChapterCount = 1 | 2 | 3;
export const DEFAULT_PREWARM_CHAPTER_COUNT: PrewarmChapterCount = 3;

export function normalizePrewarmCount(value: unknown): PrewarmChapterCount {
  return value === 1 || value === 2 || value === 3 ? value : DEFAULT_PREWARM_CHAPTER_COUNT;
}

export interface AiPrewarmQueueStatus {
  readyCount: number;
  totalCount: number;
  activeOffset?: number;
  activeModel?: string;
  retrying?: boolean;
}

export interface AiPrewarmRetryPlan {
  delay: number;
  renewBudget: boolean;
}

export interface AiPrewarmChapterItem {
  id: string;
  bookId: string;
  revision: number;
  text: string;
  epub?: unknown;
}

export interface AiPrewarmQueueOptions<TChapter extends AiPrewarmChapterItem, TResult extends AiTranslateClientResponse> {
  currentKey: string;
  upcomingIds: string[];
  initialRetainedKeys?: string[];
  signal?: AbortSignal;
  isAlive: () => boolean;
  isStopped: (key: string) => boolean;
  loadChapter: (id: string) => Promise<TChapter | undefined>;
  computeKey: (chapter: TChapter) => string;
  retain: (keys: string[]) => void;
  requestChapter: (
    chapter: TChapter,
    key: string,
    callbacks: { onModel: (model: string) => void; onProgress: (progress: AiPartsProgress) => void },
    context: { offset: number; readyCount: number; totalCount: number; attempt: number; renewBudget: boolean },
  ) => Promise<TResult>;
  retryPlan?: (error: unknown, attempt: number, key: string) => AiPrewarmRetryPlan | undefined;
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
  onFirstTarget?: (chapter: TChapter, key: string) => void;
  onFirstStopped?: (key: string) => void;
  onFirstModel?: (model: string) => void;
  onFirstProgress?: (progress: AiPartsProgress) => void;
  onFirstReady?: (chapter: TChapter, key: string, result: TResult) => void;
  onFirstError?: (error: unknown, key?: string) => void;
  onTarget?: (offset: number, chapter: TChapter, key: string) => void;
  onItemStopped?: (offset: number, key: string) => void;
  onItemModel?: (offset: number, key: string, model: string) => void;
  onItemProgress?: (offset: number, key: string, progress: AiPartsProgress) => void;
  onItemReady?: (offset: number, chapter: TChapter, key: string, result: TResult) => void;
  onItemRetry?: (offset: number, key: string, error: unknown, delayMs: number) => void;
  onItemError?: (offset: number, key: string | undefined, error: unknown) => void;
  onQueueChange?: (status: AiPrewarmQueueStatus) => void;
  onRetainedChange?: (keys: string[]) => void;
}

function defaultWait(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise(resolve => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

/**
 * Sequentially prewarms up to 1..3 upcoming chapters (`N+1 -> N+2 -> N+3`).
 * Keeps all lookahead keys retained in RAM so advancing to `N+2` never evicts `N+1`,
 * retries background chapters continuously while their tier holds, and isolates errors
 * on `N+2`/`N+3` so an already-ready `N+1` stays ready.
 */
export async function runAiPrewarmQueue<
  TChapter extends AiPrewarmChapterItem,
  TResult extends AiTranslateClientResponse,
>(options: AiPrewarmQueueOptions<TChapter, TResult>): Promise<void> {
  const { upcomingIds, currentKey, isAlive, isStopped, signal } = options;
  const wait = options.wait ?? defaultWait;
  const alive = () => isAlive() && !signal?.aborted;
  const totalCount = upcomingIds.length;
  if (!totalCount) {
    options.onQueueChange?.({ readyCount: 0, totalCount: 0 });
    return;
  }

  const lookaheadKeys: string[] = [...(options.initialRetainedKeys ?? [])];
  const retainWith = (key?: string) => {
    if (key && !lookaheadKeys.includes(key)) lookaheadKeys.push(key);
    const all = [currentKey, ...lookaheadKeys.filter(k => k && k !== currentKey)];
    options.retain(all);
    options.onRetainedChange?.(all);
  };

  let readyCount = 0;
  options.onQueueChange?.({ readyCount: 0, totalCount, activeOffset: 0 });

  for (let offset = 0; offset < upcomingIds.length; offset++) {
    if (!alive()) return;
    const isFirst = offset === 0;
    const chapterId = upcomingIds[offset];
    let targetKey: string | undefined;

    try {
      const chapter = await options.loadChapter(chapterId);
      if (!alive()) return;
      if (!chapter) {
        if (isFirst) throw new Error('Không tìm thấy chương sau.');
        break;
      }

      targetKey = options.computeKey(chapter);
      if (isStopped(targetKey)) {
        options.onItemStopped?.(offset, targetKey);
        if (isFirst) options.onFirstStopped?.(targetKey);
        break;
      }

      options.onTarget?.(offset, chapter, targetKey);
      if (isFirst) options.onFirstTarget?.(chapter, targetKey);
      retainWith(targetKey);

      let attempt = 0;
      let renewBudget = false;
      let lastModel: string | undefined;

      for (;;) {
        if (!alive() || isStopped(targetKey)) return;
        options.onQueueChange?.({
          readyCount,
          totalCount,
          activeOffset: offset,
          ...(lastModel ? { activeModel: lastModel } : {}),
        });
        try {
          const result = await options.requestChapter(chapter, targetKey, {
            onModel: model => {
              if (!alive()) return;
              lastModel = model;
              options.onItemModel?.(offset, targetKey!, model);
              if (isFirst) options.onFirstModel?.(model);
              options.onQueueChange?.({ readyCount, totalCount, activeOffset: offset, activeModel: model });
            },
            onProgress: progress => {
              if (!alive()) return;
              options.onItemProgress?.(offset, targetKey!, progress);
              if (isFirst) options.onFirstProgress?.(progress);
            },
          }, { offset, readyCount, totalCount, attempt, renewBudget });

          if (!alive() || isStopped(targetKey)) return;
          readyCount++;
          options.onItemReady?.(offset, chapter, targetKey, result);
          if (isFirst) options.onFirstReady?.(chapter, targetKey, result);
          options.onQueueChange?.({
            readyCount,
            totalCount,
            ...(offset + 1 < totalCount ? { activeOffset: offset + 1 } : {}),
          });
          break;
        } catch (error) {
          if (!alive()) return;
          if (isStopped(targetKey)) {
            options.onItemStopped?.(offset, targetKey);
            if (isFirst) options.onFirstStopped?.(targetKey);
            return;
          }
          if (isFirst) {
            options.onItemError?.(offset, targetKey, error);
            options.onFirstError?.(error, targetKey);
            return;
          }
          const plan = options.retryPlan?.(error, attempt, targetKey);
          if (!plan) {
            // Keep N+1 ready; stop advancing further lookahead on non-recoverable background error.
            options.onItemError?.(offset, targetKey, error);
            options.onQueueChange?.({ readyCount, totalCount });
            return;
          }
          attempt++;
          renewBudget = plan.renewBudget;
          options.onItemRetry?.(offset, targetKey, error, plan.delay);
          options.onQueueChange?.({
            readyCount,
            totalCount,
            activeOffset: offset,
            ...(lastModel ? { activeModel: lastModel } : {}),
            retrying: true,
          });
          await wait(plan.delay, signal);
          if (!alive() || isStopped(targetKey)) return;
        }
      }
    } catch (error) {
      if (!alive()) return;
      options.onItemError?.(offset, targetKey, error);
      if (isFirst) {
        options.onFirstError?.(error, targetKey);
      } else {
        options.onQueueChange?.({ readyCount, totalCount });
      }
      return;
    }
  }
}
