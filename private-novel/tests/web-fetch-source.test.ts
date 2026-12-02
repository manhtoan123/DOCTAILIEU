import 'fake-indexeddb/auto';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {D1Database} from '@cloudflare/workers-types';
import {
  assertSafeWebUrl,
  cleanPixivNovelMarkup,
  decodeHtmlBytes,
  extractChineseWebArticle,
  handleWebFetch,
} from '../server/web-fetch';
import {
  extractTocAnchorsFromHtml,
  handleWebSource,
  parseIxdzsClistResponse,
} from '../server/web-source';
import {db, readyChapters} from '../src/core/db';
import {appendWebChapters} from '../src/features/import-export/services/chapter-append';
import {
  clearBookSource,
  matchNewRemoteChapters,
  readBookSource,
  saveBookSource,
} from '../src/features/import-export/services/web-story-source';

const mockCloudEnv = {
  DB: {} as unknown as D1Database,
  AUTH_PASSWORD_HASH: '',
  PUBLIC_LIBRARY: '1',
};

describe('Web Fetch, Web Source & Chapter Auto-Append', () => {
  beforeEach(async () => {
    vi.stubGlobal('location', {origin: 'https://thu-phong-private.pages.dev'});
    await db.delete();
    await db.open();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('blocks SSRF targets including loopback, private CIDR, IPv6, and unsafe redirects', async () => {
    for (const bad of [
      'http://localhost/admin',
      'http://127.0.0.1:8787/',
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.1/',
      'http://192.168.1.10/',
      'http://[::1]/',
      'https://example.com:8443/page',
      'ftp://example.com/file.txt',
      'https://user:pass@example.com/',
    ]) {
      expect(() => assertSafeWebUrl(bad)).toThrow();
    }

    const redirectFetch = vi.fn(async () =>
      new Response(null, {
        status: 302,
        headers: {Location: 'http://127.0.0.1/secret'},
      }),
    );

    const res = await handleWebFetch(
      new Request('https://thu-phong-private.pages.dev/api/web-fetch', {
        method: 'POST',
        headers: {
          Origin: 'https://thu-phong-private.pages.dev',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({url: 'https://public.example.com/redirect'}),
      }),
      mockCloudEnv,
      redirectFetch as unknown as typeof fetch,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({error: 'blocked_host'});
  });

  it('extracts Pixiv novels, GBK/UTF-8 Chinese HTML pages, and reports HTTP 403 cleanly', async () => {
    expect(
      cleanPixivNovelMarkup('[chapter:Phần 1][newpage][[rb:青葉 > あおば]][b:Đậm][uploadedimage:9]'),
    ).toBe('Phần 1\n\n青葉Đậm');

    const gbSample = new TextDecoder('utf-8').decode(
      new TextEncoder().encode('<html><head><title>Độ kiểm - Nguồn</title></head><body><h1>Chương 1</h1><div id="content"><p>Đoạn thứ nhất tiếng Trung rất dài.</p><p>Đoạn thứ hai tiếp nối.</p></div></body></html>'),
    );
    const article = extractChineseWebArticle(gbSample);
    expect(article.title).toBe('Chương 1');
    expect(article.text).toContain('Đoạn thứ nhất tiếng Trung rất dài.');
    expect(article.text).toContain('Đoạn thứ hai tiếp nối.');

    expect(decodeHtmlBytes(new TextEncoder().encode('<p>Xin chào</p>'), 'text/html; charset=utf-8')).toContain('Xin chào');

    const pixivUpstream = vi.fn(async () =>
      new Response(
        JSON.stringify({
          error: false,
          body: {title: 'Truyện Pixiv', content: '[chapter:Hồi 1]Nội dung chính.'},
        }),
        {status: 200, headers: {'Content-Type': 'application/json'}},
      ),
    );
    const pixivRes = await handleWebFetch(
      new Request('https://thu-phong-private.pages.dev/api/web-fetch', {
        method: 'POST',
        headers: {Origin: 'https://thu-phong-private.pages.dev', 'Content-Type': 'application/json'},
        body: JSON.stringify({url: 'https://www.pixiv.net/novel/show.php?id=999111'}),
      }),
      mockCloudEnv,
      pixivUpstream as unknown as typeof fetch,
    );
    expect(pixivRes.status).toBe(200);
    expect(await pixivRes.json()).toMatchObject({
      ok: true,
      title: 'Truyện Pixiv',
      site: 'pixiv',
      text: '【Truyện Pixiv】\n\nHồi 1\n\nNội dung chính.',
    });

    const blockedRes = await handleWebFetch(
      new Request('https://thu-phong-private.pages.dev/api/web-fetch', {
        method: 'POST',
        headers: {Origin: 'https://thu-phong-private.pages.dev', 'Content-Type': 'application/json'},
        body: JSON.stringify({url: 'https://ixdzs8.com/read/603821/p1.html'}),
      }),
      mockCloudEnv,
      (async () => new Response('Forbidden', {status: 403})) as unknown as typeof fetch,
    );
    expect(blockedRes.status).toBe(502);
    expect(await blockedRes.json()).toMatchObject({
      ok: false,
      error: 'upstream_blocked',
    });
  });

  it('parses ixdzs8 clist & HTML TOC fallback and Pixiv series TOC', async () => {
    const clist = parseIxdzsClistResponse(
      JSON.stringify({
        data: [
          {ctype: '1', ordernum: '0', title: 'Chính văn'},
          {ctype: '0', ordernum: '10', title: 'Chương 10'},
          {ctype: '0', ordernum: '11', title: 'Chương 11'},
        ],
      }),
      'ixdzs8.com',
      '603821',
    );
    expect(clist).toEqual([
      {title: 'Chương 10', url: 'https://ixdzs8.com/read/603821/p10.html', order: 0},
      {title: 'Chương 11', url: 'https://ixdzs8.com/read/603821/p11.html', order: 1},
    ]);

    const htmlToc = extractTocAnchorsFromHtml(
      `<div class="listmain">
        <a href="/read/603821/p2.html">Chương 2</a>
        <a href="/read/603821/p1.html">Chương 1</a>
        <a href="/read/603821/p2.html">Chương 2</a>
        <a href="/read/603821/p3.html">Chương 3</a>
      </div>`,
      'https://ixdzs8.com/read/603821/',
      '/read/603821/p',
    );
    expect(htmlToc.map(c => c.title)).toEqual(['Chương 1', 'Chương 2', 'Chương 3']);

    const seriesUpstream = vi.fn(async () =>
      new Response(
        JSON.stringify({
          error: false,
          body: {
            series: {title: 'Bộ Pixiv'},
            page: {
              seriesContents: [
                {id: '101', title: 'Phần 1'},
                {id: '102', title: 'Phần 2'},
              ],
            },
          },
        }),
        {status: 200, headers: {'Content-Type': 'application/json'}},
      ),
    );
    const tocRes = await handleWebSource(
      new Request('https://thu-phong-private.pages.dev/api/web-source', {
        method: 'POST',
        headers: {Origin: 'https://thu-phong-private.pages.dev', 'Content-Type': 'application/json'},
        body: JSON.stringify({action: 'toc', url: 'https://www.pixiv.net/novel/series/888'}),
      }),
      mockCloudEnv,
      seriesUpstream as unknown as typeof fetch,
    );
    expect(tocRes.status).toBe(200);
    expect(await tocRes.json()).toMatchObject({
      ok: true,
      action: 'toc',
      title: 'Bộ Pixiv',
      chapters: [
        {title: 'Phần 1', url: 'https://www.pixiv.net/novel/show.php?id=101', order: 0},
        {title: 'Phần 2', url: 'https://www.pixiv.net/novel/show.php?id=102', order: 1},
      ],
    });
  });

  it('matches remote chapters safely and appends new web chapters preserving progress & SHA-256 source', async () => {
    const bookId = 'web-book-1';
    await db.books.add({
      id: bookId,
      title: 'Truyện web',
      author: 'Tác giả',
      status: 'ready',
      createdAt: 1,
      updatedAt: 1,
      chapterCount: 2,
      charCount: 30,
    });
    await db.chapters.bulkAdd([
      {id: 'ch-1', bookId, order: 0, title: 'Chương 1: Khởi đầu', text: 'Nội dung chương 1', revision: 1, sourceId: 'src-0'},
      {id: 'ch-2', bookId, order: 1, title: 'Chương 2: Gặp gỡ', text: 'Nội dung chương 2', revision: 1, sourceId: 'src-0'},
    ]);
    await db.progress.put({bookId, chapterId: 'ch-2', revision: 1, paragraph: 0, offset: 4, updatedAt: 99});

    await saveBookSource(bookId, 'https://ixdzs8.com/read/603821/');
    expect((await readBookSource(bookId))?.url).toBe('https://ixdzs8.com/read/603821/');

    const before = await readyChapters(bookId);
    const exactMatch = matchNewRemoteChapters(before, [
      {title: 'Chương 1: Khởi đầu', url: 'https://ixdzs8.com/read/603821/p1.html', order: 0},
      {title: 'Chương 2: Gặp gỡ', url: 'https://ixdzs8.com/read/603821/p2.html', order: 1},
      {title: 'Chương 3: Đột phá', url: 'https://ixdzs8.com/read/603821/p3.html', order: 2},
    ]);
    expect(exactMatch).toEqual({
      mode: 'matched',
      matchedIndex: 1,
      newChapters: [{title: 'Chương 3: Đột phá', url: 'https://ixdzs8.com/read/603821/p3.html', order: 2}],
    });

    const fallbackMatch = matchNewRemoteChapters(before, [
      {title: '第一章 开端', url: 'https://ixdzs8.com/read/603821/p1.html', order: 0},
      {title: '第二章 相遇', url: 'https://ixdzs8.com/read/603821/p2.html', order: 1},
      {title: '第三章 突破', url: 'https://ixdzs8.com/read/603821/p3.html', order: 2},
    ]);
    expect(fallbackMatch.mode).toBe('count-fallback');
    expect(fallbackMatch.newChapters).toHaveLength(1);

    // Colon/CJK punctuation variations match directly without falling back.
    const punctMatch = matchNewRemoteChapters(
      [{title: '第1816章：月下三人！'}],
      [
        {title: '第1816章 月下三人!', url: 'https://ixdzs8.com/read/603821/p1816.html', order: 0},
        {title: '第1817章 张，载', url: 'https://ixdzs8.com/read/603821/p1817.html', order: 1},
      ],
    );
    expect(punctMatch.mode).toBe('matched');
    expect(punctMatch.newChapters.map(c => c.title)).toEqual(['第1817章 张，载']);

    // Cross-language Vietnamese "Chương 1814..1816" matches Chinese "第1814章..第1816章" even with skipped numbers & index drift.
    const crossLangMatch = matchNewRemoteChapters(
      [
        {title: 'Chương 1814: Đêm dài'},
        {title: 'Chương 1815: về!'},
        {title: 'Chương 1816: ba người dưới ánh trăng'},
      ],
      [
        {title: '序章', url: 'https://ixdzs8.com/read/603821/p0.html', order: 0},
        {title: '第1814章 长夜', url: 'https://ixdzs8.com/read/603821/p1814.html', order: 1},
        {title: '第1815章 回！', url: 'https://ixdzs8.com/read/603821/p1815.html', order: 2},
        {title: '第1816章 月下三人', url: 'https://ixdzs8.com/read/603821/p1816.html', order: 3},
        {title: '第1817章 新局', url: 'https://ixdzs8.com/read/603821/p1817.html', order: 4},
        {title: '第1911章 全废', url: 'https://ixdzs8.com/read/603821/p1911.html', order: 5},
      ],
    );
    expect(crossLangMatch).toEqual({
      mode: 'matched',
      matchedIndex: 3,
      newChapters: [
        {title: '第1817章 新局', url: 'https://ixdzs8.com/read/603821/p1817.html', order: 4},
        {title: '第1911章 全废', url: 'https://ixdzs8.com/read/603821/p1911.html', order: 5},
      ],
    });

    // Bare numbered titles with leading dots/prefixes (".... 1806 hưng sư vấn tội" vs "1806 兴师问罪" .. "1848 一个懦夫").
    const bareNumberMatch = matchNewRemoteChapters(
      [
        {title: '.... 1804 mở màn'},
        {title: '.... 1805 biến cố'},
        {title: '.... 1806 hưng sư vấn tội'},
      ],
      [
        {title: '1804 开局', url: 'https://ixdzs8.com/read/603821/p1804.html', order: 0},
        {title: '1805 变故', url: 'https://ixdzs8.com/read/603821/p1805.html', order: 1},
        {title: '1806 兴师问罪', url: 'https://ixdzs8.com/read/603821/p1806.html', order: 2},
        {title: '1807 新篇', url: 'https://ixdzs8.com/read/603821/p1807.html', order: 3},
        {title: '1848 一个懦夫', url: 'https://ixdzs8.com/read/603821/p1848.html', order: 4},
      ],
    );
    expect(bareNumberMatch).toEqual({
      mode: 'matched',
      matchedIndex: 2,
      newChapters: [
        {title: '1807 新篇', url: 'https://ixdzs8.com/read/603821/p1807.html', order: 3},
        {title: '1848 一个懦夫', url: 'https://ixdzs8.com/read/603821/p1848.html', order: 4},
      ],
    });

    // Same chapter title text with different prefix format ("第1806章 兴师问罪" vs "1806 兴师问罪").
    const strippedBodyMatch = matchNewRemoteChapters(
      [{title: '第1806章 兴师问罪'}],
      [
        {title: '1806 兴师问罪', url: 'https://ixdzs8.com/read/603821/p1806.html', order: 0},
        {title: '1807 一个懦夫', url: 'https://ixdzs8.com/read/603821/p1807.html', order: 1},
      ],
    );
    expect(strippedBodyMatch.mode).toBe('matched');
    expect(strippedBodyMatch.newChapters.map(c => c.title)).toEqual(['1807 一个懦夫']);

    // Ambiguous repeated chapter numbers (e.g. volume resets) never auto-match blindly.
    const ambiguousMatch = matchNewRemoteChapters(
      [{title: 'Chương 1: A'}, {title: 'Chương 2: B'}, {title: 'Chương 3: C'}],
      [
        {title: '第1章 甲', url: 'https://ixdzs8.com/read/603821/p1.html', order: 0},
        {title: '第2章 乙', url: 'https://ixdzs8.com/read/603821/p2.html', order: 1},
        {title: '第3章 丙', url: 'https://ixdzs8.com/read/603821/p3.html', order: 2},
        {title: '第1章 丁', url: 'https://ixdzs8.com/read/603821/p4.html', order: 3},
        {title: '第2章 戊', url: 'https://ixdzs8.com/read/603821/p5.html', order: 4},
        {title: '第3章 己', url: 'https://ixdzs8.com/read/603821/p6.html', order: 5},
        {title: '第4章 庚', url: 'https://ixdzs8.com/read/603821/p7.html', order: 6},
      ],
    );
    expect(ambiguousMatch.mode).toBe('count-fallback');

    const added = await appendWebChapters(
      bookId,
      [{title: 'Chương 3: Đột phá', text: 'Nội dung chương 3 mới tải về.'}],
      'https://ixdzs8.com/read/603821/',
    );
    expect(added).toBe(1);

    const after = await readyChapters(bookId);
    expect(after.map(c => c.title)).toEqual(['Chương 1: Khởi đầu', 'Chương 2: Gặp gỡ', 'Chương 3: Đột phá']);
    expect(after[2].order).toBe(2);
    expect((await db.progress.get(bookId))?.chapterId).toBe('ch-2');
    expect((await db.books.get(bookId))?.chapterCount).toBe(3);

    const sources = await db.sources.where('bookId').equals(bookId).toArray();
    expect(sources.some(s => /^[a-f0-9]{64}$/.test(s.sha256) && s.bytes > 0)).toBe(true);

    await clearBookSource(bookId);
    expect(await readBookSource(bookId)).toBeUndefined();
  });
});
