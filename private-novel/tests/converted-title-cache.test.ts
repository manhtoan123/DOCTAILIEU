import {beforeEach,describe,expect,it,vi} from 'vitest';
import {
  CONVERTED_TITLE_CACHE_KEY,
  flushConvertedTitleCache,
  readCachedConvertedTitle,
  resetConvertedTitleCacheForTests,
  runDeduplicatedTitleConvert,
  writeCachedConvertedTitle,
} from '../src/features/names-convert/services/converted-title-cache';

describe('converted-title-cache',()=>{
  const store=new Map<string,string>();

  beforeEach(()=>{
    store.clear();
    resetConvertedTitleCacheForTests();
    Object.defineProperty(globalThis,'localStorage',{
      configurable:true,
      value:{
        getItem:(key:string)=>store.get(key)??null,
        setItem:(key:string,value:string)=>{store.set(key,value);},
      },
    });
  });

  it('persists converted titles and restores them synchronously after reload',()=>{
    writeCachedConvertedTitle('','此局胜天半子','Thử cục thắng thiên bán tử','sig-1');
    flushConvertedTitleCache();
    expect(store.get(CONVERTED_TITLE_CACHE_KEY)).toContain('Thử cục thắng thiên bán tử');

    // Simulate page reload by resetting in-memory map
    resetConvertedTitleCacheForTests();
    expect(readCachedConvertedTitle('','此局胜天半子')).toEqual({
      value:'Thử cục thắng thiên bán tử',
      signature:'sig-1',
    });
  });

  it('does not cache raw unchanged Chinese text',()=>{
    writeCachedConvertedTitle('','此局胜天半子','此局胜天半子','sig-1');
    flushConvertedTitleCache();
    expect(readCachedConvertedTitle('','此局胜天半子')).toBeUndefined();
  });

  it('deduplicates concurrent conversions for the same key',async()=>{
    const task=vi.fn(async()=>'Thử cục thắng thiên bán tử');
    const [a,b]=await Promise.all([
      runDeduplicatedTitleConvert('k1',task,false),
      runDeduplicatedTitleConvert('k1',task,false),
    ]);
    expect(a).toBe('Thử cục thắng thiên bán tử');
    expect(b).toBe('Thử cục thắng thiên bán tử');
    expect(task).toHaveBeenCalledTimes(1);
  });
});
