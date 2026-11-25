import {createHash} from 'node:crypto';
import {describe,expect,it} from 'vitest';
import {anthologyGroups,deriveAnthologyFiles,scanAnthology} from '../src/features/import-export/services/anthology';
import {compileCustomRegex} from '../src/features/import-export/services/custom-regex';
import {previewChapters,StreamingSplitter,type Part} from '../src/features/import-export/services/splitter';

function split(source:string,chunk:number,pattern:string,max=0){
  const regex=compileCustomRegex(pattern);
  const parts:Part[]=[];
  const splitter=new StreamingSplitter('Mở đầu',part=>parts.push(part),regex,max);
  for(let at=0;at<source.length;at+=chunk)splitter.feed(source.slice(at,at+chunk));
  splitter.feed('',true);
  expect(parts.map(part=>part.text).join('')).toBe(source.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n'));
  return parts;
}

function encodeBom(text:string,encoding:'utf-8'|'utf-16le'|'utf-16be'){
  if(encoding==='utf-8')return new Uint8Array(Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),Buffer.from(text,'utf8')]));
  const body=Buffer.from(text,'utf16le');
  if(encoding==='utf-16be')body.swap16();
  return new Uint8Array(Buffer.concat([Buffer.from(encoding==='utf-16be'?[0xfe,0xff]:[0xff,0xfe]),body]));
}

describe('custom regex compiler & flags',()=>{
  it('supports imu defaults, ES2024 v fallback, ES2025 inline modifiers, and /pattern/flags',()=>{
    expect(compileCustomRegex('')).toBeUndefined();
    const plain=compileCustomRegex('^Chương \\d+')!;
    expect(plain.flags).toContain('i');
    expect(plain.flags).toContain('m');
    expect(plain.flags).toContain('u');

    const vSet=compileCustomRegex('^[\\p{sc=Han}--[一二]]$')!;
    expect(vSet.flags).toContain('v');
    expect(vSet.test('三')).toBe(true);
    expect(vSet.test('一')).toBe(false);

    const mod=compileCustomRegex('/(?-i:Chapter)\\s+\\d+/iu')!;
    expect(mod.test('Chapter 1')).toBe(true);
    expect(mod.test('CHAPTER 1')).toBe(false);

    const exact=compileCustomRegex('/^BOOK/ms')!;
    expect(exact.flags).not.toContain('i');
    expect(exact.test('BOOK A')).toBe(true);
    expect(exact.test('book a')).toBe(false);

    expect(()=>compileCustomRegex('[')).toThrow();
    expect(()=>compileCustomRegex('/abc/z')).toThrow();
    expect(()=>compileCustomRegex('/abc/uv')).toThrow();
  });
});

describe('StreamingSplitter cross-line & mid-line Lookbehind',()=>{
  it.each([1,3,7,1024])('splits on cross-line positive lookbehind for feed size %s without losing text',chunk=>{
    const source='Lời tựa\nChương 1 không cách dòng trống\nThân 1\n\nChương 2 sau dòng trống\nThân 2\n---\n第3章 sau gạch ngang\nCuối';
    const partsA=split(source,chunk,'(?<=\\n\\n)Chương \\d+.*');
    expect(partsA.map(p=>p.title)).toEqual(['Mở đầu','Chương 2 sau dòng trống']);
    const partsB=split(source,chunk,'(?<=^---\\n)第\\d+章.*');
    expect(partsB.map(p=>p.title)).toEqual(['Mở đầu','第3章 sau gạch ngang']);
  });

  it.each([1,7,1024])('supports negative lookbehind across lines for feed size %s',chunk=>{
    const source='作者：张三\n第1章 假标题\n正文1\n正常段落\n第2章 真标题\n正文2';
    const parts=split(source,chunk,'(?<!作者：.*\\n)^第\\d+章.*');
    expect(parts.map(p=>p.title)).toEqual(['Mở đầu','第2章 真标题']);
  });

  it.each([1,3,7,1024])('splits mid-line using lookbehind and zero-width lookbehind+lookahead across feed size %s',chunk=>{
    const source='前文🙂。第1章 甲！第2章 乙\n正文继续';
    const partsMatched=split(source,chunk,'(?<=[。！？])第\\d+章');
    expect(partsMatched.map(p=>p.title)).toEqual(['Mở đầu','第1章 甲！','第2章 乙']);
    const partsZeroWidth=split(source,chunk,'(?<=[。！？])(?=第\\d+章)');
    expect(partsZeroWidth.map(p=>p.title)).toEqual(['Mở đầu','第1章 甲！','第2章 乙']);
  });

  it('keeps leading whitespace sensitivity for lookbehind while preserving trimmed fallback for plain ^ patterns',()=>{
    const source='Mở đầu\n  Chương 2 có thụt đầu dòng\nThân\nChương 3 sát lề\nCuối';
    expect(split(source,7,'(?<! )Chương \\d+.*').map(p=>p.title)).toEqual(['Mở đầu','Chương 3 sát lề']);
    expect(split(source,7,'^Chương \\d+.*').map(p=>p.title)).toEqual(['Mở đầu','Chương 2 có thụt đầu dòng','Chương 3 sát lề']);
  });

  it('previewChapters supports Lookbehind and /pattern/flags',()=>{
    const source='Mở đầu\n\nBOOK 1\nA\n\nbook 2\nB';
    expect(previewChapters(source,{maxChars:0,pattern:'/(?<=\\n\\n)BOOK \\d+/m'}).map(c=>c.title)).toEqual(['Truyện','BOOK 1']);
  });
});

describe('scanAnthology & deriveAnthologyFiles Lookbehind',()=>{
  it.each(['utf-8','utf-16le','utf-16be'] as const)('splits anthology with cross-line lookbehind on %s while preserving exact bytes',async encoding=>{
    const text='Mở đầu\r\nBOOK 0 bỏ qua\r\nNội dung 0\r\n\r\nBOOK 1 truyện một\r\n甲😀\r\n\r\nBOOK 2 truyện hai\r\n乙\r\n';
    const raw=encodeBom(text,encoding);
    const file=new File([raw],'anthology.txt');
    const outline=await scanAnthology(file,'utf-8','(?<=\\n\\n)BOOK \\d+.*');
    expect(outline.markers.map(m=>m.title)).toEqual(['BOOK 1 truyện một','BOOK 2 truyện hai']);
    const groups=anthologyGroups(outline,outline.starts);
    const parts=await deriveAnthologyFiles(file,outline,outline.starts,groups.map(g=>g.title));
    const joined=new Uint8Array(await new Blob(parts).arrayBuffer());
    expect(joined).toEqual(raw);
    expect(outline.sha256).toBe(createHash('sha256').update(raw).digest('hex'));
    for(const part of parts){
      const partBytes=new Uint8Array(await part.arrayBuffer());
      expect(()=>new TextDecoder(encoding,{fatal:true}).decode(partBytes)).not.toThrow();
    }
  });

  it.each(['utf-8','utf-16le'] as const)('splits mid-line on line 1 (with BOM) and later lines using lookbehind on %s',async encoding=>{
    const text='Lời mở đầu🙂。BOOK 1 một\r\nNội dung 1。BOOK 2 hai\r\nKết';
    const raw=encodeBom(text,encoding);
    const file=new File([raw],'midline.txt');
    const outline=await scanAnthology(file,'utf-8','(?<=。)(?=BOOK \\d+)');
    expect(outline.markers.map(m=>m.title)).toEqual(['BOOK 1 một','BOOK 2 hai']);
    const parts=await deriveAnthologyFiles(file,outline,outline.starts,['Một','Hai']);
    const joined=new Uint8Array(await new Blob(parts).arrayBuffer());
    expect(joined).toEqual(raw);
    expect(new TextDecoder(encoding,{fatal:true}).decode(await parts[0].arrayBuffer())).toContain('Lời mở đầu🙂。');
    expect(new TextDecoder(encoding,{fatal:true}).decode(await parts[1].arrayBuffer())).toContain('BOOK 2 hai');
  });

  it('splits mid-line on GB18030 with 2-byte and 4-byte characters while preserving exact bytes',async()=>{
    const prefix=new Uint8Array([...Buffer.from([0xd5,0xfd,0xce,0xc4]),0x81,0x30,0x81,0x30,...Buffer.from([0xa1,0xa3])]); // 正文<4-byte-gb18030>。
    const book1=Buffer.from('BOOK 1\r\n');
    const mid=Buffer.from([0xb5,0xda,0xd2,0xbb,0xd5,0xc2,0xa1,0xa3]); // 第一章。
    const book2=Buffer.from('BOOK 2\r\n');
    const tail=Buffer.from([0xbd,0xe1,0xca,0xf8]); // 结束
    const raw=new Uint8Array([...prefix,...book1,...mid,...book2,...tail]);
    const file=new File([raw],'gb.txt');
    const outline=await scanAnthology(file,'gb18030','(?<=。)BOOK \\d+');
    expect(outline.encoding).toBe('gb18030');
    expect(outline.markers.map(m=>m.title)).toEqual(['BOOK 1','BOOK 2']);
    const parts=await deriveAnthologyFiles(file,outline,outline.starts,['Tập 1','Tập 2']);
    expect(new Uint8Array(await new Blob(parts).arrayBuffer())).toEqual(raw);
    expect(new TextDecoder('gb18030',{fatal:true}).decode(await parts[0].arrayBuffer())).toContain('BOOK 1');
    expect(new TextDecoder('gb18030',{fatal:true}).decode(await parts[1].arrayBuffer())).toBe('BOOK 2\r\n结束');
  });
});
