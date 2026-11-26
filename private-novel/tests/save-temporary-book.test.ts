import 'fake-indexeddb/auto';
import {strFromU8, unzipSync} from 'fflate';
import {afterEach, describe, expect, it} from 'vitest';
import {db, deleteBook, readyChapters} from '../src/core/db';
import {paragraphRanges} from '../src/core/domain';
import {packageDocument} from '../src/features/import-export/services/document-convert';
import {
  DEFAULT_PIXIV_ALBUM,
  inferTemporaryBookTitle,
  saveTemporaryBookToAlbum,
} from '../src/features/import-export/services/save-temporary-book';
import {readBookSource} from '../src/features/import-export/services/web-story-source';
import {getAlbumRegistry} from '../src/features/library/services/album-registry';
import {
  buildTemporaryPreviewChunks,
  findReferencedImageIds,
  normalizeIncomingTemporaryImages,
  resolveTemporaryImageSrc,
  stripImageMarkers,
} from '../src/features/names-convert/services/temporary-images';
import type {PolishWordPiece} from '../src/features/reader/services/polish-word-blocks';

const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PNG_1X1_DATA_URL = `data:image/png;base64,${PNG_1X1_BASE64}`;

const createdBookIds: string[] = [];

afterEach(async () => {
  while (createdBookIds.length) {
    const id = createdBookIds.pop();
    if (id) await deleteBook(id).catch(() => {});
  }
});

describe('temporary images helpers', () => {
  it('resolves i.pximg.net URLs through /api/pixiv-image and strips markers cleanly', () => {
    const pximg = resolveTemporaryImageSrc({
      url: 'https://i.pximg.net/img-original/img/2026/01/01/00/00/00/12345_p0.png',
    });
    expect(pximg).toBe(
      '/api/pixiv-image?url=' +
        encodeURIComponent('https://i.pximg.net/img-original/img/2026/01/01/00/00/00/12345_p0.png'),
    );

    expect(
      resolveTemporaryImageSrc({
        url: 'https://example.com/a.jpg',
        dataUrl: PNG_1X1_DATA_URL,
      }),
    ).toBe(PNG_1X1_DATA_URL);

    const stripped = stripImageMarkers('Đoạn 1\n\n[[img:pixiv-up-1]]\n\nĐoạn 2\n[[IMG:abc_2]]');
    expect(stripped).toBe('Đoạn 1\n\nĐoạn 2');

    expect([...findReferencedImageIds('[[img:pixiv-up-1]]\nhello\n[[IMG:Two]]')]).toEqual([
      'pixiv-up-1',
      'Two',
    ]);
  });

  it('normalizes incoming images safely and groups inline/cover/trailing preview chunks case-insensitively', () => {
    const normalized = normalizeIncomingTemporaryImages([
      {id: 'cover-1', url: 'https://i.pximg.net/novel-cover-master/img/c.jpg', kind: 'cover'},
      {id: 'paste-1', url: 'https://i.pximg.net/img-master/img/demo.jpg', kind: 'pasted'},
      {id: 'extra-1', dataUrl: PNG_1X1_DATA_URL, kind: 'embedded'},
      {id: 'bad-url', url: 'javascript:alert(1)'},
    ]);
    expect(normalized.map(i => i.id)).toEqual(['cover-1', 'paste-1', 'extra-1']);

    const fullText = '[[img:paste-1]]\n\nĐoạn văn';
    const paras = paragraphRanges(fullText);
    const blocks: PolishWordPiece[][] = paras.map(p => [{text:p.text,word:false,literal:true,sourceStart:0,sourceEnd:p.text.length}]);
    const grouped = buildTemporaryPreviewChunks(paras, blocks, normalized);
    expect(grouped.leadingCovers.map(i => i.id)).toEqual(['cover-1']);
    expect(grouped.chunks.map(c => c.kind)).toEqual(['image', 'paragraphs']);
    expect(grouped.trailingImages.map(i => i.id)).toEqual(['extra-1']);
  });
});

describe('packageDocument and saveTemporaryBookToAlbum', () => {
  it('infers title ignoring image markers and writes <dc:creator> when author is provided', async () => {
    expect(inferTemporaryBookTitle('[[IMG:cover]]\n\n【Truyện ngắn】\nNội dung')).toBe('Truyện ngắn');
    expect(inferTemporaryBookTitle('[[IMG:cover]]\n\nDòng đầu tiên', 'Tiêu đề riêng')).toBe('Tiêu đề riêng');

    const epub = packageDocument(
      {
        sections: [{title: 'Chương 1', html: '<p>Xin chào</p>'}],
        assets: {'image0.png': new Uint8Array([137, 80, 78, 71])},
      },
      'Tên sách <&>',
      'Tác giả A & B',
    );
    const entries = unzipSync(new Uint8Array(await epub.arrayBuffer()));
    const opfKey = Object.keys(entries).find(k => k.endsWith('.opf'));
    expect(opfKey).toBeTruthy();
    const opf = strFromU8(entries[opfKey!]);
    expect(opf).toContain('<dc:title>Tên sách &lt;&amp;&gt;</dc:title>');
    expect(opf).toContain('<dc:creator>Tác giả A &amp; B</dc:creator>');
    expect(entries['image0.png']).toEqual(new Uint8Array([137, 80, 78, 71]));
  });

  it('saves text-only temporary translation into album PIXIV with chapters, SHA-256 source, and book-source', async () => {
    const res = await saveTemporaryBookToAlbum({
      text: 'Chương 1: Khởi đầu\n\nMột buổi sáng yên bình ở làng ven sông.\n\nChương 2: Tiếp nối\n\nNhân vật chính lên đường.',
      title: 'Truyện thử nghiệm PIXIV',
      author: 'Tác giả Demo',
      sourceUrl: 'https://www.pixiv.net/novel/show.php?id=999888',
    });
    createdBookIds.push(res.bookId);

    expect(res.album).toBe(DEFAULT_PIXIV_ALBUM);
    expect(res.format).toBe('txt');
    expect(res.chapterCount).toBe(2);
    expect(res.imageCount).toBe(0);

    const book = await db.books.get(res.bookId);
    expect(book?.status).toBe('ready');
    expect(book?.album).toBe('PIXIV');
    expect(book?.author).toBe('Tác giả Demo');

    const registry = await getAlbumRegistry();
    expect(registry.albums.some(a => a.name === 'PIXIV')).toBe(true);

    const chapters = await readyChapters(res.bookId);
    expect(chapters).toHaveLength(2);
    expect(chapters[0].title).toContain('Chương 1');

    const sources = await db.sources.where('bookId').equals(res.bookId).toArray();
    expect(sources).toHaveLength(1);
    expect(sources[0].sha256).toMatch(/^[a-f0-9]{64}$/);
    expect((await readBookSource(res.bookId))?.url).toBe('https://www.pixiv.net/novel/show.php?id=999888');
  });
});
