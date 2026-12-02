import {describe, expect, it} from 'vitest';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {paragraphRanges} from '../src/core/domain';
import {ReaderParagraphRow, ReaderParagraphs, readerTokenBlocks} from '../src/features/reader/components/ReaderProse';
import type {Token} from '../src/features/names-convert/services/language';

function shallowEqualProps(a: Record<string, unknown>, b: Record<string, unknown>) {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every(k => Object.is(a[k], b[k]));
}

describe('ReaderProse per-paragraph React.memo isolation', () => {
  it('wraps ReaderParagraphRow in React.memo and keeps all untouched paragraph props identical across TTS sentence ticks', () => {
    expect((ReaderParagraphRow as unknown as {$$typeof?: symbol}).$$typeof).toBe(Symbol.for('react.memo'));

    const lines = Array.from({length: 20}, (_, i) => `Đoạn văn thứ ${i + 1} có nội dung dài để kiểm tra.`);
    const text = lines.join('\n');
    const paragraphs = paragraphRanges(text);
    const tokens: Token[] = paragraphs.map(p => ({
      sourceStart: p.start,
      sourceEnd: p.start + p.text.length,
      source: p.text,
      targetText: p.text,
      type: 'word',
      meanings: [],
      hanviet: '',
    }));
    const blocks = readerTokenBlocks(tokens);
    expect(blocks).toHaveLength(20);

    const imageMatches: never[] = [];
    const readerClick = () => {};
    const openParagraph = () => {};
    const sentence0 = {start: paragraphs[0].start, end: paragraphs[0].start + 10};
    const sentence1 = {start: paragraphs[1].start, end: paragraphs[1].start + 10};

    const firstPass = ReaderParagraphs({
      paragraphs,
      blocks,
      chapterKey: 'ch-1',
      mode: 'convert',
      sentence: sentence0,
      imageMatches,
      highlightColor: '#ffff00',
      readerClick,
      openParagraph,
    }) as unknown as React.ReactElement<Record<string, unknown>>[];

    const secondPass = ReaderParagraphs({
      paragraphs,
      blocks,
      chapterKey: 'ch-1',
      mode: 'convert',
      sentence: sentence1,
      imageMatches,
      highlightColor: '#ffff00',
      readerClick,
      openParagraph,
    }) as unknown as React.ReactElement<Record<string, unknown>>[];

    expect(firstPass).toHaveLength(20);
    expect(secondPass).toHaveLength(20);
    expect(firstPass[0].type).toBe(ReaderParagraphRow);

    const changedIndices: number[] = [];
    for (let i = 0; i < 20; i++) {
      if (!shallowEqualProps(firstPass[i].props, secondPass[i].props)) {
        changedIndices.push(i);
      }
    }
    expect(changedIndices).toEqual([0, 1]);

    // Selecting a token in paragraph 5 only alters paragraph 5's memo props.
    const wordSelectPass = ReaderParagraphs({
      paragraphs,
      blocks,
      chapterKey: 'ch-1',
      mode: 'convert',
      selected: tokens[5],
      sentence: sentence1,
      imageMatches,
      highlightColor: '#ffff00',
      readerClick,
      openParagraph,
    }) as unknown as React.ReactElement<Record<string, unknown>>[];

    const selectionChanged: number[] = [];
    for (let i = 0; i < 20; i++) {
      if (!shallowEqualProps(secondPass[i].props, wordSelectPass[i].props)) {
        selectionChanged.push(i);
      }
    }
    expect(selectionChanged).toEqual([5]);
  });

  it('preserves speaking and word-selected markup on affected paragraphs', () => {
    const text = 'Đoạn một.\nĐoạn hai.';
    const paragraphs = paragraphRanges(text);
    const tokens: Token[] = paragraphs.map(p => ({
      sourceStart: p.start,
      sourceEnd: p.start + p.text.length,
      source: p.text,
      targetText: p.text,
      type: 'word',
      meanings: [],
      hanviet: '',
    }));
    const blocks = readerTokenBlocks(tokens);

    const html = renderToStaticMarkup(
      React.createElement(
        React.Fragment,
        null,
        ReaderParagraphs({
          paragraphs,
          blocks,
          chapterKey: 'ch-1',
          mode: 'convert',
          selected: tokens[0],
          sentence: {start: paragraphs[1].start, end: paragraphs[1].start + 4},
          imageMatches: [],
          highlightColor: '',
          readerClick: () => {},
        }),
      ),
    );
    expect(html).toContain('word-selected');
    expect(html).toContain('class="speaking"');
  });
});
