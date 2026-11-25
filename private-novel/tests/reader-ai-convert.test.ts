import {expect,test,vi} from 'vitest';
import {convertRemainingHan} from '../src/features/reader/services/reader-ai-convert';

test('converts residual Han in saved AI text and keeps names, media and node boundaries',async()=>{
  const convert=vi.fn(async(text:string)=>text==='森'?'sâm':text);
  const input=['trở nên âm森 rợn người.','森. [i]森.png[/] 李明','字'];
  const output=await convertRemainingHan(input,['李明'],convert,new AbortController().signal);
  expect(output).toEqual(['trở nên âm sâm rợn người.','sâm. [i]森.png[/] 李明','字']);
  expect(convert.mock.calls).toEqual([['森'],['字']]);
});
