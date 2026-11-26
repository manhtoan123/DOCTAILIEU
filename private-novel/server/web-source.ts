import {handleCloudDeviceAuth, type CloudDeviceEnv} from './cloud-device-auth';
import {
  WebFetchError,
  assertSafeWebUrl,
  decodeHtmlEntities,
  extractBalancedTagInnerHtml,
  extractHtmlTitle,
  fetchAndExtractWebText,
  fetchWithSafeRedirects,
  stripBoilerplateTags,
} from './web-fetch';

export interface RemoteTocChapter {
  title: string;
  url: string;
  order: number;
}

const MAX_TOC_CHAPTERS = 10_000;

export function parseIxdzsBookUrl(url: URL): {host: string; bid: string} | null {
  const host = url.hostname.toLowerCase();
  if (!/(?:^|\.)ixdzs8\.com$/i.test(host)) return null;
  const match = /\/read\/(\d+)(?:\/|$)/i.exec(url.pathname);
  if (!match) return null;
  return {host, bid: match[1]};
}

export function parsePixivSeriesUrl(url: URL): string | null {
  const host = url.hostname.toLowerCase();
  if (host !== 'www.pixiv.net' && host !== 'pixiv.net') return null;
  const match = /\/novel\/series\/(\d+)(?:\/|$)/i.exec(url.pathname);
  return match ? match[1] : null;
}

export function parseIxdzsClistResponse(raw: string, host: string, bid: string): RemoteTocChapter[] {
  const parsed = JSON.parse(raw) as {data?: Array<{ordernum?: unknown; title?: unknown; ctype?: unknown}>} | Array<{ordernum?: unknown; title?: unknown; ctype?: unknown}>;
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.data) ? parsed.data : null;
  if (!list) throw new Error('Invalid clist payload');
  const seen = new Set<string>();
  const chapters: RemoteTocChapter[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const ctype = item.ctype !== undefined ? String(item.ctype) : '0';
    if (ctype !== '0') continue;
    const ordernum = item.ordernum !== undefined && item.ordernum !== null ? String(item.ordernum).trim() : '';
    const title = typeof item.title === 'string' ? item.title.replace(/\s+/g, ' ').trim() : '';
    if (!ordernum || !/^\d+$/.test(ordernum) || !title) continue;
    const chapterUrl = `https://${host}/read/${bid}/p${ordernum}.html`;
    if (seen.has(chapterUrl)) continue;
    seen.add(chapterUrl);
    chapters.push({title, url: chapterUrl, order: chapters.length});
    if (chapters.length >= MAX_TOC_CHAPTERS) break;
  }
  return chapters;
}

export function extractTocAnchorsFromHtml(html: string, baseUrl: string, pathPrefix?: string): RemoteTocChapter[] {
  const scrubbed = stripBoilerplateTags(html);
  const containerSelectors = [
    /<div\b[^>]*(?:id|class)\s*=\s*["'][^"']*\b(?:listmain|chapter-list|chapterlist|zjlist|chapters|list)\b[^"']*["'][^>]*>/i,
    /<ul\b[^>]*class\s*=\s*["'][^"']*\b(?:u-chapter|list-chapter|chapter-list)\b[^"']*["'][^>]*>/i,
    /<dl\b[^>]*>/i,
  ];
  let scope = '';
  for (const selector of containerSelectors) {
    const inner = extractBalancedTagInnerHtml(scrubbed, selector);
    if (inner && (inner.match(/<a\b/gi)?.length ?? 0) >= 2) {
      scope = inner;
      break;
    }
  }
  if (!scope) scope = scrubbed;

  const base = new URL(baseUrl);
  const rawLinks: RemoteTocChapter[] = [];
  const linkRe = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (const match of scope.matchAll(linkRe)) {
    const href = match[1].trim();
    if (!href || href.startsWith('#') || /^(?:javascript|mailto):/i.test(href)) continue;
    let resolved: URL;
    try {
      resolved = new URL(href, base);
    } catch {
      continue;
    }
    if (resolved.hostname.toLowerCase() !== base.hostname.toLowerCase()) continue;
    if (pathPrefix && !resolved.pathname.startsWith(pathPrefix)) continue;
    const title = decodeHtmlEntities(match[2].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (!title) continue;
    rawLinks.push({title, url: resolved.href, order: rawLinks.length});
    if (rawLinks.length >= MAX_TOC_CHAPTERS * 2) break;
  }

  // Many Chinese novel TOC pages list the "Latest 12 chapters" block first and the full chapter
  // list after. Keeping the last occurrence per URL or dropping duplicated leading slice avoids inverting order.
  const counts = new Map<string, number>();
  for (const item of rawLinks) counts.set(item.url, (counts.get(item.url) ?? 0) + 1);
  let skipLeadingDuplicates = true;
  const seen = new Set<string>();
  const deduped: RemoteTocChapter[] = [];
  for (const item of rawLinks) {
    if (skipLeadingDuplicates && (counts.get(item.url) ?? 0) > 1) {
      // Wait until the full list reaches unique earlier chapters before locking in order.
      counts.set(item.url, (counts.get(item.url) ?? 1) - 1);
      continue;
    }
    skipLeadingDuplicates = false;
    if (seen.has(item.url)) continue;
    seen.add(item.url);
    deduped.push({title: item.title, url: item.url, order: deduped.length});
    if (deduped.length >= MAX_TOC_CHAPTERS) break;
  }
  if (!deduped.length && rawLinks.length) {
    for (const item of rawLinks) {
      if (seen.has(item.url)) continue;
      seen.add(item.url);
      deduped.push({title: item.title, url: item.url, order: deduped.length});
      if (deduped.length >= MAX_TOC_CHAPTERS) break;
    }
  }
  return deduped;
}

export async function fetchRemoteToc(
  rawUrl: string,
  upstream?: typeof fetch,
): Promise<{title: string; finalUrl: string; chapters: RemoteTocChapter[]}> {
  const parsed = assertSafeWebUrl(rawUrl);

  const ixdzs = parseIxdzsBookUrl(parsed);
  if (ixdzs) {
    const basePageUrl = `https://${ixdzs.host}/read/${ixdzs.bid}/`;
    const clistRes = await fetchWithSafeRedirects(`https://${ixdzs.host}/novel/clist/`, {
      method: 'POST',
      body: `bid=${encodeURIComponent(ixdzs.bid)}`,
      upstream,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: basePageUrl,
      },
    });
    if (clistRes.status === 401 || clistRes.status === 403 || clistRes.status === 429) {
      throw new WebFetchError(
        'upstream_blocked',
        `ixdzs8.com từ chối tải từ máy chủ (HTTP ${clistRes.status}). Hãy cài tiện ích STV17 trên trình duyệt, mở link nguồn rồi bấm kiểm tra lại.`,
        502,
        clistRes.status,
      );
    }
    if (clistRes.ok) {
      try {
        const chapters = parseIxdzsClistResponse(clistRes.text, ixdzs.host, ixdzs.bid);
        if (chapters.length) {
          return {title: `ixdzs8 #${ixdzs.bid}`, finalUrl: basePageUrl, chapters};
        }
      } catch {
        // Fall through to HTML parsing of the book TOC page.
      }
    }
    const htmlRes = await fetchWithSafeRedirects(basePageUrl, {upstream});
    if (htmlRes.status === 401 || htmlRes.status === 403 || htmlRes.status === 429) {
      throw new WebFetchError(
        'upstream_blocked',
        `ixdzs8.com từ chối tải từ máy chủ (HTTP ${htmlRes.status}). Hãy cài tiện ích STV17 trên trình duyệt, mở link nguồn rồi bấm kiểm tra lại.`,
        502,
        htmlRes.status,
      );
    }
    if (!htmlRes.ok) {
      throw new WebFetchError('upstream_error', `ixdzs8.com trả lỗi HTTP ${htmlRes.status}.`, 502, htmlRes.status);
    }
    const chapters = extractTocAnchorsFromHtml(htmlRes.text, htmlRes.finalUrl, `/read/${ixdzs.bid}/p`);
    if (!chapters.length) {
      throw new WebFetchError('toc_empty', 'Không đọc được danh sách chương từ ixdzs8.com.', 422);
    }
    return {
      title: extractHtmlTitle(htmlRes.text) || `ixdzs8 #${ixdzs.bid}`,
      finalUrl: htmlRes.finalUrl,
      chapters,
    };
  }

  const seriesId = parsePixivSeriesUrl(parsed);
  if (seriesId) {
    const chapters: RemoteTocChapter[] = [];
    let lastOrder = 0;
    let seriesTitle = `Pixiv Series #${seriesId}`;
    for (let page = 0; page < 100; page++) {
      const apiUrl = `https://www.pixiv.net/ajax/novel/series_content/${seriesId}?limit=30&last_order=${lastOrder}&order_by=asc&lang=zh`;
      const res = await fetchWithSafeRedirects(apiUrl, {
        upstream,
        headers: {
          Accept: 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          Referer: `https://www.pixiv.net/novel/series/${seriesId}`,
        },
      });
      if (res.status === 401 || res.status === 403) {
        throw new WebFetchError(
          'upstream_blocked',
          'Pixiv yêu cầu đăng nhập hoặc chặn tải danh sách series từ máy chủ. Hãy cài tiện ích STV17 trên trình duyệt.',
          502,
          res.status,
        );
      }
      if (!res.ok) {
        throw new WebFetchError('upstream_error', `Pixiv series API trả lỗi HTTP ${res.status}.`, 502, res.status);
      }
      const data = JSON.parse(res.text) as {
        error?: boolean;
        message?: string;
        body?: {
          series?: {title?: string};
          page?: {seriesContents?: Array<{id?: string | number; title?: string}>};
        };
      };
      if (data.error) {
        throw new WebFetchError('upstream_error', data.message || 'Pixiv series API báo lỗi.', 502);
      }
      if (data.body?.series?.title) seriesTitle = data.body.series.title;
      const items = data.body?.page?.seriesContents ?? [];
      if (!items.length) break;
      for (const item of items) {
        const id = item.id !== undefined && item.id !== null ? String(item.id) : '';
        if (!/^\d+$/.test(id)) continue;
        chapters.push({
          title: String(item.title || `Phần ${chapters.length + 1}`).trim(),
          url: `https://www.pixiv.net/novel/show.php?id=${id}`,
          order: chapters.length,
        });
      }
      if (items.length < 30 || chapters.length >= MAX_TOC_CHAPTERS) break;
      lastOrder += items.length;
    }
    if (!chapters.length) {
      throw new WebFetchError('toc_empty', 'Series Pixiv này chưa có chương nào.', 422);
    }
    return {title: seriesTitle, finalUrl: parsed.href, chapters};
  }

  const res = await fetchWithSafeRedirects(parsed.href, {upstream});
  if (res.status === 401 || res.status === 403 || res.status === 429) {
    throw new WebFetchError(
      'upstream_blocked',
      `Trang nguồn (${parsed.hostname}) từ chối tải từ máy chủ (HTTP ${res.status}). Hãy cài tiện ích STV17 trên trình duyệt.`,
      502,
      res.status,
    );
  }
  if (!res.ok) {
    throw new WebFetchError('upstream_error', `Trang nguồn trả lỗi HTTP ${res.status}.`, 502, res.status);
  }
  const finalParsed = new URL(res.finalUrl);
  const chapters = extractTocAnchorsFromHtml(res.text, res.finalUrl);
  if (!chapters.length) {
    throw new WebFetchError('toc_empty', 'Không tìm thấy danh sách chương trên trang nguồn.', 422);
  }
  return {
    title: extractHtmlTitle(res.text) || finalParsed.hostname,
    finalUrl: res.finalUrl,
    chapters,
  };
}

export async function handleWebSource(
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
    let body: {action?: unknown; url?: unknown};
    try {
      const raw = await request.text();
      if (raw.length > 8192) {
        return Response.json({error: 'invalid_body', message: 'Dữ liệu yêu cầu quá lớn.'}, {status: 413});
      }
      body = JSON.parse(raw);
    } catch {
      return Response.json({error: 'invalid_body', message: 'JSON không hợp lệ.'}, {status: 400});
    }
    const action = body?.action;
    if ((action !== 'toc' && action !== 'chapter') || typeof body?.url !== 'string') {
      return Response.json({error: 'invalid_request', message: 'Thiếu action (toc/chapter) hoặc URL.'}, {status: 400});
    }
    try {
      if (action === 'toc') {
        const toc = await fetchRemoteToc(body.url, upstream);
        return Response.json({ok: true, action: 'toc', ...toc}, {headers: {'Cache-Control': 'no-store'}});
      }
      const chapter = await fetchAndExtractWebText(body.url, upstream);
      return Response.json(
        {ok: true, action: 'chapter', title: chapter.title, text: chapter.text, finalUrl: chapter.finalUrl},
        {headers: {'Cache-Control': 'no-store'}},
      );
    } catch (cause) {
      if (cause instanceof WebFetchError) {
        return Response.json(
          {
            ok: false,
            action,
            error: cause.code,
            message: cause.message,
            ...(cause.upstreamStatus ? {status: cause.upstreamStatus} : {}),
          },
          {status: cause.status, headers: {'Cache-Control': 'no-store'}},
        );
      }
      return Response.json(
        {ok: false, action, error: 'web_source_failed', message: 'Không thể đọc dữ liệu từ nguồn truyện.'},
        {status: 502, headers: {'Cache-Control': 'no-store'}},
      );
    }
  });
}
