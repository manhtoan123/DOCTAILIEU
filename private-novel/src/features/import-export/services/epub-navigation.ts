import {epubElements} from './epub-model';
import {resolveEpubPath} from './epub-zip';

export interface EpubLocation {path: string; fragment: string}
export interface EpubNavigationEntry extends EpubLocation {
  title: string;
  children: EpubNavigationEntry[];
}

function navigationLocation(base: string, href: string): EpubLocation {
  const hash = href.indexOf('#');
  const file = hash < 0 ? href : href.slice(0, hash);
  return {
    path: file ? resolveEpubPath(base, file) : base,
    fragment: hash < 0 ? '' : decodeURIComponent(href.slice(hash + 1)),
  };
}

export function readEpubNavigation(doc: Document, base: string, format: 'ncx' | 'nav'): EpubNavigationEntry[] {
  const children = (parent: Element, name: string) => Array.from(parent.children).filter(child => child.localName === name);
  const toc = format === 'ncx' ? epubElements(doc, 'navMap')[0] : epubElements(doc, 'nav').find(node =>
    (node.getAttributeNS('http://www.idpf.org/2007/ops', 'type') ?? node.getAttribute('epub:type') ?? '').split(/\s+/).includes('toc'));
  if (!toc) return [];
  const list = format === 'ncx' ? toc : children(toc, 'ol')[0];
  if (!list) return [];
  let count = 0;
  function walk(parent: Element, depth: number): EpubNavigationEntry[] {
    if (depth > 32) throw Error('Mục lục EPUB lồng quá sâu.');
    return children(parent, format === 'ncx' ? 'navPoint' : 'li').flatMap(node => {
      if (++count > 10000) throw Error('Mục lục EPUB vượt 10.000 mục.');
      const nested = format === 'ncx' ? node : children(node, 'ol')[0];
      const subentries = nested ? walk(nested, depth + 1) : [];
      const link = children(node, format === 'ncx' ? 'content' : 'a')[0];
      const href = link?.getAttribute(format === 'ncx' ? 'src' : 'href');
      const label = format === 'ncx' ? children(node, 'navLabel')[0] : link ?? children(node, 'span')[0];
      const title = label?.textContent?.trim();
      if (!title) return subentries;
      if (!href) {
        if (!subentries.length) return [];
        const {path, fragment} = subentries[0];
        return [{path, fragment, title: title.slice(0, 1000), children: subentries}];
      }
      try {
        return [{...navigationLocation(base, href), title: title.slice(0, 1000), children: subentries}];
      } catch {
        return subentries;
      }
    });
  }
  return walk(list, 1);
}
