import {describe,expect,it,vi} from 'vitest';
import {
  attachWebWakeLock,
  shouldYieldAutoScroll,
  tocPageForChapter,
  type WakeLockSentinelLike,
} from '../src/features/reader/services/reader-ergonomics';

describe('reader ergonomics (Mục 5)',()=>{
  it('acquires, releases on hide, re-acquires on visible, and handles rejection safely',async()=>{
    let visibilityState:'visible'|'hidden'='visible';
    const listeners=new Set<()=>void>();
    const doc={
      get visibilityState(){return visibilityState;},
      addEventListener:(_type:string,cb:()=>void)=>listeners.add(cb),
      removeEventListener:(_type:string,cb:()=>void)=>listeners.delete(cb),
    };
    const releaseSpies:ReturnType<typeof vi.fn>[]=[];
    const request=vi.fn(async()=>{
      const release=vi.fn(async()=>{sentinel.released=true;});
      releaseSpies.push(release);
      const sentinel:WakeLockSentinelLike={released:false,release};
      return sentinel;
    });
    const states:boolean[]=[];
    const dispose=attachWebWakeLock(true,{nav:{wakeLock:{request}},doc:doc as unknown as Document,onStateChange:s=>states.push(s)});
    await vi.waitFor(()=>expect(request).toHaveBeenCalledTimes(1));
    expect(states.at(-1)).toBe(true);

    // Tab hidden -> releases lock
    visibilityState='hidden';
    for(const cb of listeners)cb();
    await vi.waitFor(()=>expect(releaseSpies[0]).toHaveBeenCalledTimes(1));
    expect(states.at(-1)).toBe(false);

    // Tab visible again -> re-acquires lock
    visibilityState='visible';
    for(const cb of listeners)cb();
    await vi.waitFor(()=>expect(request).toHaveBeenCalledTimes(2));
    expect(states.at(-1)).toBe(true);

    // Dispose -> releases second lock & cleans listener
    dispose();
    await vi.waitFor(()=>expect(releaseSpies[1]).toHaveBeenCalledTimes(1));
    expect(listeners.size).toBe(0);

    // Rejection does not throw
    const failingReq=vi.fn(async()=>{throw new Error('Battery saver');});
    const dispose2=attachWebWakeLock(true,{nav:{wakeLock:{request:failingReq}},doc:doc as unknown as Document});
    await vi.waitFor(()=>expect(failingReq).toHaveBeenCalledTimes(1));
    dispose2();
  });

  it('yields auto-scroll for reduced motion, overlays, TTS, text selection, hidden tab, and manual scroll',()=>{
    const clean={pausedByOverlay:false,pausedByTts:false,manualScrollUntil:0,hasTextSelection:false,documentHidden:false,reducedMotion:false};
    expect(shouldYieldAutoScroll(clean,1000)).toBe(false);
    expect(shouldYieldAutoScroll({...clean,reducedMotion:true},1000)).toBe(true);
    expect(shouldYieldAutoScroll({...clean,documentHidden:true},1000)).toBe(true);
    expect(shouldYieldAutoScroll({...clean,pausedByTts:true},1000)).toBe(true);
    expect(shouldYieldAutoScroll({...clean,pausedByOverlay:true},1000)).toBe(true);
    expect(shouldYieldAutoScroll({...clean,hasTextSelection:true},1000)).toBe(true);
    expect(shouldYieldAutoScroll({...clean,manualScrollUntil:2000},1000)).toBe(true);
    expect(shouldYieldAutoScroll({...clean,manualScrollUntil:500},1000)).toBe(false);
  });

  it('locates chapter page accurately across >60 chapters in ascending and descending order',()=>{
    const chapters=Array.from({length:150},(_,i)=>({id:`ch-${i+1}`}));
    // Chapter 125 is at index 124 -> page 2 (120..149) ascending
    expect(tocPageForChapter(chapters,'ch-125',false,60)).toBe(2);
    // Descending: index 150 - 1 - 124 = 25 -> page 0 (0..59)
    expect(tocPageForChapter(chapters,'ch-125',true,60)).toBe(0);
    // Chapter 5 is index 4 ascending (page 0), index 145 descending (page 2)
    expect(tocPageForChapter(chapters,'ch-5',false,60)).toBe(0);
    expect(tocPageForChapter(chapters,'ch-5',true,60)).toBe(2);
    // Missing chapter falls back to page 0
    expect(tocPageForChapter(chapters,'missing',true,60)).toBe(0);
  });
});
