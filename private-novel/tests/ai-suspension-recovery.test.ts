import {afterEach,describe,expect,it,vi} from 'vitest';
import {aiAutoRecoveryPlan} from '../src/features/ai/services/ai-auto-resume';
import {AiChapterJob} from '../src/features/ai/services/ai-job';
import {AiRunMetrics,readAiAttemptTimeline} from '../src/features/ai/services/ai-metrics';
import {AI_STREAM_CLIENT_GRACE_MS,AI_STREAM_FIRST_MS} from '../src/features/ai/services/ai-stream-protocol';
import {AiTranslateClientError,aiTranslate,friendlyAiError} from '../src/features/ai/services/ai-translate';

afterEach(()=>{
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('AI wake-from-freeze recovery',()=>{
  it('keeps normal 55s timeout as client_deadline with zero leaked timers',async()=>{
    vi.useFakeTimers();
    vi.setSystemTime(1_900_000_000_000);
    vi.stubGlobal('fetch',vi.fn(()=>new Promise<Response>(()=>{})));

    const pending=aiTranslate({text:'你好',model:'gemini-4-hydrogen'}).catch(e=>e);
    await vi.advanceTimersByTimeAsync(AI_STREAM_FIRST_MS+AI_STREAM_CLIENT_GRACE_MS);

    const err=await pending;
    expect(err).toBeInstanceOf(AiTranslateClientError);
    expect(err).toMatchObject({code:'ai_timeout',reason:'client_deadline'});
    expect(err.suspendedMs).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('classifies OS-suspended overdue timeout as background_suspended and marks attempt timeline',async()=>{
    vi.useFakeTimers();
    const t0=1_900_000_000_000;
    vi.setSystemTime(t0);
    vi.stubGlobal('fetch',vi.fn(()=>new Promise<Response>(()=>{})));

    const budget={id:crypto.randomUUID(),createdAt:t0,deadline:t0+240_000,sends:0};
    const metrics=new AiRunMetrics('txt',100,budget);
    const attemptId=metrics.beginAttempt('gemini-4-hydrogen','0');
    const pending=aiTranslate({text:'你好',model:'gemini-4-hydrogen'}).catch(e=>e);

    const firstLimit=AI_STREAM_FIRST_MS+AI_STREAM_CLIENT_GRACE_MS;
    await vi.advanceTimersByTimeAsync(firstLimit-1000);
    // Simulate OS freezing the WebView/renderer across screen-off for ~372s.
    vi.setSystemTime(t0+372_700);
    await vi.advanceTimersByTimeAsync(1000);

    const err=await pending;
    metrics.endAttempt(attemptId,err);

    expect(err).toBeInstanceOf(AiTranslateClientError);
    expect(err).toMatchObject({code:'ai_timeout',reason:'background_suspended'});
    expect(err.suspendedMs).toBeGreaterThanOrEqual(300_000);
    expect(friendlyAiError(err.code,err.reason)).toContain('tạm dừng ở nền');
    expect(vi.getTimerCount()).toBe(0);

    const timeline=readAiAttemptTimeline(budget.id);
    expect(timeline?.attempts[0]).toMatchObject({
      model:'gemini-4-hydrogen',
      status:'error',
      errorCode:'ai_timeout',
      suspended:true,
    });
  });

  it('extends AiChapterJob budget on background_suspended and deadlineTimer overshoot while enforcing sends and cap',async()=>{
    vi.useFakeTimers();
    const t0=1_900_000_000_000;
    vi.setSystemTime(t0);

    const limits={durationMs:240_000,sends:2};
    const job=new AiChapterJob(limits);
    const initialDeadline=job.budget.deadline;

    // 1. Overdue deadlineTimer extends instead of exhausting on chapter_deadline.
    let releaseWork!:()=>void;
    const running=job.run(()=>new Promise<string>(resolve=>{releaseWork=()=>resolve('ok');}));
    await vi.advanceTimersByTimeAsync(limits.durationMs-500);
    vi.setSystemTime(initialDeadline+372_700);
    await vi.advanceTimersByTimeAsync(500);
    expect(job.controller.signal.aborted).toBe(false);
    expect(job.budget.deadline).toBeGreaterThan(Date.now());
    releaseWork();
    expect(await running).toBe('ok');

    // 2. Catching background_suspended inside send() extends deadline & honors send_limit + MAX_SUSPEND_CREDIT_MS.
    const suspendedJob=new AiChapterJob({durationMs:240_000,sends:2});
    const prevDeadline=suspendedJob.budget.deadline;
    await expect(suspendedJob.send(async()=>{
      vi.setSystemTime(Date.now()+400_000);
      throw new AiTranslateClientError('ai_timeout','suspended',undefined,'background_suspended',undefined,undefined,undefined,345_000);
    })).rejects.toMatchObject({reason:'background_suspended'});
    expect(suspendedJob.budget.deadline).toBeGreaterThan(prevDeadline);

    // Next attempt succeeds immediately within extended deadline; 3rd send still hits send_limit.
    await expect(suspendedJob.send(async()=>'ok')).resolves.toBe('ok');
    expect(()=>suspendedJob.send(async()=>'never')).toThrow('Đợt dịch đã dùng hết lượt thử');

    // Credit cap (30m) stops unbounded extensions.
    const cappedJob=new AiChapterJob({durationMs:240_000,sends:10});
    for(let i=0;i<5;i++){
      await expect(cappedJob.send(async()=>{
        throw new AiTranslateClientError('ai_timeout','suspended',undefined,'background_suspended',undefined,undefined,undefined,1_000_000);
      })).rejects.toMatchObject({reason:'background_suspended'});
    }
    const afterCap=cappedJob.budget.deadline;
    await expect(cappedJob.send(async()=>{
      throw new AiTranslateClientError('ai_timeout','suspended',undefined,'background_suspended',undefined,undefined,undefined,1_000_000);
    })).rejects.toMatchObject({reason:'background_suspended'});
    expect(cappedJob.budget.deadline).toBe(afterCap);
  });

  it('schedules immediate 1s recovery via aiAutoRecoveryPlan after background suspension',()=>{
    const err=new AiTranslateClientError('ai_timeout','suspended',undefined,'background_suspended',undefined,undefined,undefined,320_000);
    expect(aiAutoRecoveryPlan(err,6,10_000,20_000)).toEqual({delay:1000,renewBudget:true});
    expect(aiAutoRecoveryPlan(err,6,50_000,20_000)).toEqual({delay:1000,renewBudget:false});
  });
});
