import 'fake-indexeddb/auto';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {db} from '../src/core/db';
import {
  AI_CTX_END_MARKER,
  AI_CTX_START_MARKER,
  createAiSummaryStreamFilter,
  extractAiSummaryTrailer,
  loadPreviousChapterContextSnapshot,
  synthesizeLocalChapterSummary,
} from '../src/features/ai/services/ai-chapter-context';
import {AiTranslationStore} from '../src/features/ai/services/ai-translation-store';
import {captureSharedRecords} from '../src/features/sync-cloud/services/shared-state-local';

describe('local cross-chapter AI context (Mục 3)',()=>{
  let store:AiTranslationStore;

  beforeEach(async()=>{
    await db.books.clear();
    await db.chapters.clear();
    await db.settings.clear();
    store=new AiTranslationStore(`test-ai-ctx-${crypto.randomUUID()}`);
  });

  afterEach(async()=>{
    await store.deleteDatabase();
  });

  it('strips inline summary marker even when split across streaming chunks and preserves source text with matching sentinel',()=>{
    const filter=createAiSummaryStreamFilter('Nguồn bình thường.');
    const full=`Đoạn dịch thứ nhất.\nĐoạn dịch thứ hai.\n${AI_CTX_START_MARKER}\nNhân vật A rời thành.\n${AI_CTX_END_MARKER}`;
    const chunks=[
      full.slice(0,25),
      full.slice(25,full.indexOf(AI_CTX_START_MARKER)+6),
      full.slice(full.indexOf(AI_CTX_START_MARKER)+6,full.indexOf(AI_CTX_START_MARKER)+15),
      full.slice(full.indexOf(AI_CTX_START_MARKER)+15),
    ];
    let visible='';
    for(const chunk of chunks)visible+=filter.push(chunk);
    const done=filter.finish();
    visible+=done.tail;
    expect(visible.trimEnd()).toBe('Đoạn dịch thứ nhất.\nĐoạn dịch thứ hai.');
    expect(visible).not.toContain('THU_PHONG_CTX');
    expect(done.summary).toBe('Nhân vật A rời thành.');

    // Source containing same sentinel must NOT be corrupted.
    const trickySource=`Đoạn gốc chứa ${AI_CTX_START_MARKER} như dữ liệu.`;
    const extracted=extractAiSummaryTrailer(trickySource,trickySource);
    expect(extracted.text).toBe(trickySource);
    expect(extracted.summary).toBeUndefined();
  });

  it('synthesizes clean local summaries for TXT and EPUB without leaking JSON syntax',()=>{
    const epubJson=JSON.stringify({'0':'Trần Trường Sinh đẩy cửa bước vào thư viện.','1':'Hắn cầm lấy quyển đạo tàng cổ xưa và mỉm cười.'});
    const summary=synthesizeLocalChapterSummary(epubJson,{title:'Chương 1',format:'epub'});
    expect(summary).toContain('Trần Trường Sinh');
    expect(summary).not.toContain('{"0"');
    expect(summary).not.toContain('"}');
  });

  it('stores contextSummary locally, respects chapter order/revisions, and never leaks to shared-state sync',async()=>{
    const bookId='book-ctx-1';
    await db.books.put({id:bookId,title:'Truyện Thử',author:'Tác giả',createdAt:1,updatedAt:1,status:'ready',chapterCount:3,charCount:100});
    await db.chapters.bulkPut([
      {id:'ch-1',bookId,order:1,title:'Chương 1',text:'第一章原文',revision:1,sourceId:'s1'},
      {id:'ch-2',bookId,order:2,title:'Chương 2',text:'第二章原文',revision:1,sourceId:'s1'},
      {id:'ch-3',bookId,order:3,title:'Chương 3',text:'第三章原文',revision:1,sourceId:'s1'},
    ]);

    const canary='CANARY-LOCAL-CTX-9941 Lý Trường An đến Thanh Vân Tông.';
    const saved=await store.putChapter(
      {bookId,id:'ch-1',revision:1,text:'第一章原文'},
      {result:'Lý Trường An bước vào cổng sơn môn Thanh Vân Tông.',model:'gemini-2.5-flash',finishReason:'STOP',inputTokens:10,outputTokens:20},
      {format:'txt',summary:canary,summarySource:'local'},
    );
    expect(saved.ok).toBe(true);

    const entry=await store.getEntry(bookId,'ch-1');
    expect(entry?.contextSummary?.summary).toBe(canary);

    // Snapshot for chapter 2 immediately loads chapter 1 summary.
    const snap2=await loadPreviousChapterContextSnapshot(bookId,'ch-2',store);
    expect(snap2?.chapterIds).toEqual(['ch-1']);
    expect(snap2?.text).toContain(canary);
    expect(snap2?.fingerprint).toMatch(/^[a-f0-9]{64}$/);

    // Reorder: put ch-2 before ch-1 -> ch-2 now has no previous chapter, returns undefined immediately.
    await db.chapters.update('ch-2',{order:0});
    const snapAfterReorder=await loadPreviousChapterContextSnapshot(bookId,'ch-2',store);
    expect(snapAfterReorder).toBeUndefined();

    // Shared-state sync MUST NEVER include local contextSummary!
    vi.stubGlobal('location',{origin:'https://thu-phong-private.pages.dev'});
    try{
      const sharedRecords=await captureSharedRecords();
      expect(JSON.stringify(sharedRecords)).not.toContain('CANARY-LOCAL-CTX-9941');
    }finally{
      vi.unstubAllGlobals();
    }
  });
});
