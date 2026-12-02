import 'fake-indexeddb/auto';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {db} from '../src/core/db';
import {AI_DEFAULTS} from '../src/features/ai/services/ai-settings';
import {AiTranslationStore} from '../src/features/ai/services/ai-translation-store';
import {scanAiTranslationQa} from '../src/features/ai/services/ai-translation-qa';
import {
  applySegmentRetranslation,
  previewSegmentRetranslation,
  undoSegmentRetranslation,
} from '../src/features/ai/services/ai-segment-retranslate';
import type {AiTranslateClientResponse} from '../src/features/ai/services/ai-translate';

describe('local QA & targeted segment retranslation (Mục 4)',()=>{
  let store:AiTranslationStore;

  beforeEach(async()=>{
    await db.books.clear();
    await db.chapters.clear();
    await db.settings.clear();
    store=new AiTranslationStore(`test-qa-retrans-${crypto.randomUUID()}`);
  });

  afterEach(async()=>{
    await store.deleteDatabase();
  });

  it('detects residual Hanzi, empty segments, and Name mismatches offline',()=>{
    const chapter={
      id:'ch-1',
      revision:1,
      text:'林风走进青云宗。\n第二段内容。\n第三段内容。',
    };
    const issues=scanAiTranslationQa({
      bookId:'b1',
      chapter,
      translatedText:'Lâm Phong bước vào Thanh Vân 宗.\n\nĐoạn thứ ba hoàn chỉnh.',
      textMap:{
        version:1,
        sourceLength:chapter.text.length,
        spans:[
          {sourceStart:0,sourceEnd:8,translatedStart:0,translatedEnd:32},
          {sourceStart:9,sourceEnd:15,translatedStart:33,translatedEnd:33},
          {sourceStart:16,sourceEnd:22,translatedStart:34,translatedEnd:57},
        ],
      },
      names:[{key:'$青云宗',value:'Thanh Vân Tông'}],
    });
    expect(issues.some(i=>i.kind==='residual_hanzi'&&i.segmentIndex===0)).toBe(true);
    expect(issues.some(i=>i.kind==='name_mismatch'&&i.segmentIndex===0)).toBe(true);
  });

  it('retranslates a single EPUB node with CAS check, persists locally, and supports undo',async()=>{
    const bookId='b-epub';
    const epubLayout={version:1 as const,path:'ch1.xhtml',body:'',styles:[],nodes:['第一章原文','林风说道。']};
    const chapter={
      id:'ch-e1',
      bookId,
      order:1,
      title:'Chương 1',
      text:epubLayout.nodes.join('\n'),
      revision:1,
      sourceId:'s1',
      epub:epubLayout,
    };
    await db.books.put({id:bookId,title:'EPUB',author:'A',createdAt:1,updatedAt:1,status:'ready',chapterCount:1,charCount:chapter.text.length});
    await db.chapters.put(chapter);

    const initialNodes=['Chương một gốc','Lâm Phong 说道.'];
    const initialResp:AiTranslateClientResponse={
      result:JSON.stringify({'0':initialNodes[0],'1':initialNodes[1]}),
      model:'gemini-2.5-flash',
      finishReason:'STOP',
      inputTokens:10,
      outputTokens:20,
    };

    const issues=scanAiTranslationQa({bookId,chapter,translatedText:initialNodes.join('\n'),translatedNodes:initialNodes,names:[]});
    const hanIssue=issues.find(i=>i.kind==='residual_hanzi'&&i.epubNodeIndex===1)!;
    expect(hanIssue.canRetranslate).toBe(true);

    const mockTranslate=vi.fn(async(req)=>{
      // Only node 1 was sent!
      expect(JSON.parse(req.text)).toEqual({'1':'林风说道。'});
      return {
        result:JSON.stringify({'1':'Lâm Phong cất lời.'}),
        model:'gemini-2.5-flash',
        finishReason:'STOP',
        inputTokens:5,
        outputTokens:8,
      };
    });

    const preview=await previewSegmentRetranslation({
      bookId,
      chapter,
      segment:hanIssue.segment,
      currentResponse:initialResp,
      settings:AI_DEFAULTS,
      names:[],
      signal:new AbortController().signal,
      translate:mockTranslate,
    });
    expect(preview.afterText).toBe('Lâm Phong cất lời.');

    const applied=await applySegmentRetranslation({preview,currentResponse:initialResp,currentNodes:initialNodes,store});
    expect(applied.nextNodes).toEqual(['Chương một gốc','Lâm Phong cất lời.']);
    const saved=await store.getEntry(bookId,chapter.id);
    expect(saved?.response.result).toContain('Lâm Phong cất lời.');
    expect(saved?.contextSummary?.summary).toContain('Lâm Phong cất lời.');

    // Undo restores exact prior nodes.
    const restored=await undoSegmentRetranslation({undo:applied.undo,currentResponse:applied.nextResponse,store});
    expect(restored.restoredNodes).toEqual(initialNodes);

    // Stale source revision rejects apply!
    await db.chapters.update(chapter.id,{revision:2});
    await expect(applySegmentRetranslation({preview,currentResponse:initialResp,currentNodes:initialNodes,store})).rejects.toThrow(/đã thay đổi/);
  });

  it('splices TXT segment using textMap and blocks unsafe replace when legacy mapping is ambiguous',async()=>{
    const bookId='b-txt';
    const chapter={
      id:'ch-t1',
      bookId,
      order:1,
      title:'Chương 1',
      text:'第一段原文。\n第二段原文。',
      revision:1,
      sourceId:'s1',
    };
    await db.books.put({id:bookId,title:'TXT',author:'A',createdAt:1,updatedAt:1,status:'ready',chapterCount:1,charCount:chapter.text.length});
    await db.chapters.put(chapter);

    // Ambiguous legacy translation (3 translated paragraphs vs 2 source paragraphs, no textMap)
    const legacyIssues=scanAiTranslationQa({
      bookId,
      chapter,
      translatedText:'Đoạn 1 原文.\nĐoạn 2.\nĐoạn 3.',
      names:[],
    });
    const legacyHan=legacyIssues.find(i=>i.kind==='residual_hanzi')!;
    expect(legacyHan.canRetranslate).toBe(false);

    // Mapped TXT translation with textMap
    const p1='Đoạn một 原文.',p2='Đoạn hai rõ ràng.';
    const mappedText=`${p1}\n${p2}`;
    const initialResp:AiTranslateClientResponse={
      result:mappedText,
      model:'gemini-2.5-flash',
      finishReason:'STOP',
      inputTokens:10,
      outputTokens:20,
      textMap:{
        version:1,
        sourceLength:chapter.text.length,
        spans:[
          {sourceStart:0,sourceEnd:7,translatedStart:0,translatedEnd:p1.length},
          {sourceStart:7,sourceEnd:chapter.text.length,translatedStart:p1.length+1,translatedEnd:mappedText.length},
        ],
      },
    };
    const mappedIssues=scanAiTranslationQa({bookId,chapter,translatedText:mappedText,textMap:initialResp.textMap,names:[]});
    const hanIssue=mappedIssues.find(i=>i.kind==='residual_hanzi')!;
    expect(hanIssue.canRetranslate).toBe(true);

    const preview=await previewSegmentRetranslation({
      bookId,
      chapter,
      segment:hanIssue.segment,
      currentResponse:initialResp,
      settings:AI_DEFAULTS,
      names:[],
      signal:new AbortController().signal,
      translate:async()=>({result:'Đoạn một dịch chuẩn xác.',model:'gemini-2.5-flash',finishReason:'STOP',inputTokens:4,outputTokens:6}),
    });
    const applied=await applySegmentRetranslation({preview,currentResponse:initialResp,store});
    expect(applied.nextResponse.result).toBe('Đoạn một dịch chuẩn xác.\nĐoạn hai rõ ràng.');
    expect(applied.nextResponse.textMap?.spans[1]).toEqual({
      sourceStart:7,
      sourceEnd:chapter.text.length,
      translatedStart:'Đoạn một dịch chuẩn xác.'.length+1,
      translatedEnd:applied.nextResponse.result.length,
    });
  });
});
