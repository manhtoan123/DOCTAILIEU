import {describe,expect,it} from 'vitest';
import {CANVAS_PRESETS,isCanvasPresetActive,resolveCanvasPreset,resolveSpeakingHighlightHex} from '../src/features/reader/services/canvas-presets';

describe('reader canvas presets',()=>{
  it('includes Giấy giản dị, Vàng cổ điển, and Nâu tối alongside the 5 existing presets',()=>{
    expect(CANVAS_PRESETS.map(p=>p.id)).toEqual(['light','sepia','simple-paper','classic-gold','sage','dark','warm-dark','oled']);
    const simple=CANVAS_PRESETS.find(p=>p.id==='simple-paper')!;
    const gold=CANVAS_PRESETS.find(p=>p.id==='classic-gold')!;
    const warmDark=CANVAS_PRESETS.find(p=>p.id==='warm-dark')!;
    expect(simple).toMatchObject({label:'Giấy giản dị',theme:'light',background:'#faf7f2',textColor:'#2a241e'});
    expect(gold).toMatchObject({label:'Vàng cổ điển',theme:'light',background:'#f4ecd8',textColor:'#3e3427'});
    expect(warmDark).toMatchObject({label:'Nâu tối',theme:'dark',background:'#2d2211',textColor:'#d1cdc7'});
  });

  it('requires exact background and textColor pair to activate custom presets',()=>{
    expect(resolveCanvasPreset({background:'#FAF7F2',textColor:'#2A241E'})).toBe('simple-paper');
    expect(resolveCanvasPreset({background:'#f4ecd8',textColor:'#3e3427'})).toBe('classic-gold');
    expect(resolveCanvasPreset({background:'#2D2211',textColor:'#D1CDC7'})).toBe('warm-dark');
    expect(resolveCanvasPreset({background:'#d5e8d4',textColor:'#1f3326'})).toBe('sage');
    expect(resolveCanvasPreset({background:'#000000',textColor:'#b8bdb8'})).toBe('oled');
    // Partial match must NOT falsely activate any preset
    expect(resolveCanvasPreset({background:'#faf7f2',textColor:'#111111'})).toBeUndefined();
    expect(resolveCanvasPreset({background:'#f4ecd8',textColor:''})).toBeUndefined();
    expect(resolveCanvasPreset({background:'#2d2211',textColor:'#ffffff'})).toBeUndefined();
    expect(resolveCanvasPreset({background:'#000000',textColor:'#ffffff'})).toBeUndefined();
    expect(resolveCanvasPreset({background:'#d5e8d4',textColor:'#000000'})).toBeUndefined();
  });

  it('matches active state accurately and never turns on paper grain for new paper presets',()=>{
    const simple=CANVAS_PRESETS.find(p=>p.id==='simple-paper')!;
    const gold=CANVAS_PRESETS.find(p=>p.id==='classic-gold')!;
    const warmDark=CANVAS_PRESETS.find(p=>p.id==='warm-dark')!;
    const sepia=CANVAS_PRESETS.find(p=>p.id==='sepia')!;
    const settings={theme:simple.theme,background:simple.background,textColor:simple.textColor};
    expect(isCanvasPresetActive(simple,settings)).toBe(true);
    expect(isCanvasPresetActive(gold,settings)).toBe(false);
    expect(isCanvasPresetActive(warmDark,settings)).toBe(false);
    expect(isCanvasPresetActive(sepia,settings)).toBe(false);
    // Partial override deactivates preset
    expect(isCanvasPresetActive(simple,{...settings,textColor:'#000000'})).toBe(false);
    // Speaking highlight matches preset
    expect(resolveSpeakingHighlightHex(simple.theme,simple.background,simple.textColor)).toBe('#d6b76a');
    expect(resolveSpeakingHighlightHex(gold.theme,gold.background,gold.textColor)).toBe('#c9a857');
    expect(resolveSpeakingHighlightHex(warmDark.theme,warmDark.background,warmDark.textColor)).toBe('#b4923a');
  });
});
