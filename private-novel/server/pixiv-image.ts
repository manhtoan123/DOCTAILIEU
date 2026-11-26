const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const PXIMG_PATH_RE =
  /^\/(?:c\/[A-Za-z0-9_x-]+\/)?(?:img-original|img-master|novel-cover-original|novel-cover-master|novel-img|custom-thumb|user-profile)\/[A-Za-z0-9/_.-]+\.(?:png|jpe?g|webp|gif)$/i;

function failure(status: number, reason?: string): Response {
  const headers = new Headers({'Cache-Control': 'no-store'});
  if (reason) headers.set('X-Pixiv-Image-Error', reason);
  return new Response(null, {status, headers});
}

export function assertSafePixivImageUrl(rawUrl: string): URL {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || trimmed.length > 2000) throw new Error('invalid_url');
  const parsed = new URL(trimmed);
  if (
    parsed.protocol !== 'https:' ||
    parsed.hostname.toLowerCase() !== 'i.pximg.net' ||
    parsed.username ||
    parsed.password ||
    parsed.port ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error('blocked_url');
  }
  if (parsed.pathname.includes('..') || parsed.pathname.includes('//') || !PXIMG_PATH_RE.test(parsed.pathname)) {
    throw new Error('blocked_path');
  }
  return parsed;
}

async function readBoundedImage(response: Response): Promise<Blob> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('missing_body');
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_IMAGE_BYTES) throw new Error('too_large');
      chunks.push(new Uint8Array(value));
    }
    return new Blob(chunks);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function handlePixivImage(
  request: Request,
  upstream: typeof fetch = (input, init) => globalThis.fetch(input, init),
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, {status: 405, headers: {Allow: 'GET, HEAD'}});
  }
  const rawUrl = new URL(request.url).searchParams.get('url') ?? '';
  let target: URL;
  try {
    target = assertSafePixivImageUrl(rawUrl);
  } catch (cause) {
    return failure(400, cause instanceof Error ? cause.message : 'invalid_url');
  }

  try {
    const res = await upstream(target.href, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
      headers: {
        Referer: 'https://www.pixiv.net/',
        Accept: 'image/webp,image/png,image/jpeg,image/gif,*/*;q=0.5',
      },
    });
    const mime = (res.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
    if (!res.ok || !ALLOWED_MIME_TYPES.has(mime)) {
      await res.body?.cancel().catch(() => {});
      return failure(res.status === 404 ? 404 : 502, !res.ok ? `upstream_${res.status}` : 'invalid_mime');
    }
    const blob = await readBoundedImage(res);
    if (!blob.size) return failure(502, 'empty_image');
    const headers = {
      'Content-Type': mime,
      'Content-Length': String(blob.size),
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    };
    return new Response(request.method === 'HEAD' ? null : blob, {status: 200, headers});
  } catch (cause) {
    const reason = cause instanceof Error && cause.message === 'too_large' ? 'too_large' : 'fetch_failed';
    return failure(reason === 'too_large' ? 413 : 502, reason);
  }
}
