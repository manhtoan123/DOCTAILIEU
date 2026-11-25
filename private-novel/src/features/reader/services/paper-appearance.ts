export const DEFAULT_PAPER_WARMTH=50;
export const DEFAULT_PAPER_GRAIN=34;

const storageKey='reader-paper-appearance';
export type PaperAppearance={warmth:number;grain:number};
export const defaultPaperAppearance={warmth:DEFAULT_PAPER_WARMTH,grain:DEFAULT_PAPER_GRAIN};

export function readPaperAppearance():PaperAppearance{
  try{
    const saved=JSON.parse(localStorage.getItem(storageKey)??'null');
    const percent=(value:unknown,fallback:number)=>typeof value==='number'&&Number.isFinite(value)?Math.min(100,Math.max(0,Math.round(value))):fallback;
    return {warmth:percent(saved?.warmth,DEFAULT_PAPER_WARMTH),grain:percent(saved?.grain,DEFAULT_PAPER_GRAIN)};
  }catch{return defaultPaperAppearance;}
}

export function savePaperAppearance(value:PaperAppearance){
  try{localStorage.setItem(storageKey,JSON.stringify(value));}catch{/* Keep the current preview available. */}
}

export function paperBackground(warmth:number){
  const cool=[244,234,216],warm=[214,186,142];
  return '#'+cool.map((channel,index)=>Math.round(channel+(warm[index]-channel)*warmth/100).toString(16).padStart(2,'0')).join('');
}
