import type {NameEntry} from '../../../core/domain';

export interface TitleContextInput {
  namesByBook: Map<string, NameEntry[]>;
  global: unknown;
  dictionaries: unknown[];
}

export interface TitleSignatures {
  forBook: (bookId: string) => string;
  chapterSearchSignature: string;
}

/**
 * Precomputes shared title context JSON suffixes once so filtering and rendering
 * avoid repeated JSON.stringify calls across every book.
 */
export function buildTitleSignatures(titleContext: TitleContextInput | undefined): TitleSignatures | undefined {
  if (!titleContext) return undefined;
  const tail = JSON.stringify({global: titleContext.global, dictionaries: titleContext.dictionaries}).slice(1);
  const suffix = tail === '}' ? '}' : `,${tail}`;
  const defaultSignature = `{"names":[]${suffix}`;
  const byBook = new Map<string, string>();
  const namesEntries: [string, NameEntry[]][] = [];
  for (const [bookId, rows] of titleContext.namesByBook) {
    namesEntries.push([bookId, rows]);
    if (rows.length) {
      byBook.set(bookId, `{"names":${JSON.stringify(rows)}${suffix}`);
    }
  }
  const chapterSearchSignature = JSON.stringify({
    names: namesEntries,
    global: titleContext.global,
    dictionaries: titleContext.dictionaries,
  });
  return {
    forBook: (bookId: string) => byBook.get(bookId) ?? defaultSignature,
    chapterSearchSignature,
  };
}
