import {epubText, type EpubPackage} from './epub-package';
import {epubAnchorPositions, type EpubBodyRange} from './epub-model';
import type {EpubLocation, EpubNavigationEntry} from './epub-navigation';

export interface EpubImportSection {path: string; title: string; range?: EpubBodyRange; mergeWithNext?: boolean; hiddenInPreview?: boolean}
export interface EpubAnthologyBook {
  title: string;
  chapterCount: number;
  sections: EpubImportSection[];
  chapters: {title: string; sections: EpubImportSection[]}[];
  groupTitle?: string;
  warning?: string;
}

const MAX_ANTHOLOGY_BOOKS = 100;
const sameLocation = (a: EpubLocation, b: EpubLocation) => a.path === b.path && a.fragment === b.fragment;
const storyOrdinal = (title: string) => /^第\s*([0-9一二三四五六七八九十百零〇两]+)\s*篇/u.exec(title.normalize('NFKC'))?.[1];

function numberedStories(groups: EpubNavigationEntry[]) {
  const collections = groups.filter(group => group.children.length);
  if (!collections.length || !collections.every(group =>
    group.children.every(entry => storyOrdinal(entry.title)) && group.children.some(entry => entry.children.length))) return [];
  const stories: {entry: EpubNavigationEntry; group: EpubNavigationEntry; supplements: EpubNavigationEntry[]}[] = [];
  for (const group of collections) {
    for (const entry of group.children) {
      const previous = stories.at(-1);
      if (/[图圖]包/u.test(entry.title) && previous?.group === group && storyOrdinal(entry.title) === storyOrdinal(previous.entry.title)) {
        previous.supplements.push(entry);
      } else {
        stories.push({entry, group, supplements: []});
      }
    }
  }
  return stories;
}

function planEpubPageGroups(pkg:EpubPackage):EpubAnthologyBook[]|undefined{
  const groups=new Map<number,{pages:{path:string;chapter:number;index:number}[];titlePage?:{path:string;index:number}}>;
  for(const [index,{path}] of pkg.spine.entries()){
    const name=path.slice(path.lastIndexOf('/')+1),page=/^page_(\d+)_(\d+)\.html?$/i.exec(name),title=/^titlepage_(\d+)\.x?html?$/i.exec(name);
    if(page){const story=Number(page[1]),chapter=Number(page[2]);if(!Number.isSafeInteger(story)||!Number.isSafeInteger(chapter)||story<1||chapter<1)return;const group=groups.get(story)??{pages:[]};group.pages.push({path,chapter,index});groups.set(story,group);}
    else if(title){const story=Number(title[1]);if(!Number.isSafeInteger(story)||story<1)return;const group=groups.get(story)??{pages:[]};if(group.titlePage)return;group.titlePage={path,index};groups.set(story,group);}
  }
  const keys=[...groups.keys()].sort((a,b)=>a-b);if(keys.length<2||keys.length>MAX_ANTHOLOGY_BOOKS||keys.some((key,index)=>index>0&&key!==keys[index-1]+1))return;
  const nav:EpubNavigationEntry[]=[];const visit=(entries:EpubNavigationEntry[])=>{for(const entry of entries){nav.push(entry);visit(entry.children);}};visit(pkg.navigation??[]);
  // Some EPUB 2 packages include a visible TOC page before the story pages.
  const firstStoryIndex=nav.length&&/(?:^|\/)toc\.x?html?$/i.test(pkg.spine[0]?.path??'')?1:0;
  const orderedIndices:number[]=[];
  const books=keys.map(key=>{
    const group=groups.get(key)!;group.pages.sort((a,b)=>a.index-b.index);
    if(!group.pages.length||group.pages.some((page,index)=>page.chapter!==index+1))return undefined;
    if(group.titlePage)orderedIndices.push(group.titlePage.index);
    orderedIndices.push(...group.pages.map(page=>page.index));
    const first=group.pages[0],tocStory=(group.titlePage&&nav.find(entry=>entry.path===group.titlePage!.path))??nav.find(entry=>entry.path===first.path&&entry.children.length>0);
    const title=tocStory?.title||`${pkg.title||'Truyện'} ${key}`;
    const chapters:{title:string;sections:EpubImportSection[]}[]=group.pages.map(page=>({title:nav.find(entry=>entry.path===page.path&&!entry.children.length)?.title||`Chương ${page.chapter}`,sections:[{path:page.path,title:nav.find(entry=>entry.path===page.path&&!entry.children.length)?.title||`Chương ${page.chapter}`}]}));
    if(group.titlePage){const firstChapter=chapters[0];if(!firstChapter)return undefined;firstChapter.sections.unshift({path:group.titlePage.path,title:firstChapter.title,mergeWithNext:true,hiddenInPreview:true});}
    const sections=chapters.flatMap(chapter=>chapter.sections);
    return {title,chapterCount:chapters.length,sections,chapters};
  });
  if(books.some(book=>!book))return;
  if(orderedIndices.length+firstStoryIndex!==pkg.spine.length||orderedIndices.some((index,i)=>index!==i+firstStoryIndex))return;
  return books as EpubAnthologyBook[];
}

function outlineLevels(entries: EpubNavigationEntry[]) {
  const levels: EpubNavigationEntry[][] = [];
  function visit(nodes: EpubNavigationEntry[], depth: number) {
    for (const node of nodes) {
      (levels[depth - 1] ??= []).push(node);
      visit(node.children, depth + 1);
    }
  }
  visit(entries, 1);
  return levels;
}

export function epubSplitLevels(pkg: EpubPackage) {
  return outlineLevels(pkg.navigation ?? []).flatMap((entries, index) => {
    const markerCount = new Set(entries.map(entry => JSON.stringify([entry.path,entry.fragment]))).size;
    return markerCount >= 2 && markerCount <= 200 ? [{depth:index+1,markerCount}] : [];
  });
}

async function planEpubNavigationBooks(pkg: EpubPackage, signal?: AbortSignal, useNumberedStories = true, depth?: number): Promise<EpubAnthologyBook[]> {
  let groups = pkg.navigation ?? [];
  const selectedLevel = depth === undefined ? undefined : outlineLevels(groups)[depth - 1] ?? [];
  const stories = depth === undefined && useNumberedStories ? numberedStories(groups) : [];
  if(depth===undefined)while (groups.length === 1 && groups[0].children.length) groups = groups[0].children;
  const anthology = groups.length >= 2 && groups.some(group => group.children.length);
  if (depth===undefined && (stories.length > 200 || !stories.length && anthology && groups.length > MAX_ANTHOLOGY_BOOKS)) throw Error('Tuyển tập EPUB vượt giới hạn số truyện.');

  const positions = new Map(pkg.spine.map(({path}, index) => [path, index]));
  const position = (loc: EpubLocation) => {
    const index = positions.get(loc.path);
    if (index === undefined) throw Error('Mục lục EPUB trỏ ra ngoài thứ tự đọc.');
    return index;
  };
  const descendants = (entries: EpubNavigationEntry[]): EpubNavigationEntry[] =>
    entries.flatMap(entry => [entry, ...descendants(entry.children)]);
  const required = new Map<string, Set<string>>();
  for (const entry of descendants(groups)) {
    position(entry);
    if (!entry.fragment) continue;
    const names = required.get(entry.path) ?? new Set<string>();
    names.add(entry.fragment);
    required.set(entry.path, names);
  }
  const anchors = new Map<string, Map<string, number>>();
  for (const [path, names] of required) {
    signal?.throwIfAborted();
    const found = epubAnchorPositions(await epubText(pkg, path, 16 * 1048576, signal), names);
    if (found.size !== names.size) throw Error('Mục lục EPUB trỏ đến vị trí không tồn tại.');
    anchors.set(path, found);
  }
  const offset = (entry: EpubLocation) => anchors.get(entry.path)?.get(entry.fragment) ?? 0;
  const compare = (a: EpubLocation, b: EpubLocation) => position(a) - position(b) || offset(a) - offset(b);
  const normalize = (entry: EpubLocation) => offset(entry) ? entry : {path: entry.path, fragment: ''};

  function sections(start: EpubLocation, end: EpubLocation | undefined, title: string): EpubImportSection[] {
    start = normalize(start);
    if (end) end = normalize(end);
    const first = position(start);
    const last = end ? position(end) - (end.fragment ? 0 : 1) : pkg.spine.length - 1;
    if (last < first || end && sameLocation(start, end)) throw Error('Thứ tự truyện hoặc chương trong mục lục EPUB không hợp lệ.');
    return pkg.spine.slice(first, last + 1).map(({path}, index) => {
      const from = path === start.path ? start.fragment : '';
      const to = path === end?.path ? end.fragment : '';
      const range = from || to ? {start: from || undefined, end: to || undefined} : undefined;
      return {path, title: index ? `${title} · phần ${index + 1}` : title, range};
    });
  }

  if (stories.length >= 2) {
    return stories.map(({entry, group, supplements}, index) => {
      const next = stories[index + 1];
      const nextGroup = next && next.group !== group ? next.group : undefined;
      const end = nextGroup && compare(entry, nextGroup) < 0 && compare(nextGroup, next.entry) <= 0 ? nextGroup : next?.entry;
      const markers = [...descendants(entry.children), ...descendants(supplements)]
        .filter((marker, i, all) => !i || compare(all[i - 1], marker) !== 0);
      const chapters = markers.length ? markers.map((marker, i) => {
        const start = i ? marker : entry;
        const stop = markers[i + 1] ?? end;
        if (stop && compare(marker, stop) >= 0 || compare(marker, start) < 0) throw Error('Mốc chương EPUB nằm ngoài truyện.');
        return {title: marker.title, sections: sections(start, stop, marker.title)};
      }) : [{title: entry.title, sections: sections(entry, end, entry.title)}];
      const content = chapters.flatMap(chapter => chapter.sections);
      return {title: entry.title, groupTitle: group.title, chapterCount: content.length, sections: content, chapters};
    });
  }

  if (!anthology&&!selectedLevel) {
    const title = groups.length === 1 ? groups[0].title : pkg.title || groups[0]?.title || pkg.spine[0]?.title || 'Truyện EPUB';
    const navigationChapters = groups.length
      ? descendants(groups).filter((entry, index, all) => !entry.children.length && (!index || compare(all[index - 1], entry) !== 0))
      : pkg.spine.map(({path, title}, index) => ({path, fragment: '', title, children: [] as EpubNavigationEntry[]}));
    const chapters = navigationChapters.map((chapter, index) => ({
      title: chapter.title,
      sections: sections(chapter, navigationChapters[index + 1], chapter.title),
    }));
    if (!chapters.length && pkg.spine.length) {
      const content = pkg.spine.map(({path, title}) => ({path, title}));
      chapters.push({title: content[0].title, sections: content});
    }
    return [{title, chapterCount: chapters.reduce((count, chapter) => count + chapter.sections.length, 0), sections: chapters.flatMap(chapter => chapter.sections), chapters}];
  }

  if (selectedLevel) {
    groups = selectedLevel.filter((group,index)=>!index||compare(selectedLevel[index-1],group)!==0);
    if(groups.length<2||groups.length>200)throw Error('Cấp mục lục này cần có từ 2 đến 200 mốc truyện khác nhau.');
  }
  return groups.map((group, index) => {
    const nextGroup = groups[index + 1];
    const start = selectedLevel && index===0 ? {path:pkg.spine[0].path,fragment:''} : group;
    if (nextGroup && compare(group, nextGroup) >= 0) throw Error('Thứ tự truyện trong mục lục EPUB không hợp lệ.');
    const chapters = descendants(group.children).filter((chapter, i, all) => !i || compare(all[i - 1], chapter) !== 0);
    if (!chapters.length) {
      const content = sections(start, nextGroup, group.title);
      return {title: group.title, chapterCount: content.length, sections: content, chapters: [{title: group.title, sections: content}]};
    }
    const chapterSections = chapters.map((chapter, i) => {
      if (compare(chapter, i ? chapters[i - 1] : group) < 0 || nextGroup && compare(chapter, nextGroup) >= 0) {
        throw Error('Vị trí chương EPUB nằm ngoài thứ tự của truyện.');
      }
      return {title: chapter.title, sections: sections(i === 0 ? start : chapter, chapters[i + 1] ?? nextGroup, chapter.title)};
    });
    return {
      title: group.title,
      chapterCount: chapterSections.reduce((count, chapter) => count + chapter.sections.length, 0),
      sections: chapterSections.flatMap(chapter => chapter.sections),
      chapters: chapterSections,
    };
  });
}

export async function planEpubBooks(pkg: EpubPackage, signal?: AbortSignal, useNumberedStories = true): Promise<EpubAnthologyBook[]> {
  const pageGroups=planEpubPageGroups(pkg);if(pageGroups)return pageGroups;
  try {
    return await planEpubNavigationBooks(pkg, signal, useNumberedStories);
  } catch (error) {
    signal?.throwIfAborted();
    const chapters = pkg.spine.map(({path, title}) => ({title, sections: [{path, title}]}));
    return [{
      title: pkg.title || pkg.spine[0]?.title || 'Truyện EPUB',
      chapterCount: chapters.length,
      sections: chapters.flatMap(chapter => chapter.sections),
      chapters,
      warning: `Không đọc được trọn mục lục (${error instanceof Error ? error.message : 'lỗi cấu trúc'}); dùng ranh giới spine để nhập.`,
    }];
  }
}

/** Only nested multi-story TOCs can be split into separate books. */
export async function planEpubAnthology(pkg: EpubPackage, signal?: AbortSignal, depth?:number): Promise<EpubAnthologyBook[]> {
  const books = depth===undefined ? await planEpubBooks(pkg, signal) : await planEpubNavigationBooks(pkg,signal,false,depth);
  return books.length > 1 ? books : [];
}
