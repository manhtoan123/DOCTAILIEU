import {db} from '../../../core/db';
import {queueAiSettings} from '../../ai/services/ai-settings';
import {
  TTS_SPEECH_PROFILE_KEY,
  readTtsSpeechProfileValue,
  validateTtsSpeechProfile,
  type TtsSpeechProfile,
} from './tts-speech-profile-schema';

export * from './tts-speech-profile-schema';

export async function readTtsSpeechProfile():Promise<TtsSpeechProfile>{
  const row=await queueAiSettings(TTS_SPEECH_PROFILE_KEY,()=>db.settings.get(TTS_SPEECH_PROFILE_KEY));
  return readTtsSpeechProfileValue(row?.value);
}

export async function saveTtsSpeechProfile(profile:TtsSpeechProfile):Promise<TtsSpeechProfile>{
  const normalized=validateTtsSpeechProfile(profile);
  await queueAiSettings(TTS_SPEECH_PROFILE_KEY,async()=>{
    await db.settings.put({key:TTS_SPEECH_PROFILE_KEY,value:normalized});
  });
  if(typeof window!=='undefined')window.dispatchEvent(new Event('shared-state-changed'));
  return normalized;
}
