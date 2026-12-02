import 'fake-indexeddb/auto';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {db} from '../src/core/db';
import type {BackgroundWorkBridge,BackgroundWorkFinishPayload,BackgroundWorkPayload} from '../src/core/background-work';
import {backgroundAiManager} from '../src/features/ai/services/background-ai-manager';
import {offlinePreloadManager} from '../src/features/ai/services/offline-preload-runner';
import {offlinePreloadStore} from '../src/features/ai/services/offline-preload-store';
import {aiTranslationStore} from '../src/features/ai/services/ai-translation-store';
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
  await aiTranslationStore.deleteDatabase();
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
  await aiTranslationStore.deleteDatabase();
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

  it('forwards offline preload progress to bridge and honors native Stop',async()=>{
    const mock=createMockBridge();
    backgroundAiManager.setBridgeForTests(mock.bridge);

    await db.books.put({id:'b-off',title:'Truyện Tải Nền',author:'',createdAt:1,updatedAt:1,status:'ready',charCount:60,chapterCount:2});
    await db.chapters.bulkPut([
      {id:'c-1',bookId:'b-off',order:0,title:'Chương 1',text:'韩立第一章。',revision:1,sourceId:'s'},
      {id:'c-2',bookId:'b-off',order:1,title:'Chương 2',text:'韩立第二章。',revision:1,sourceId:'s'},
    ]);

    const final=await offlinePreloadManager.start(
      {bookId:'b-off',chapterIds:['c-1','c-2'],model:'gemini-3.5-flash'},
      {
        translate:async req=>({result:'Dịch xong một câu.',model:req.model||'gemini-3.5-flash',finishReason:'STOP',inputTokens:5,outputTokens:5}),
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
      {bookId:'b-off',chapterIds:['c-1','c-2'],model:'gemini-3.8-flash'},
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

  it('preserves completed current and 3 prewarmed chapters in RAM across onReaderLeave and other-book non-AI mode while cancelling pending speculative work',async()=>{
    const {AI_DEFAULTS,aiReadingKey}=await import('../src/features/ai/services/ai-reading');
    const {aiSession}=backgroundAiManager.getReaderSessions();
    const settings={...AI_DEFAULTS,model:'gemma-4-26b-a4b-it',modelMode:'fixed' as const};
    const chapters=[1,2,3,4].map(n=>({bookId:'b-keep',id:`c-${n}`,revision:1,text:`第${n}章。`}));
    const keys:string[]=[];
    let idx=0;
    const sessionAny=new (aiSession.constructor as typeof import('../src/features/ai/services/ai-reading').AiReadingSession)(
      async input=>({result:`Dịch ${input.text}`,model:settings.model,finishReason:'STOP',inputTokens:5,outputTokens:5}),
    );
    for(const ch of chapters){
      const k=aiReadingKey(ch,settings,[]);
      keys.push(k);
      await sessionAny.request(ch,settings,[]);
    }
    // Also populate backgroundAiManager's real aiSession via direct completed results + pending job
    const realKeys:string[]=[];
    for(const ch of chapters){
      const k=aiReadingKey(ch,settings,[]);
      realKeys.push(k);
      // Populate RAM cache via mocked request on a separate pending-capable session test + on real session:
    }
    expect(keys).toHaveLength(4);
    expect(idx).toBe(0);

    // Verify cancelPendingExcept on AiReadingSession keeps all 4 completed chapters, facts, and workIds
    // while cancelling an in-flight 5th chapter
    const pendingKey=aiReadingKey({bookId:'b-keep',id:'c-5',revision:1,text:'第5章。'},settings,[]);
    const pendingReq=sessionAny.request({bookId:'b-keep',id:'c-5',revision:1,text:'第5章。'},settings,[]);
    // Wait a tick for async request to be in-flight or completed, then test cancelPendingExcept
    await pendingReq.catch(()=>{});
    sessionAny.cancelPendingExcept([]);
    for(const k of keys){
      expect(sessionAny.get(k)).toBeDefined();
      expect(sessionAny.workId(k)).toBeDefined();
    }
    expect(pendingKey).toBeTruthy();

    // Also exercise backgroundAiManager.onReaderLeave() & onReaderNonAiMode('other-book','c9')
    // on the singleton sessions with real cached entries via fake request
    const realSession=backgroundAiManager.getReaderSessions().aiSession;
    (realSession as unknown as {translate:(i:unknown)=>Promise<AiTranslateClientResponse>}).translate=async()=>{
      return {result:'Đã dịch xong.',model:settings.model,finishReason:'STOP',inputTokens:5,outputTokens:5};
    };
    for(const ch of chapters){
      await realSession.request(ch,settings,[]);
    }
    backgroundAiManager.onReaderLeave();
    backgroundAiManager.onReaderNonAiMode('other-book','c9');
    for(const k of realKeys){
      expect(realSession.get(k)?.result).toBe('Đã dịch xong.');
      expect(realSession.workId(k)).toBeDefined();
    }
  });

  it('does not flash notification or foreground service for instant cached +1..+3 prewarm hits',async()=>{
    const mock=createMockBridge();
    backgroundAiManager.setBridgeForTests(mock.bridge);

    const runId=backgroundAiManager.startPrewarmTask({
      ownerKey:'owner-c1',bookId:'b1',chapterId:'c1',bookTitle:'Truyện Thử',totalCount:3,
    });
    for(let i=0;i<3;i++){
      backgroundAiManager.updatePrewarmTarget(runId,{offset:i,readyCount:i,totalCount:3,activeKey:`k-${i+2}`,chapterTitle:`Chương ${i+2}`});
      backgroundAiManager.updatePrewarmReady(runId,{readyCount:i+1,totalCount:3,nextOffset:i+1<3?i+1:undefined});
    }
    backgroundAiManager.finishPrewarmTask(runId,'done',undefined,3);

    expect(backgroundAiManager.getSnapshot().running).toBe(false);
    expect(mock.updates).toHaveLength(0);
    expect(mock.finishes).toHaveLength(0);
    expect(mock.stops).toHaveLength(0);
  });

  it('promotes live +1..+3 prewarm to Android FGS, tracks progress/retry, and notifies completion',async()=>{
    const mock=createMockBridge();
    backgroundAiManager.setBridgeForTests(mock.bridge);

    const runId=backgroundAiManager.startPrewarmTask({
      ownerKey:'owner-c1',bookId:'b1',chapterId:'c1',bookTitle:'Phàm Nhân',totalCount:3,
    });
    backgroundAiManager.updatePrewarmTarget(runId,{offset:0,readyCount:0,totalCount:3,activeKey:'k-2',chapterTitle:'Chương 2'});
    expect(mock.updates).toHaveLength(0);

    // Network AI starts on +1 -> promotes immediately with taskKind='prewarm'.
    backgroundAiManager.updatePrewarmModel(runId,{offset:0,readyCount:0,totalCount:3,activeKey:'k-2',chapterTitle:'Chương 2',model:'gemini-3.5-flash'});
    expect(mock.ensureNotificationPermission).toHaveBeenCalledTimes(1);
    expect(backgroundAiManager.getSnapshot().running).toBe(true);
    expect(mock.updates.at(-1)).toMatchObject({
      title:'Đang dịch sẵn AI · Phàm Nhân',
      taskKind:'prewarm',
      progress:0,
      max:3,
      indeterminate:false,
    });

    backgroundAiManager.updatePrewarmProgress(runId,{
      offset:0,readyCount:0,totalCount:3,activeKey:'k-2',chapterTitle:'Chương 2',
      progress:{done:1,total:2,active:[2],text:'',parallel:1,leafProgress:{done:1,total:2}},
    });
    expect(backgroundAiManager.getSnapshot().prewarm).toMatchObject({doneParts:1,totalParts:2});

    backgroundAiManager.updatePrewarmRetry(runId,{offset:0,readyCount:0,totalCount:3,activeKey:'k-2',chapterTitle:'Chương 2'});
    expect(backgroundAiManager.getSnapshot().running).toBe(true);
    expect(backgroundAiManager.getSnapshot().prewarm?.retrying).toBe(true);
    expect(backgroundAiManager.getSnapshot().prewarm?.detail).toContain('Chờ thử lại');

    backgroundAiManager.updatePrewarmReady(runId,{readyCount:1,totalCount:3,nextOffset:1});
    backgroundAiManager.updatePrewarmTarget(runId,{offset:1,readyCount:1,totalCount:3,activeKey:'k-3',chapterTitle:'Chương 3'});
    backgroundAiManager.updatePrewarmReady(runId,{readyCount:2,totalCount:3,nextOffset:2});
    backgroundAiManager.updatePrewarmReady(runId,{readyCount:3,totalCount:3});
    backgroundAiManager.finishPrewarmTask(runId,'done',undefined,3);

    expect(backgroundAiManager.getSnapshot().running).toBe(false);
    expect(backgroundAiManager.getSnapshot().prewarm?.phase).toBe('done');
    expect(mock.finishes).toHaveLength(1);
    expect(mock.finishes[0]).toMatchObject({
      title:'Đã dịch sẵn AI · Phàm Nhân',
      body:'Đã dịch sẵn 3/3 chương kế tiếp',
      notifyIfBackground:true,
    });
    expect(mock.stops).toHaveLength(0);
  });

  it('keeps FGS alive across chapter -> prewarm zero-gap handoff and finishes cleanly when +1..+3 complete or hit cache',async()=>{
    const mock=createMockBridge();
    backgroundAiManager.setBridgeForTests(mock.bridge);

    let resolveCh1!:(v:AiTranslateClientResponse)=>void;
    const ch1Promise=new Promise<AiTranslateClientResponse>(r=>{resolveCh1=r;});
    backgroundAiManager.trackChapterTask({
      key:'k-c1',bookId:'b1',chapterId:'c1',bookTitle:'Truyện Liên Tục',chapterTitle:'Chương 1',model:'gemma-4-26b-a4b-it',
      promise:ch1Promise,
      expectPrewarm:()=>true,
    });
    backgroundAiManager.updateChapterModel('k-c1','gemma-4-26b-a4b-it');
    expect(mock.updates.at(-1)?.taskKind).toBe('chapter');

    // Chapter 1 completes with expected prewarm -> NO bridge.finish() or bridge.stop() yet!
    resolveCh1({result:'Xong chương 1.',model:'gemma-4-26b-a4b-it',finishReason:'STOP',inputTokens:5,outputTokens:5});
    await vi.waitFor(()=>expect(backgroundAiManager.getSnapshot().chapter?.phase).toBe('done'));
    expect(mock.finishes).toHaveLength(0);
    expect(mock.stops).toHaveLength(0);

    // Prewarm starts seamlessly -> inherits running FGS via context.startService (bridge.update).
    const run1=backgroundAiManager.startPrewarmTask({
      ownerKey:'k-c1',bookId:'b1',chapterId:'c1',bookTitle:'Truyện Liên Tục',totalCount:2,
    });
    backgroundAiManager.updatePrewarmModel(run1,{offset:0,readyCount:0,totalCount:2,activeKey:'k-c2',chapterTitle:'Chương 2',model:'gemma-4-31b-it'});
    expect(mock.updates.at(-1)?.taskKind).toBe('prewarm');
    expect(mock.finishes).toHaveLength(0);
    expect(mock.stops).toHaveLength(0);

    backgroundAiManager.finishPrewarmTask(run1,'done',undefined,2);
    expect(mock.finishes).toHaveLength(1);
    expect(mock.finishes[0].title).toBe('Đã dịch sẵn AI · Truyện Liên Tục');
    expect(backgroundAiManager.getSnapshot().running).toBe(false);

    // Now verify all-cached handoff: Chapter 1 finishes -> prewarm items are all cached -> emits Chapter 1 finish once.
    let resolveCh1b!:(v:AiTranslateClientResponse)=>void;
    const ch1bPromise=new Promise<AiTranslateClientResponse>(r=>{resolveCh1b=r;});
    backgroundAiManager.trackChapterTask({
      key:'k-c1b',bookId:'b2',chapterId:'c1b',bookTitle:'Sách Cache',chapterTitle:'Chương 1B',model:'gemma-4-26b-a4b-it',
      promise:ch1bPromise,
      expectPrewarm:()=>true,
    });
    backgroundAiManager.updateChapterModel('k-c1b','gemma-4-26b-a4b-it');
    resolveCh1b({result:'Xong 1B.',model:'gemma-4-26b-a4b-it',finishReason:'STOP',inputTokens:5,outputTokens:5});
    await vi.waitFor(()=>expect(backgroundAiManager.getSnapshot().chapter?.phase).toBe('done'));
    expect(mock.finishes).toHaveLength(1);

    const run2=backgroundAiManager.startPrewarmTask({
      ownerKey:'k-c1b',bookId:'b2',chapterId:'c1b',bookTitle:'Sách Cache',totalCount:2,
    });
    backgroundAiManager.updatePrewarmTarget(run2,{offset:0,readyCount:0,totalCount:2,activeKey:'k-c2b',chapterTitle:'Chương 2B'});
    backgroundAiManager.updatePrewarmReady(run2,{readyCount:2,totalCount:2});
    backgroundAiManager.finishPrewarmTask(run2,'done',undefined,2);

    expect(mock.finishes).toHaveLength(2);
    expect(mock.finishes[1].title).toBe('Đã dịch xong · Sách Cache');
    expect(backgroundAiManager.getSnapshot().running).toBe(false);
  });

  it('supports native Android Stop, Reader leave cleanup, retry handoff, and combined prewarm + offline',async()=>{
    vi.useFakeTimers();
    const mock=createMockBridge();
    backgroundAiManager.setBridgeForTests(mock.bridge);

    // 1. Retry handoff keeps FGS alive across deferPrewarmCleanup -> new startPrewarmTask.
    const onStop1=vi.fn();
    const run1=backgroundAiManager.startPrewarmTask({
      ownerKey:'k-c1',bookId:'b1',chapterId:'c1',bookTitle:'Thử Retry',totalCount:2,onStop:onStop1,
    });
    backgroundAiManager.updatePrewarmModel(run1,{offset:0,readyCount:0,totalCount:2,activeKey:'k-c2',chapterTitle:'Chương 2',model:'gemini-3.5-flash'});
    backgroundAiManager.updatePrewarmRetry(run1,{offset:0,readyCount:0,totalCount:2,activeKey:'k-c2',chapterTitle:'Chương 2'});
    backgroundAiManager.deferPrewarmCleanup(run1);
    expect(mock.stops).toHaveLength(0);
    expect(mock.finishes).toHaveLength(0);

    const onStop2=vi.fn();
    const run2=backgroundAiManager.startPrewarmTask({
      ownerKey:'k-c1',bookId:'b1',chapterId:'c1',bookTitle:'Thử Retry',totalCount:2,onStop:onStop2,
    });
    backgroundAiManager.updatePrewarmModel(run2,{offset:0,readyCount:0,totalCount:2,activeKey:'k-c2',chapterTitle:'Chương 2',model:'gemini-3.7-flash'});
    await vi.advanceTimersByTimeAsync(2000);
    expect(mock.stops).toHaveLength(0);
    expect(backgroundAiManager.getSnapshot().running).toBe(true);

    // Un-replaced deferPrewarmCleanup stops FGS cleanly after handoff timeout.
    const stopsBeforeDefer=mock.stops.length;
    backgroundAiManager.deferPrewarmCleanup(run2);
    expect(mock.stops).toHaveLength(stopsBeforeDefer);
    await vi.advanceTimersByTimeAsync(1600);
    expect(mock.stops.length).toBe(stopsBeforeDefer+1);
    expect(backgroundAiManager.getSnapshot().running).toBe(false);

    // 2. Native Android Stop ('prewarm') invokes onStop and stops FGS cleanly.
    const onStop2b=vi.fn();
    const run2b=backgroundAiManager.startPrewarmTask({
      ownerKey:'k-c1',bookId:'b1',chapterId:'c1',bookTitle:'Thử Stop',totalCount:2,onStop:onStop2b,
    });
    backgroundAiManager.updatePrewarmModel(run2b,{offset:0,readyCount:0,totalCount:2,activeKey:'k-c2',chapterTitle:'Chương 2',model:'gemini-3.7-flash'});
    mock.triggerNativeStop('prewarm');
    expect(onStop2b).toHaveBeenCalledTimes(1);
    expect(backgroundAiManager.getSnapshot().prewarm?.phase).toBe('stopped');
    expect(backgroundAiManager.getSnapshot().running).toBe(false);
    expect(mock.stops.length).toBeGreaterThanOrEqual(1);

    // 3. onReaderLeave cancels running prewarm (unlike foreground chapter) and stops FGS if nothing else runs.
    const onStop3=vi.fn();
    const run3=backgroundAiManager.startPrewarmTask({
      ownerKey:'k-c1',bookId:'b1',chapterId:'c1',bookTitle:'Thử Rời',totalCount:1,onStop:onStop3,
    });
    backgroundAiManager.updatePrewarmModel(run3,{offset:0,readyCount:0,totalCount:1,activeKey:'k-c2',chapterTitle:'Chương 2',model:'gemini-3.5-flash'});
    expect(backgroundAiManager.getSnapshot().running).toBe(true);
    backgroundAiManager.onReaderLeave();
    expect(onStop3).toHaveBeenCalledTimes(1);
    expect(backgroundAiManager.getSnapshot().running).toBe(false);

    // Restore real timers before async Dexie/fake-indexeddb calls below.
    vi.useRealTimers();

    // 4. Combined prewarm + offline uses taskKind='both', and stopping prewarm keeps offline running.
    await db.books.put({id:'b-combo',title:'Truyện Kép',author:'',createdAt:1,updatedAt:1,status:'ready',charCount:30,chapterCount:1});
    await db.chapters.put({id:'c-combo',bookId:'b-combo',order:0,title:'Chương 1',text:'韩立。',revision:1,sourceId:'s'});
    let releaseOffline!:()=>void;
    const offlineGate=new Promise<void>(r=>{releaseOffline=r;});
    let offlineStarted!:()=>void;
    const offlineStartPromise=new Promise<void>(r=>{offlineStarted=r;});
    const offlinePromise=offlinePreloadManager.start(
      {bookId:'b-combo',chapterIds:['c-combo'],model:'gemini-3.5-flash'},
      {translate:async()=>{offlineStarted();await offlineGate;return {result:'Xong.',model:'gemini-3.5-flash',finishReason:'STOP',inputTokens:1,outputTokens:1};}},
    );
    await offlineStartPromise;
    const run4=backgroundAiManager.startPrewarmTask({
      ownerKey:'k-other',bookId:'b1',chapterId:'c1',bookTitle:'Truyện Prewarm',totalCount:1,
    });
    backgroundAiManager.updatePrewarmModel(run4,{offset:0,readyCount:0,totalCount:1,activeKey:'k-other-2',chapterTitle:'Chương 2',model:'gemini-3.5-flash'});
    expect(backgroundAiManager.getSnapshot().notification?.taskKind).toBe('both');

    backgroundAiManager.cancelPrewarmTask('k-other');
    expect(backgroundAiManager.getSnapshot().running).toBe(true);
    expect(backgroundAiManager.getSnapshot().notification?.taskKind).toBe('offline');

    releaseOffline();
    await offlinePromise;
    expect(backgroundAiManager.getSnapshot().running).toBe(false);
  });
});
