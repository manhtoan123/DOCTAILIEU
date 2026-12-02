import {ttsVoiceIds} from '../../../shared/constants/capcut-voices';

export const TTS_SPEECH_PROFILE_KEY='tts-speech-profile:v1';
export const TTS_PRONUNCIATION_MAX_ENTRIES=512;
export const TTS_PRONUNCIATION_MAX_SOURCE=120;
export const TTS_PRONUNCIATION_MAX_SPOKEN=200;

export interface TtsPronunciationEntry {
  id:string;
  source:string;
  spoken:string;
}

export interface TtsSpeechProfile {
  version:1;
  dualVoice:boolean;
  dialogueVoiceId:string;
  entries:TtsPronunciationEntry[];
}

export const defaultTtsSpeechProfile=():TtsSpeechProfile=>({
  version:1,
  dualVoice:false,
  dialogueVoiceId:'',
  entries:[],
});

const CONTROL_CHARS=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\r\n]/;

function cleanField(value:unknown,max:number,label:string):string{
  if(typeof value!=='string')throw new Error(`${label} không hợp lệ.`);
  const trimmed=value.trim();
  if(!trimmed||trimmed.length>max||CONTROL_CHARS.test(trimmed))throw new Error(`${label} phải nằm trên một dòng và không quá ${max} ký tự.`);
  return trimmed;
}

export function normalizePronunciationSource(source:string):string{
  return source.trim().toLocaleLowerCase('vi');
}

export function validateTtsSpeechProfile(value:unknown):TtsSpeechProfile{
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Hồ sơ giọng đọc không hợp lệ.');
  const input=value as Record<string,unknown>;
  if(input.version!==1)throw new Error('Phiên bản hồ sơ giọng đọc không hợp lệ.');
  if(typeof input.dualVoice!=='boolean')throw new Error('Cấu hình giọng đôi không hợp lệ.');
  const rawDialogue=input.dialogueVoiceId===undefined?'':input.dialogueVoiceId;
  if(typeof rawDialogue!=='string'||(rawDialogue!==''&&!ttsVoiceIds.includes(rawDialogue)))throw new Error('Giọng thoại không hợp lệ.');
  if(!Array.isArray(input.entries)||input.entries.length>TTS_PRONUNCIATION_MAX_ENTRIES)throw new Error(`Từ điển phát âm tối đa ${TTS_PRONUNCIATION_MAX_ENTRIES} mục.`);
  const ids=new Set<string>();
  const sources=new Set<string>();
  const entries:TtsPronunciationEntry[]=[];
  for(const item of input.entries){
    if(!item||typeof item!=='object'||Array.isArray(item))throw new Error('Mục từ điển phát âm không hợp lệ.');
    const row=item as Record<string,unknown>;
    const id=cleanField(row.id,64,'Mã mục phát âm');
    const source=cleanField(row.source,TTS_PRONUNCIATION_MAX_SOURCE,'Từ gốc');
    const spoken=cleanField(row.spoken,TTS_PRONUNCIATION_MAX_SPOKEN,'Cách đọc');
    const norm=normalizePronunciationSource(source);
    if(ids.has(id)||sources.has(norm))throw new Error('Từ điển phát âm có mục trùng lặp.');
    ids.add(id);
    sources.add(norm);
    entries.push({id,source,spoken});
  }
  return {version:1,dualVoice:input.dualVoice,dialogueVoiceId:rawDialogue,entries};
}

export function readTtsSpeechProfileValue(value:unknown):TtsSpeechProfile{
  if(value===undefined||value===null)return defaultTtsSpeechProfile();
  try{return validateTtsSpeechProfile(value);}
  catch{return defaultTtsSpeechProfile();}
}

export function isDefaultTtsSpeechProfile(profile:TtsSpeechProfile):boolean{
  return !profile.dualVoice&&!profile.dialogueVoiceId&&profile.entries.length===0;
}

export function ttsSpeechProfileSignature(profile:Pick<TtsSpeechProfile,'dualVoice'|'dialogueVoiceId'|'entries'>):string{
  return JSON.stringify([profile.dualVoice,profile.dialogueVoiceId,profile.entries.map(e=>[e.source,e.spoken])]);
}
