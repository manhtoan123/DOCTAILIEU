import 'fake-indexeddb/auto';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {convertCache} from '../src/features/names-convert/services/convert-cache';

vi.mock('../src/core/db',()=>({
  db:{
    dictionaries:{toArray:vi.fn(async()=>[]),count:vi.fn(async()=>1)},
    settings:{get:vi.fn(async()=>undefined)},
  },
}));

class PriorityWorker extends EventTarget {
  static instances:PriorityWorker[]=[];
  messages:any[]=[];
  blockNext=false;
  pending:any[]=[];
  constructor(){super();PriorityWorker.instances.push(this);}
  postMessage(message:any){
    this.messages.push(message);
    if(message.type==='load'){
      queueMicrotask(()=>{
        this.dispatchEvent(new MessageEvent('message',{data:{id:message.id,type:'progress',message:'Đang mở',percent:50}}));
        this.dispatchEvent(new MessageEvent('message',{data:{id:message.id,type:'result',result:[]}}));
      });
      return;
    }
    if(this.blockNext){this.pending.push(message);return;}
    queueMicrotask(()=>this.reply(message));
  }
  reply(message=this.pending.shift()){
    if(!message)return;
    const text=String(message.text??'');
    this.dispatchEvent(new MessageEvent('message',{data:{id:message.id,type:'result',result:[{sourceStart:0,sourceEnd:text.length,source:text,targetText:text,type:'original',hanviet:'',meanings:[]}]}}));
  }
  terminate(){}
}

afterEach(async()=>{
  vi.unstubAllGlobals();
  vi.resetModules();
  PriorityWorker.instances=[];
  await convertCache.entries.clear();
  await convertCache.meta.clear();
});

describe('language-client performance guarantees',()=>{
  it('suppresses progress % spam for fast loads and serves repeat hits from RAM LRU',async()=>{
    vi.stubGlobal('Worker',PriorityWorker);
    const statuses:string[]=[];
    const c=await import('../src/features/names-convert/services/language-client');
    c.setLanguageStatus(s=>{if(s)statuses.push(s);});
    const first=await c.convert('甲乙',[]);
    expect(first[0].targetText).toBe('甲乙');
    expect(statuses).toEqual([]);
    const getSpy=vi.spyOn(convertCache,'get');
    const second=await c.convert('甲乙',[]);
    expect(second).toEqual(first);
    expect(getSpy).not.toHaveBeenCalled();
    c.resetLanguage();
  });

  it('runs high-priority chapter converts ahead of queued low-priority title/prefetch jobs and honors AbortSignal',async()=>{
    vi.stubGlobal('Worker',PriorityWorker);
    const c=await import('../src/features/names-convert/services/language-client');
    // Warm load first
    await c.convert('init',[]);
    const worker=PriorityWorker.instances[0];
    worker.blockNext=true;

    const firstBlocking=c.convert('blocking',[]);
    await vi.waitFor(()=>expect(worker.pending).toHaveLength(1));

    const ac=new AbortController();
    const cancelledLow=c.prefetchConvert('cancelled-next',[],undefined,ac.signal);
    const queuedLow=c.convertTitleLocal('low-title',[]);
    const urgentHigh=c.convert('urgent-chapter',[]);
    ac.abort();
    await expect(cancelledLow).rejects.toMatchObject({name:'AbortError'});

    worker.blockNext=false;
    worker.reply(); // release 'blocking'
    await Promise.all([firstBlocking,urgentHigh,queuedLow]);

    const convertTexts=worker.messages.filter(m=>m.type==='convert').map(m=>m.text);
    expect(convertTexts).toEqual(['init','blocking','urgent-chapter','low-title']);
    c.resetLanguage();
  });
});
