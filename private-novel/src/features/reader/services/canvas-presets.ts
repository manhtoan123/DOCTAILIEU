import type {ReaderSettings} from '../../../core/domain';

export type CanvasPresetId='light'|'sepia'|'simple-paper'|'classic-gold'|'sage'|'dark'|'warm-dark'|'oled';
export type CustomCanvasPresetId='simple-paper'|'classic-gold'|'sage'|'warm-dark'|'oled';

export interface CanvasPreset {
  id:CanvasPresetId;
  label:string;
  theme:ReaderSettings['theme'];
  background:string;
  textColor:string;
  swatchBg:string;
  swatchInk:string;
  swatchBorder?:string;
  speakingBg:string;
}

export const CANVAS_PRESETS:readonly CanvasPreset[]=[
  {id:'light',label:'Trắng',theme:'light',background:'',textColor:'',swatchBg:'#ffffff',swatchInk:'#222222',speakingBg:'#cfb258'},
  {id:'sepia',label:'Giấy',theme:'sepia',background:'',textColor:'',swatchBg:'#f3e9d6',swatchInk:'#3b3226',speakingBg:'#c6a452'},
  {id:'simple-paper',label:'Giấy giản dị',theme:'light',background:'#faf7f2',textColor:'#2a241e',swatchBg:'#faf7f2',swatchInk:'#2a241e',swatchBorder:'#d8ccb8',speakingBg:'#d6b76a'},
  {id:'classic-gold',label:'Vàng cổ điển',theme:'light',background:'#f4ecd8',textColor:'#3e3427',swatchBg:'#f4ecd8',swatchInk:'#3e3427',swatchBorder:'#cbb592',speakingBg:'#c9a857'},
  {id:'sage',label:'Xanh dịu',theme:'light',background:'#d5e8d4',textColor:'#1f3326',swatchBg:'#d5e8d4',swatchInk:'#1f3326',speakingBg:'#a9b858'},
  {id:'dark',label:'Tối dịu',theme:'dark',background:'',textColor:'',swatchBg:'#161b19',swatchInk:'#cbd1c8',speakingBg:'#b49d56'},
  {id:'warm-dark',label:'Nâu tối',theme:'dark',background:'#2d2211',textColor:'#d1cdc7',swatchBg:'#2d2211',swatchInk:'#d1cdc7',swatchBorder:'#9f6931',speakingBg:'#b4923a'},
  {id:'oled',label:'OLED',theme:'dark',background:'#000000',textColor:'#b8bdb8',swatchBg:'#000000',swatchInk:'#b8bdb8',speakingBg:'#9c8848'},
];

const CUSTOM_PRESETS=CANVAS_PRESETS.filter((preset):preset is CanvasPreset&{id:CustomCanvasPresetId}=>Boolean(preset.background));

const normalizeHex=(value?:string)=>(value??'').trim().toLowerCase();

export function resolveCanvasPreset(settings:Pick<ReaderSettings,'background'|'textColor'>):CustomCanvasPresetId|undefined{
  const bg=normalizeHex(settings.background);
  const ink=normalizeHex(settings.textColor);
  if(!bg||!ink)return undefined;
  return CUSTOM_PRESETS.find(preset=>preset.background===bg&&preset.textColor===ink)?.id;
}

export function isCanvasPresetActive(preset:CanvasPreset,settings:Pick<ReaderSettings,'theme'|'background'|'textColor'>):boolean{
  const bg=normalizeHex(settings.background);
  const ink=normalizeHex(settings.textColor);
  if(preset.background)return bg===preset.background&&ink===preset.textColor;
  if(bg||ink)return false;
  if(preset.theme==='dark')return settings.theme==='dark'||settings.theme==='gray';
  return settings.theme===preset.theme;
}

export function resolveSpeakingHighlightHex(theme:ReaderSettings['theme'],background?:string,textColor?:string):string{
  const presetId=resolveCanvasPreset({background,textColor});
  if(presetId){
    const matched=CUSTOM_PRESETS.find(preset=>preset.id===presetId);
    if(matched)return matched.speakingBg;
  }
  const bg=normalizeHex(background);
  if(bg==='#d5e8d4')return '#a9b858';
  if(bg==='#000000')return '#9c8848';
  if(bg==='#faf7f2')return '#d6b76a';
  if(bg==='#f4ecd8')return '#c9a857';
  if(bg==='#2d2211')return '#b4923a';
  if(theme==='light')return '#cfb258';
  if(theme==='dark'||theme==='gray')return '#b49d56';
  return '#c6a452';
}
