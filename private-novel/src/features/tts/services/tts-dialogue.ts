import type {TtsPronunciationEntry} from './tts-speech-profile';
import {normalizePronunciationSource} from './tts-speech-profile';

function escapeRegExp(value:string):string{
  return value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
}

const WORD_CHAR=/[\p{L}\p{N}]/u;
const HAN_CHAR=/\p{Script=Han}/u;

/** Single-pass, longest-match pronunciation replacement. Never mutates display text. */
export function applyTtsPronunciation(text:string,entries?:readonly TtsPronunciationEntry[]):string{
  if(!text||!entries?.length)return text;
  const usable=entries.filter(entry=>entry.source.trim()&&entry.spoken.trim());
  if(!usable.length)return text;
  const sorted=[...usable].sort((a,b)=>b.source.length-a.source.length);
  const map=new Map<string,string>();
  const parts:string[]=[];
  for(const entry of sorted){
    const src=entry.source.trim();
    const norm=normalizePronunciationSource(src);
    if(map.has(norm))continue;
    map.set(norm,entry.spoken.trim());
    const chars=Array.from(src);
    const first=chars[0]??'',last=chars[chars.length-1]??'';
    const hasHan=HAN_CHAR.test(src);
    const prefix=!hasHan&&WORD_CHAR.test(first)?'(?<![\\p{L}\\p{N}])':'';
    const suffix=!hasHan&&WORD_CHAR.test(last)?'(?![\\p{L}\\p{N}])':'';
    parts.push(`${prefix}${escapeRegExp(src)}${suffix}`);
  }
  if(!parts.length)return text;
  const regex=new RegExp(parts.join('|'),'giu');
  return text.replace(regex,match=>map.get(normalizePronunciationSource(match))??match);
}
