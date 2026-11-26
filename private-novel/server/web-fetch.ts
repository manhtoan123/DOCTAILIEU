import {handleCloudDeviceAuth, type CloudDeviceEnv} from './cloud-device-auth';

export const MAX_WEB_FETCH_BYTES = 2 * 1024 * 1024;
export const WEB_FETCH_TIMEOUT_MS = 12_000;
const MAX_REDIRECTS = 3;
const MAX_WEB_IMAGES = 40;
const MAX_ILLUST_LOOKUPS = 15;

export interface WebFetchImage {
  id: string;
  url: string;
  alt?: string;
  kind: 'embedded' | 'illust' | 'cover' | 'web';
}

const DEFAULT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json,text/plain;q=0.8,*/*;q=0.7',
};

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  middot: '·',
  copy: '©',
};

export class WebFetchError extends Error {
  status: number;
  code: string;
  upstreamStatus?: number;

  constructor(code: string, message: string, status = 400, upstreamStatus?: number) {
    super(message);
    this.code = code;
    this.status = status;
    this.upstreamStatus = upstreamStatus;
  }
}

function isBlockedIpv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4 || !parts.every(p => /^\d{1,3}$/.test(p))) return false;
  if (parts.some(p => p.length > 1 && p.startsWith('0'))) return true; // Octal ambiguity
  const nums = parts.map(Number);
  if (nums.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = nums;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

export function assertSafeWebUrl(rawUrl: string): URL {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || trimmed.length > 2000) {
    throw new WebFetchError('invalid_url', 'Địa chỉ URL không hợp lệ.', 400);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new WebFetchError('invalid_url', 'Địa chỉ URL không hợp lệ.', 400);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new WebFetchError('invalid_url', 'Chỉ hỗ trợ liên kết http:// hoặc https://.', 400);
  }
  if (parsed.username || parsed.password) {
    throw new WebFetchError('invalid_url', 'URL không được chứa thông tin đăng nhập.', 400);
  }
  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    throw new WebFetchError('blocked_host', 'Cổng mạng của URL không được phép.', 400);
  }
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '').replace(/^\[|\]$/g, '');
  if (!host) {
    throw new WebFetchError('invalid_url', 'Tên miền URL không hợp lệ.', 400);
  }
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa') ||
    host.endsWith('.localdomain')
  ) {
    throw new WebFetchError('blocked_host', 'Không được phép truy cập địa chỉ nội bộ.', 400);
  }
  // Reject raw IPv6 literals (covers ::1, fc00::/7, fe80::/10, ::ffff:127.0.0.1, etc.)
  if (host.includes(':')) {
    throw new WebFetchError('blocked_host', 'Không hỗ trợ truy cập trực tiếp địa chỉ IPv6.', 400);
  }
  // Reject integer / hex single-label hosts and single-label internal hostnames
  if (/^(?:\d+|0x[0-9a-f]+)$/i.test(host) || !host.includes('.')) {
    throw new WebFetchError('blocked_host', 'Tên miền phải là địa chỉ công khai hợp lệ.', 400);
  }
  if (isBlockedIpv4(host)) {
    throw new WebFetchError('blocked_host', 'Không được phép truy cập địa chỉ IP nội bộ hoặc riêng tư.', 400);
  }
  return parsed;
}

function normalizeCharset(raw?: string | null): string {
  const value = (raw || '').trim().toLowerCase().replace(/^["']|["']$/g, '');
  if (!value) return '';
  if (value === 'gbk' || value === 'gb2312' || value === 'gb-2312' || value === 'gb_2312-80' || value === 'x-gbk') {
    return 'gb18030';
  }
  if (value === 'utf8') return 'utf-8';
  return value;
}

export function decodeHtmlBytes(bytes: Uint8Array, contentType = ''): string {
  const headerCharset = normalizeCharset(/charset\s*=\s*([^\s;]+)/i.exec(contentType)?.[1]);
  if (headerCharset) {
    try {
      return new TextDecoder(headerCharset, {fatal: false, ignoreBOM: false}).decode(bytes);
    } catch {
      // Fallback below
    }
  }
  const headAscii = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.byteLength, 2048)));
  const metaCharset = normalizeCharset(
    /<meta[^>]+charset\s*=\s*["']?\s*([A-Za-z0-9_-]+)/i.exec(headAscii)?.[1] ??
      /<meta[^>]+content\s*=\s*["'][^"']*charset\s*=\s*([A-Za-z0-9_-]+)/i.exec(headAscii)?.[1],
  );
  if (metaCharset && metaCharset !== 'utf-8') {
    try {
      return new TextDecoder(metaCharset, {fatal: false, ignoreBOM: false}).decode(bytes);
    } catch {
      // Fallback below
    }
  }
  try {
    return new TextDecoder('utf-8', {fatal: true, ignoreBOM: false}).decode(bytes);
  } catch {
    try {
      return new TextDecoder('gb18030', {fatal: false, ignoreBOM: false}).decode(bytes);
    } catch {
      return new TextDecoder('utf-8', {fatal: false, ignoreBOM: false}).decode(bytes);
    }
  }
}

async function readBoundedBytes(response: Response, maxBytes: number): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        throw new WebFetchError('response_too_large', 'Trang web vượt quá giới hạn dung lượng 2 MB.', 413);
      }
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

export async function fetchWithSafeRedirects(
  rawUrl: string,
  options: {
    method?: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: string;
    upstream?: typeof fetch;
    maxBytes?: number;
    timeoutMs?: number;
  } = {},
): Promise<{status: number; ok: boolean; finalUrl: string; contentType: string; text: string}> {
  const upstream = options.upstream ?? ((input, init) => globalThis.fetch(input, init));
  const maxBytes = options.maxBytes ?? MAX_WEB_FETCH_BYTES;
  const timeoutMs = options.timeoutMs ?? WEB_FETCH_TIMEOUT_MS;

  let current = assertSafeWebUrl(rawUrl);
  let method = options.method ?? 'GET';
  let body = options.body;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let response: Response;
    try {
      response = await upstream(current.href, {
        method,
        body: method === 'POST' ? body : undefined,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          ...DEFAULT_HEADERS,
          ...options.headers,
        },
      });
    } catch (cause) {
      if (cause instanceof WebFetchError) throw cause;
      const msg = cause instanceof Error && cause.name === 'TimeoutError'
        ? 'Kết nối trang nguồn quá thời gian chờ.'
        : 'Không thể kết nối tới trang nguồn.';
      throw new WebFetchError('upstream_network', msg, 502);
    }

    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => {});
      const location = response.headers.get('Location');
      if (!location) {
        throw new WebFetchError('redirect_error', 'Trang nguồn chuyển hướng không hợp lệ.', 502);
      }
      if (hop === MAX_REDIRECTS) {
        throw new WebFetchError('too_many_redirects', 'Trang nguồn chuyển hướng quá nhiều lần.', 502);
      }
      current = assertSafeWebUrl(new URL(location, current).href);
      if (response.status === 301 || response.status === 302 || response.status === 303) {
        method = 'GET';
        body = undefined;
      }
      continue;
    }

    const contentType = response.headers.get('Content-Type') ?? '';
    const bytes = await readBoundedBytes(response, maxBytes);
    const text = decodeHtmlBytes(bytes, contentType);
    return {
      status: response.status,
      ok: response.ok,
      finalUrl: current.href,
      contentType,
      text,
    };
  }

  throw new WebFetchError('too_many_redirects', 'Trang nguồn chuyển hướng quá nhiều lần.', 502);
}

export function cleanPixivNovelMarkup(raw = ''): string {
  let text = String(raw).replace(/\r\n?/g, '\n');
  text = text.replace(/\[chapter:([^\]]*)\]/gi, (_, ch: string) => {
    const cleanCh = ch.trim();
    return cleanCh ? `\n\n${cleanCh}\n\n` : '\n\n';
  });
  text = text
    .replace(/\[newpage\]/gi, '\n\n')
    .replace(/\[uploadedimage:[^\]]*\]/gi, '')
    .replace(/\[pixivimage:[^\]]*\]/gi, '')
    .replace(/\[jump:[^\]]*\]/gi, '');
  text = text
    .replace(/\[\[rb:([^>\]]+?)\s*>\s*[^\]]*?\]\]/gi, (_, base: string) => base.trim())
    .replace(/\[rb:([^>\]]+?)\s*>\s*[^\]]*?\]/gi, (_, base: string) => base.trim());
  text = text.replace(/\[\[emphasismark:([^>\]]+?)\s*>\s*[^\]]*?\]\]/gi, (_, base: string) => base.trim());
  text = text.replace(/\[\[jumpuri:([^>\]]+?)\s*>\s*([^\]]+?)\]\]/gi, (_, label: string, url: string) => {
    const l = label.trim();
    const u = url.trim();
    return u ? `${l} (${u})` : l;
  });
  for (let pass = 0; pass < 3; pass++) {
    const next = text.replace(/\[(?:b|i):([^\[\]]+)\]/gi, '$1');
    if (next === text) break;
    text = next;
  }
  return text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function pickSafePximgUrl(candidates: readonly (string | undefined)[]): string {
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === 'i.pximg.net') {
        return parsed.href;
      }
    } catch {
      // Ignore invalid URL
    }
  }
  return '';
}

function collectPixivIllustIds(rawContent: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const match of rawContent.matchAll(/\[pixivimage:(\d+)(?:-\d+)?\]/gi)) {
    const id = match[1];
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= MAX_ILLUST_LOOKUPS) break;
  }
  return ids;
}

function extractPixivNovelWithImages(
  body: {
    title?: string;
    content?: string;
    coverUrl?: string;
    textEmbeddedImages?: Record<string, {urls?: Record<string, string | undefined>}>;
  },
  illustPagesById: Record<string, Array<{urls?: Record<string, string | undefined>}>>,
): {text: string; images: WebFetchImage[]} {
  const raw = String(body.content || '');
  const embeddedMap = body.textEmbeddedImages && typeof body.textEmbeddedImages === 'object' ? body.textEmbeddedImages : {};
  const images: WebFetchImage[] = [];
  const seenIds = new Set<string>();

  const pushImage = (item: WebFetchImage): boolean => {
    if (!item.id || !item.url || images.length >= MAX_WEB_IMAGES) return false;
    if (!seenIds.has(item.id)) {
      seenIds.add(item.id);
      images.push(item);
    }
    return true;
  };

  const coverUrl = pickSafePximgUrl([body.coverUrl]);
  if (coverUrl) {
    pushImage({
      id: 'pixiv-cover',
      url: coverUrl,
      alt: String(body.title || 'Ảnh bìa Pixiv').trim(),
      kind: 'cover',
    });
  }

  let marked = raw.replace(/\r\n?/g, '\n');
  marked = marked.replace(/\[uploadedimage:([A-Za-z0-9_-]+)\]/gi, (_, uploadId: string) => {
    const urls = embeddedMap[uploadId]?.urls ?? {};
    const url = pickSafePximgUrl([urls['1200x1200'], urls.medium, urls.original, urls['480mw'], urls.small]);
    if (!url) return '';
    const id = `pixiv-up-${uploadId}`;
    if (!pushImage({id, url, alt: `Minh họa #${uploadId}`, kind: 'embedded'})) return '';
    return `\n\n[[IMG:${id}]]\n\n`;
  });

  marked = marked.replace(/\[pixivimage:(\d+)(?:-(\d+))?\]/gi, (_, illustId: string, pageRaw?: string) => {
    const pageNum = Math.max(1, parseInt(pageRaw || '1', 10) || 1);
    const pages = illustPagesById[illustId] ?? [];
    const urls = (pages[pageNum - 1] ?? pages[0])?.urls ?? {};
    const url = pickSafePximgUrl([urls.regular, urls.original, urls.small]);
    if (!url) return '';
    const id = `pixiv-il-${illustId}-${pageNum}`;
    if (!pushImage({id, url, alt: `Pixiv illust ${illustId}`, kind: 'illust'})) return '';
    return `\n\n[[IMG:${id}]]\n\n`;
  });

  return {text: cleanPixivNovelMarkup(marked), images};
}

export function extractPixivNovelId(url: URL): string | null {
  const host = url.hostname.toLowerCase();
  if (host !== 'www.pixiv.net' && host !== 'pixiv.net') return null;
  if (!/(?:^|\/)novel\/show\.php$/i.test(url.pathname)) return null;
  const id = url.searchParams.get('id');
  return id && /^\d+$/.test(id) ? id : null;
}

export function decodeHtmlEntities(html: string): string {
  return String(html || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (full, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    if (entity.startsWith('#')) {
      const code = parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? full;
  });
}

/** Extract the inner HTML of the first tag matching openTagRegex using balanced tag counting. */
export function extractBalancedTagInnerHtml(html: string, openTagRegex: RegExp): string | null {
  const match = openTagRegex.exec(html);
  if (!match || match.index === undefined) return null;
  const fullOpen = match[0];
  const tagNameMatch = /^<([a-z0-9]+)/i.exec(fullOpen);
  if (!tagNameMatch) return null;
  const tagName = tagNameMatch[1].toLowerCase();
  const contentStart = match.index + fullOpen.length;

  const tagRe = new RegExp(`<(\\/)?${tagName}(?=[\\s>/])[^>]*>`, 'gi');
  tagRe.lastIndex = contentStart;
  let depth = 1;
  for (;;) {
    const token = tagRe.exec(html);
    if (!token) return html.slice(contentStart);
    if (token[1] === '/') {
      depth--;
      if (depth === 0) return html.slice(contentStart, token.index);
    } else if (!token[0].endsWith('/>')) {
      depth++;
    }
  }
}

export function stripBoilerplateTags(html: string): string {
  return String(html || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|iframe|template|form|nav|header|footer|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
}

export function htmlFragmentToText(fragment: string): string {
  const cleaned = stripBoilerplateTags(fragment)
    .replace(/<p\b[^>]*class\s*=\s*["'][^"']*\babg\b[^"']*["'][^>]*>[\s\S]*?<\/p>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr|blockquote|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, '');

  const lines = decodeHtmlEntities(cleaned)
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map(line => line.replace(/[ \t]+/g, ' ').trim())
    .filter(line => !/^(?:爱下电子书|请记住本书首发域名|手机版阅读网址|最新章节推荐地址|章节报错)/.test(line));

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function extractHtmlTitle(html: string): string {
  const h1 = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1];
  if (h1) {
    const cleanH1 = decodeHtmlEntities(h1.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (cleanH1) return cleanH1;
  }
  const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '';
  return decodeHtmlEntities(title.replace(/<[^>]+>/g, ''))
    .replace(/\s*[-_|–—]\s*[^-_|\n]{1,40}$/u, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractAttr(attrs: string, name: string): string {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = re.exec(attrs);
  return decodeHtmlEntities((m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim());
}

function htmlFragmentToArticleParts(fragment: string, baseUrl?: URL): {text: string; images: WebFetchImage[]} {
  const images: WebFetchImage[] = [];
  const seenUrls = new Set<string>();
  const withMarkers = stripBoilerplateTags(fragment).replace(/<img\b([^>]*)>/gi, (_full, attrs: string) => {
    if (images.length >= MAX_WEB_IMAGES) return '';
    const rawSrc =
      extractAttr(attrs, 'data-original') ||
      extractAttr(attrs, 'data-src') ||
      extractAttr(attrs, 'src');
    if (!rawSrc || /^data:/i.test(rawSrc) || /(?:1x1|spacer|pixel|favicon|emoji)/i.test(rawSrc)) return '';
    const w = extractAttr(attrs, 'width');
    const h = extractAttr(attrs, 'height');
    if (w === '1' || h === '1') return '';
    let resolved: URL;
    try {
      resolved = assertSafeWebUrl(baseUrl ? new URL(rawSrc, baseUrl).href : rawSrc);
    } catch {
      return '';
    }
    if (seenUrls.has(resolved.href)) return '';
    seenUrls.add(resolved.href);
    const id = `web-img-${images.length + 1}`;
    const alt = extractAttr(attrs, 'alt');
    images.push({id, url: resolved.href, ...(alt ? {alt} : {}), kind: 'web'});
    return `\n\n[[IMG:${id}]]\n\n`;
  });
  return {text: htmlFragmentToText(withMarkers), images};
}

export function extractChineseWebArticle(html: string, url?: URL): {title: string; text: string; images?: WebFetchImage[]} {
  const title = extractHtmlTitle(html);
  const bodySource = extractBalancedTagInnerHtml(html, /<body\b[^>]*>/i) ?? html;
  const scrubbed = stripBoilerplateTags(bodySource);

  const preferredSelectors: RegExp[] = [
    /<article\b[^>]*class\s*=\s*["'][^"']*\bpage-content\b[^"']*["'][^>]*>/i,
    /<article\b[^>]*>/i,
    /<div\b[^>]*(?:id|class)\s*=\s*["'][^"']*\b(?:chaptercontent|read-content|page-content|txtnav|BookText|nr1?|content)\b[^"']*["'][^>]*>/i,
    /<main\b[^>]*>/i,
  ];

  for (const selector of preferredSelectors) {
    const fragment = extractBalancedTagInnerHtml(scrubbed, selector);
    if (!fragment) continue;
    const {text, images} = htmlFragmentToArticleParts(fragment, url);
    if (text.length >= 20 || images.length > 0) {
      return {title, text, ...(images.length ? {images} : {})};
    }
  }

  // Fallback: collect paragraphs with highest CJK density or plain body text.
  const paragraphs = [...scrubbed.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map(m => htmlFragmentToText(m[1]))
    .filter(p => p.length > 0 && (/[\u3400-\u9FBF]/u.test(p) || p.length >= 15));
  if (paragraphs.length >= 2) {
    return {title, text: paragraphs.join('\n\n')};
  }

  const fallback = htmlFragmentToArticleParts(scrubbed, url);
  return {title, text: fallback.text, ...(fallback.images.length ? {images: fallback.images} : {})};
}

export async function fetchAndExtractWebText(
  rawUrl: string,
  upstream?: typeof fetch,
): Promise<{
  title: string;
  text: string;
  finalUrl: string;
  site: string;
  authorName?: string;
  seriesTitle?: string;
  images?: WebFetchImage[];
}> {
  const parsed = assertSafeWebUrl(rawUrl);
  const pixivId = extractPixivNovelId(parsed);

  if (pixivId) {
    const apiUrl = `https://www.pixiv.net/ajax/novel/${pixivId}?lang=zh`;
    const res = await fetchWithSafeRedirects(apiUrl, {
      upstream,
      headers: {
        Accept: 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: `https://www.pixiv.net/novel/show.php?id=${pixivId}`,
      },
    });
    if (res.status === 401 || res.status === 403) {
      throw new WebFetchError(
        'needs_extension',
        'Pixiv yêu cầu đăng nhập hoặc chặn tải từ máy chủ. Hãy cài tiện ích STV17 trên trình duyệt hoặc dùng nút "Dịch tạm" trực tiếp trên trang Pixiv.',
        502,
        res.status,
      );
    }
    if (res.status === 404) {
      throw new WebFetchError('not_found', 'Không tìm thấy truyện Pixiv này (404).', 404, 404);
    }
    if (!res.ok) {
      throw new WebFetchError('upstream_error', `Pixiv API trả lỗi HTTP ${res.status}.`, 502, res.status);
    }
    let json: {
      error?: boolean;
      message?: string;
      body?: {
        title?: string;
        userName?: string;
        seriesNavData?: {title?: string};
        content?: string;
        coverUrl?: string;
        textEmbeddedImages?: Record<string, {urls?: Record<string, string | undefined>}>;
      };
    };
    try {
      json = JSON.parse(res.text);
    } catch {
      throw new WebFetchError('invalid_upstream', 'Pixiv API trả dữ liệu không hợp lệ.', 502);
    }
    if (json.error || !json.body?.content) {
      throw new WebFetchError(
        'needs_extension',
        json.message || 'Không đọc được nội dung novel từ Pixiv.',
        502,
      );
    }
    const illustIds = collectPixivIllustIds(json.body.content);
    const illustPagesById: Record<string, Array<{urls?: Record<string, string | undefined>}>> = {};
    if (illustIds.length > 0) {
      await Promise.all(
        illustIds.map(async illustId => {
          try {
            const illRes = await fetchWithSafeRedirects(
              `https://www.pixiv.net/ajax/illust/${illustId}/pages?lang=zh`,
              {
                upstream,
                headers: {
                  Accept: 'application/json',
                  'X-Requested-With': 'XMLHttpRequest',
                  Referer: `https://www.pixiv.net/novel/show.php?id=${pixivId}`,
                },
              },
            );
            if (!illRes.ok) return;
            const illJson = JSON.parse(illRes.text) as {error?: boolean; body?: Array<{urls?: Record<string, string | undefined>}>};
            if (!illJson.error && Array.isArray(illJson.body)) {
              illustPagesById[illustId] = illJson.body;
            }
          } catch {
            // Best-effort illust resolution
          }
        }),
      );
    }

    const title = String(json.body.title || '').trim();
    const authorName = String(json.body.userName || '').trim();
    const seriesTitle = String(json.body.seriesNavData?.title || '').trim();
    const rich = extractPixivNovelWithImages(json.body, illustPagesById);
    const fullText = title ? `【${title}】\n\n${rich.text}`.trim() : rich.text;
    return {
      title: title || `Pixiv #${pixivId}`,
      text: fullText,
      finalUrl: parsed.href,
      site: 'pixiv',
      ...(authorName ? {authorName} : {}),
      ...(seriesTitle ? {seriesTitle} : {}),
      ...(rich.images.length ? {images: rich.images} : {}),
    };
  }

  const res = await fetchWithSafeRedirects(parsed.href, {upstream});
  if (res.status === 401 || res.status === 403 || res.status === 429) {
    throw new WebFetchError(
      'upstream_blocked',
      `Trang nguồn (${parsed.hostname}) từ chối tải từ máy chủ (HTTP ${res.status}). Hãy cài tiện ích STV17 trên trình duyệt để lấy trực tiếp bằng phiên duyệt web.`,
      502,
      res.status,
    );
  }
  if (!res.ok) {
    throw new WebFetchError('upstream_error', `Trang nguồn trả lỗi HTTP ${res.status}.`, 502, res.status);
  }

  const finalParsed = new URL(res.finalUrl);
  if (/^text\/plain/i.test(res.contentType)) {
    return {
      title: finalParsed.pathname.split('/').pop() || finalParsed.hostname,
      text: res.text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim(),
      finalUrl: res.finalUrl,
      site: finalParsed.hostname,
    };
  }

  const extracted = extractChineseWebArticle(res.text, finalParsed);
  if (!extracted.text && !extracted.images?.length) {
    throw new WebFetchError('empty_content', 'Không trích xuất được nội dung văn bản từ trang này.', 422);
  }
  return {
    title: extracted.title || finalParsed.hostname,
    text: extracted.text,
    finalUrl: res.finalUrl,
    site: finalParsed.hostname,
    ...(extracted.images?.length ? {images: extracted.images} : {}),
  };
}

export async function handleWebFetch(
  request: Request,
  env: CloudDeviceEnv,
  upstream?: typeof fetch,
): Promise<Response> {
  return handleCloudDeviceAuth(request, env, async () => {
    if (request.method !== 'POST') {
      return new Response(null, {status: 405, headers: {Allow: 'POST'}});
    }
    if (!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') ?? '')) {
      return Response.json({error: 'invalid_content_type', message: 'Yêu cầu phải ở định dạng JSON.'}, {status: 415});
    }
    let body: {url?: unknown};
    try {
      const raw = await request.text();
      if (raw.length > 8192) {
        return Response.json({error: 'invalid_body', message: 'Dữ liệu yêu cầu quá lớn.'}, {status: 413});
      }
      body = JSON.parse(raw);
    } catch {
      return Response.json({error: 'invalid_body', message: 'JSON không hợp lệ.'}, {status: 400});
    }
    if (typeof body?.url !== 'string') {
      return Response.json({error: 'invalid_url', message: 'Thiếu địa chỉ URL cần tải.'}, {status: 400});
    }
    try {
      const result = await fetchAndExtractWebText(body.url, upstream);
      return Response.json({ok: true, ...result}, {headers: {'Cache-Control': 'no-store'}});
    } catch (cause) {
      if (cause instanceof WebFetchError) {
        return Response.json(
          {
            ok: false,
            error: cause.code,
            message: cause.message,
            ...(cause.upstreamStatus ? {status: cause.upstreamStatus} : {}),
          },
          {status: cause.status, headers: {'Cache-Control': 'no-store'}},
        );
      }
      return Response.json(
        {ok: false, error: 'web_fetch_failed', message: 'Không thể tải nội dung từ liên kết này.'},
        {status: 502, headers: {'Cache-Control': 'no-store'}},
      );
    }
  });
}
