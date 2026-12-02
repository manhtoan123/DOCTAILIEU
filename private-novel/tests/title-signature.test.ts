import {describe, expect, it} from 'vitest';
import {buildTitleSignatures} from '../src/features/library/services/title-signature';
import {albumContains, groupBooksByAlbum} from '../src/features/library/services/album-tree';
import type {Book, NameEntry} from '../src/core/domain';

describe('Library title signature memoization & album grouping', () => {
  it('matches JSON.stringify({names, global, dictionaries}) byte-for-byte', () => {
    const namesByBook = new Map<string, NameEntry[]>([
      ['b1', [{id: '1', bookId: 'b1', key: '林安', value: 'Lâm An'}]],
      ['b2', []],
    ]);
    const dictionaries = [['vp', 'sha-1', 12345], ['hanviet', 'sha-2', 67890]];

    for (const global of [undefined, {version: 2, rows: ['a=b']}]) {
      const signatures = buildTitleSignatures({namesByBook, global, dictionaries});
      expect(signatures).toBeDefined();
      for (const bookId of ['b1', 'b2', 'b3']) {
        const expected = JSON.stringify({
          names: namesByBook.get(bookId) || [],
          global,
          dictionaries,
        });
        expect(signatures!.forBook(bookId)).toBe(expected);
      }
      expect(signatures!.chapterSearchSignature).toBe(
        JSON.stringify({names: [...namesByBook], global, dictionaries}),
      );
    }

    expect(buildTitleSignatures(undefined)).toBeUndefined();
  });

  it('groups books by album prefix in one pass identically to albumContains()', () => {
    const books: Pick<Book, 'id' | 'album'>[] = [
      {id: '1', album: 'Tác giả A/Series 1/Phần I'},
      {id: '2', album: 'Tác giả A/Series 1'},
      {id: '3', album: 'Tác giả A'},
      {id: '4', album: 'Tác giả B/Series X'},
      {id: '5', album: undefined},
      {id: '6', album: 'Tác giả C//Lỗi'},
    ];
    const albums = [
      'Tác giả A',
      'Tác giả A/Series 1',
      'Tác giả A/Series 1/Phần I',
      'Tác giả B',
      'Tác giả B/Series X',
      'Tác giả C//Lỗi',
      'Tác giả Trống',
    ];

    const grouped = groupBooksByAlbum(books);
    for (const path of albums) {
      const expectedIds = books.filter(book => albumContains(path, book.album)).map(b => b.id);
      const actualIds = (grouped.get(path) ?? []).map(b => b.id);
      expect(actualIds).toEqual(expectedIds);
    }
  });
});
