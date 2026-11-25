export class CloudRequestError extends Error {
  constructor(
    message: string,
    readonly kind: 'temporary' | 'access' | 'conflict' | 'blocked',
    readonly retryAfterMs = 0,
  ) {
    super(message);
  }
}

export function retryAfterMs(value: string | null): number {
  if (!value) return 0;
  const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(delay) ? Math.max(0, delay) : 0;
}

export function isTemporaryCloudStatus(status: number): boolean {
  return [408, 429, 500, 502, 503, 504].includes(status);
}

export async function retryCloudTransfer<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (!(error instanceof CloudRequestError) || error.kind !== 'temporary' || attempt >= 2 || error.retryAfterMs > 30_000) {
        throw error;
      }
      await new Promise(resolve => setTimeout(resolve, Math.max(1_000 * 2 ** attempt, error.retryAfterMs)));
    }
  }
}

export interface CloudSyncIssue {
  bookId: string;
  title: string;
  stage: 'snapshot' | 'original';
  kind: CloudRequestError['kind'];
  retryAfterMs: number;
  message: string;
  local?: { sha256: string; bytes: number };
}

export interface CloudSyncReport {
  snapshots: number;
  originals: number;
  issues: CloudSyncIssue[];
}
