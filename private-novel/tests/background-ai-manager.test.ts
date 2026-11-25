import 'fake-indexeddb/auto';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {db} from '../src/core/db';
import type {BackgroundWorkBridge,BackgroundWorkFinishPayload,BackgroundWorkPayload} from '../src/core/background-work';
import {backgroundAiManager} from '../src/features/ai/services/background-ai-manager';
import {offlinePreloadManager} from '../src/features/ai/services/offline-preload-runner';
import {offlinePreloadStore} from '../src/features/ai/services/offline-preload-store';
import type {AiTranslateClientResponse} from '../src/features/ai/services/ai-translate';

function createMockBridge(){
  const updates:BackgroundWorkPayload[]=[];
  const finishes:BackgroundWorkFinishPayload[]=[];
  const stops:number[]=[];
  let stopListener:((taskKind:string)=>void)|undefined;
  const ensureNotificationPermission=vi.fn(async()=>({granted:true}));
  const bridge:BackgroundWorkBridge={
    ensureNotificationPermission,
    update:vi.fn(async payload=>{updates.push(payload);}),
    finish:vi.fn(async payload=>{finishes.push(payload);}),
    stop:vi.fn(async()=>{stops.push(Date.now());}),
    onStopRequested(listener){
      stopListener=listener;
      return()=>{stopListener=undefined;};
    },
  };
  return {
    bridge,
    updates,
    finishes,
    stops,
    ensureNotificationPermission,
    triggerNativeStop(taskKind:string){stopListener?.(taskKind);},
  };
}

const makeMp3=()=>new Blob([new Uint8Array([0xff,0xf3,0xe4,0xc4,1,2,3,4,5,6])],{type:'audio/mpeg'});

beforeEach(async()=>{
  await db.delete();
  await db.open();
  await offlinePreloadStore.deleteDatabase();
  backgroundAiManager.resetForTests();
  offlinePreloadManager.stop();
  offlinePreloadManager.dismissState();
});

afterEach(async()=>{
  vi.useRealTimers();
  vi.restoreAllMocks();
  backgroundAiManager.resetForTests();
  offlinePreloadManager.stop();
  offlinePreloadManager.dismissState();
  await offlinePreloadStore.deleteDatabase();
});

describe('backgroundAiManager & Android foreground bridge',()=>{
  it('does not flash notifications or foreground service for instant cached chapter hits',async()=>{
    const mock=createMockBridge();
    backgroundAiManager.setBridgeForTests(mock.bridge);

    const response:AiTranslateClientResponse={result:'Đã có cache.',model:'gemini-3.5-flash',finishReason:'STOP',inputTokens:5,outputTokens:5};
    backgroundAiManager.trackChapterTask({
      key:'k-cached',
      bookId:'b1',
      chapterId:'c1',
      bookTitle:'Truyện Thử',
      chapterTitle:'Chương 1',
      model:'gemini-3.5-flash',
      promise:Promise.resolve(response),
    });

    await Promise.resolve();
    await Promise.resolve();

    expect(backgroundAiManager.getSnapshot().running).toBe(false);
    expect(backgroundAiManager.getSnapshot().chapter).toBeUndefined();
    expect(mock.updates).toHaveLength(0);
    expect(mock.finishes).toHaveLength(0);
  });

  it('tracks live chapter translation progress across Reader leave and notifies completion',async()=>{
    const mock=createMockBridge();
    backgroundAiManager.setBridgeForTests(mock.bridge);

    let resolveTx!:(v:AiTranslateClientResponse)=>void;
    const promise=new Promise<AiTranslateClientResponse>(r=>{resolveTx=r;});

    backgroundAiManager.trackChapterTask({
      key:'k-live',
      bookId:'b1',
      chapterId:'c1',
      bookTitle:'Phàm Nhân',
      chapterTitle:'Chương 12',
      model:'gemini-3.5-flash',
      promise,
    });
    // Real translation starts -> promotes immediately and starts Android foreground notification.
    backgroundAiManager.updateChapterModel('k-live','gemini-3.8-flash');
    expect(mock.ensureNotificationPermission).toHaveBeenCalledTimes(1);
    expect(backgroundAiManager.getSnapshot().running).toBe(true);
    expect(mock.updates.at(-1)).toMatchObject({
      title:'Đang dịch AI · Phàm Nhân',
      taskKind:'chapter',
      indeterminate:true,
    });

    // Leaving Reader preserves the active chapter task and marks it for AI reopen.
    backgroundAiManager.onReaderLeave();
    expect(backgroundAiManager.shouldOpenInAiMode('b1','c1')).toBe(true);

    // Opening a DIFFERENT book in RAW/Convert mode does NOT kill the background chapter task.
    backgroundAiManager.onReaderNonAiMode('b2','c9');
    expect(backgroundAiManager.getSnapshot().running).toBe(true);

    // Part progress updates flow even after Reader unmounted.
    backgroundAiManager.updateChapterProgress('k-live',{
      done:2,total:4,active:[3,4],text:'',parallel:2,leafProgress:{done:2,total:4},
    });
    expect(backgroundAiManager.getSnapshot().chapter).toMatchObject({doneParts:2,totalParts:4});
    expect(backgroundAiManager.getSnapshot().notification).toMatchObject({
      progress:2,max:4,indeterminate:false,
    });

    // Finish in background -> notifies bridge.finish for background completion notification.
    resolveTx({result:'Hàn Lập đột phá.',model:'gemini-3.8-flash',finishReason:'STOP',inputTokens:10,outputTokens:20});
    await vi.waitFor(()=>expect(backgroundAiManager.getSnapshot().chapter?.phase).toBe('done'));
    expect(backgroundAiManager.getSnapshot().running).toBe(false);
    expect(mock.finishes).toHaveLength(1);
    expect(mock.finishes[0]).toMatchObject({
      title:'Đã dịch xong · Phàm Nhân',
      notifyIfBackground:true,
    });
  });

  it('stops active chapter translation when user switches the SAME chapter to RAW or taps Stop on Android notification',async()=>{
    const mock=createMockBridge();
    backgroundAiManager.setBridgeForTests(mock.bridge);

    const stoppedKeys:string[]=[];
    const unsub=backgroundAiManager.onChapterStopped(k=>stoppedKeys.push(k));
    try{
      const p1=new Promise<AiTranslateClientResponse>(()=>{});
      backgroundAiManager.trackChapterTask({
        key:'k-same',bookId:'b1',chapterId:'c1',bookTitle:'Truyện A',chapterTitle:'Chương 1',model:'gemini-3.5-flash',promise:p1,
      });
      backgroundAiManager.updateChapterModel('k-same','gemini-3.5-flash');
      expect(backgroundAiManager.getSnapshot().running).toBe(true);

      // Switching the same chapter to RAW cancels it.
      backgroundAiManager.onReaderNonAiMode('b1','c1');
      expect(stoppedKeys).toContain('k-same');
      expect(backgroundAiManager.getSnapshot().chapter?.phase).toBe('stopped');
      expect(mock.stops.length).toBeGreaterThanOrEqual(1);

      // Native Android notification Stop button cancels a new running chapter task.
      const p2=new Promise<AiTranslateClientResponse>(()=>{});
      backgroundAiManager.trackChapterTask({
        key:'k-notif-stop',bookId:'b1',chapterId:'c2',bookTitle:'Truyện A',chapterTitle:'Chương 2',model:'gemini-3.5-flash',promise:p2,
      });
      backgroundAiManager.updateChapterModel('k-notif-stop','gemini-3.5-flash');
      expect(backgroundAiManager.getSnapshot().running).toBe(true);
      mock.triggerNativeStop('chapter');
      expect(stoppedKeys).toContain('k-notif-stop');
      expect(backgroundAiManager.getSnapshot().chapter?.phase).toBe('stopped');
    }finally{
      unsub();
    }
  });

  it('forwards offline preload two-phase progress to bridge and honors native Stop',async()=>{
    const mock=createMockBridge();
    backgroundAiManager.setBridgeForTests(mock.bridge);

    await db.books.put({id:'b-off',title:'Truyện Tải Nền',author:'',createdAt:1,updatedAt:1,status:'ready',charCount:60,chapterCount:2});
    await db.chapters.bulkPut([
      {id:'c-1',bookId:'b-off',order:0,title:'Chương 1',text:'韩立第一章。',revision:1,sourceId:'s'},
      {id:'c-2',bookId:'b-off',order:1,title:'Chương 2',text:'韩立第二章。',revision:1,sourceId:'s'},
    ]);

    const final=await offlinePreloadManager.start(
      {bookId:'b-off',chapterIds:['c-1','c-2'],model:'gemini-3.5-flash',includeAudio:true},
      {
        translate:async req=>({result:'Dịch xong một câu.',model:req.model||'gemini-3.5-flash',finishReason:'STOP',inputTokens:5,outputTokens:5}),
        fetchAudio:async()=>makeMp3(),
      },
    );

    expect(final.phase).toBe('done');
    expect(final.bookTitle).toBe('Truyện Tải Nền');
    expect(mock.updates.some(u=>u.taskKind==='offline'&&u.title.includes('Truyện Tải Nền'))).toBe(true);
    expect(mock.finishes.at(-1)?.title).toContain('Hoàn tất tải offline · Truyện Tải Nền');

    // Also test native notification Stop during an in-flight offline preload.
    let release!:()=>void;
    const gate=new Promise<void>(r=>{release=r;});
    const runPromise=offlinePreloadManager.start(
      {bookId:'b-off',chapterIds:['c-1','c-2'],model:'gemini-3.8-flash',includeAudio:false},
      {
        translate:async(_req,sig)=>{
          mock.triggerNativeStop('offline');
          await gate;
          if(sig.aborted)throw new DOMException('Aborted','AbortError');
          return {result:'Never',model:'gemini-3.8-flash',finishReason:'STOP',inputTokens:1,outputTokens:1};
        },
      },
    );
    release();
    const stopped=await runPromise;
    expect(stopped.phase).toBe('stopped');
  });
});
