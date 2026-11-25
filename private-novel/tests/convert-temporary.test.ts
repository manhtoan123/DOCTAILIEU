import 'fake-indexeddb/auto';
import {describe, it, expect} from 'vitest';
import {LanguageEngine} from '../src/features/names-convert/services/language';
import {mergeEntriesIntoNameDraft} from '../src/features/names-convert/services/name-packs';

describe('convertTemporary behaviour', () => {
  it('converts corner quotation marks and punctuation like normal reading', () => {
    const engine = new LanguageEngine();
    engine.add('vp', '什么=cái gì');
    engine.add('vp', '什=cái gì/thập');
    engine.add('vp', '啊=a');
    engine.add('vp', '这=này');
    engine.add('vp', '别在意=đừng để ý');
    engine.add('vp', '让=để/cho');
    engine.add('vp', '厕所=nhà vệ sinh');

    const source = `「什……？……啊」
「这……别在意」
「让……厕所」`;

    const tokens = engine.convert(source, [{key: '张三', value: 'Trương Tam'}], {
      reference: true,
      mode: 'vietphrase',
      standardizePunctuation: true,
      capitalize: true
    });

    const text = tokens.map(t => t.targetText).join('');
    expect(text).toContain('「Cái gì...?... A」');
    expect(text).toContain('「Này... Đừng để ý」');
    expect(text).toContain('「Để... Nhà vệ sinh」');
  });

  it('handles corner brackets correctly in openings and closings', () => {
    const engine = new LanguageEngine();
    engine.add('vp', '你好=xin chào');
    const source = '「你好」『你好』';
    const tokens = engine.convert(source, [], {
      reference: true,
      mode: 'vietphrase',
      standardizePunctuation: true,
      capitalize: true
    });
    expect(tokens.map(t => t.targetText).join('')).toBe('「Xin chào」 『Xin chào』');
  });

  it('uses single-meaning VietPhrase and prioritizes temporary Names over book Names', () => {
    const engine = new LanguageEngine();
    engine.add('vp', '让=để/cho/nhường');
    engine.add('vp', '林安=lâm an');

    const tokens = engine.convert('让林安走', [
      {key: '林安', value: 'Lâm An (Tạm)'},
    ], {
      reference: true,
      mode: 'vietphrase',
      multipleMeanings: false,
      standardizePunctuation: true,
      capitalize: true
    });

    const text = tokens.map(t => t.targetText).join('');
    expect(text).not.toContain('/');
    expect(text).toContain('Lâm An (Tạm)');
  });

  it('merges selected AI Name candidates into temporary draft without overwriting existing entries', () => {
    const draft = '$林安=Lâm An cũ\n# ghi chú';
    const merged = mergeEntriesIntoNameDraft(draft, [
      {key: '林安', value: 'Lâm An mới'},
      {key: '白云山', value: 'Bạch Vân Sơn'},
    ], [], 256_000);

    expect(merged.added).toBe(1);
    expect(merged.skipped).toBe(1);
    expect(merged.draft).toBe('$林安=Lâm An cũ\n# ghi chú\n$白云山=Bạch Vân Sơn');
  });
});
