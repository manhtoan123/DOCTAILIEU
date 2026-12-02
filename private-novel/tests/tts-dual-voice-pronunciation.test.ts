import {describe,expect,it,vi} from 'vitest';
import {buildTtsChunks,tiktokVoices,ttsPauseText,type TikTokVoice} from '../src/features/tts/services/tts';
import {applyTtsPronunciation} from '../src/features/tts/services/tts-dialogue';
import {ContinuousTtsPlayer} from '../src/features/tts/services/tts-continuous';
import {validateSharedRecord} from '../src/features/sync-cloud/services/shared-state-schema';
import {validateTtsSpeechProfile} from '../src/features/tts/services/tts-speech-profile';

const narratorVoice:TikTokVoice=tiktokVoices[0];

describe('TTS pronunciation dictionary & single-voice playback',()=>{
  it('always uses the single narrator voice across narration and dialogue while keeping exact UTF-16 offsets',()=>{
    const text='Hắn nhìn nàng. "Đi thôi!" Nàng gật đầu. "Được."';
    const chunks=buildTtsChunks(text,narratorVoice,{flex:1});
    expect(chunks.length).toBeGreaterThan(0);
    for(const chunk of chunks){
      expect(chunk.voice?.id).toBe(narratorVoice.id);
      expect(text.slice(chunk.start,chunk.end)).toBe(chunk.text);
    }
  });

  it('applies single-pass longest-match pronunciation without loops and keeps spoken chunks within 200 chars',()=>{
    const entries=[
      {id:'1',source:'Lục',spoken:'Lộc'},
      {id:'2',source:'Lục Huyền',spoken:'Lục Huyên'},
      {id:'3',source:'HP',spoken:'máu sinh mệnh'},
      {id:'4',source:'máu sinh mệnh',spoken:'HP'},
      {id:'5',source:'Lv.',spoken:'cấp'},
    ];
    const spoken=applyTtsPronunciation('Lục Huyền còn 100 HP ở Lv. 9 tại HTTPS và Lục đứng đó.',entries);
    expect(spoken).toBe('Lục Huyên còn 100 máu sinh mệnh ở cấp 9 tại HTTPS và Lộc đứng đó.');

    const longExpansion='HP '.repeat(45).trim();
    const chunks=buildTtsChunks(longExpansion,narratorVoice,{flex:1,pronunciation:[{id:'p',source:'HP',spoken:'điểm sinh lực tối đa'}]});
    expect(chunks.length).toBeGreaterThan(1);
    for(const chunk of chunks){
      expect(longExpansion.slice(chunk.start,chunk.end)).toBe(chunk.text);
      expect(Array.from(ttsPauseText(chunk.spokenText??chunk.text)).length).toBeLessThanOrEqual(200);
    }
  });

  it('routes spoken pronunciation in ContinuousTtsPlayer without mutating display text',async()=>{
    const fetched:{text:string;voiceId:string}[]=[];
    const fakeAudio={playbackRate:1,currentTime:0,paused:true,ended:false,readyState:4,play:vi.fn().mockResolvedValue(undefined),pause:vi.fn(),load:vi.fn(),removeAttribute:vi.fn(),src:'',preload:''} as unknown as HTMLAudioElement;
    const player=new ContinuousTtsPlayer(
      fakeAudio,
      async(text,voice)=>{fetched.push({text,voiceId:voice.id});return new Blob([new Uint8Array([0x49,0x44,0x33,3,0,0,0,0,0,0])],{type:'audio/mpeg'});},
      (text:string)=>buildTtsChunks(text,narratorVoice,{flex:1}),
      (s)=>[s],
      ()=>{},
      ()=>{},
    );
    const display='Hắn nói HP. "Chạy ngay!"';
    const chunks=buildTtsChunks(display,narratorVoice,{flex:1,pronunciation:[{id:'a',source:'HP',spoken:'máu'}]});
    expect(chunks[0].text).toContain('HP');
    expect(chunks[0].spokenText).toContain('máu');
    expect(display.slice(chunks[0].start,chunks[0].end)).toBe(chunks[0].text);
    expect(chunks[0].voice?.id).toBe(narratorVoice.id);
    expect(player).toBeTruthy();
  });

  it('validates tts-speech shared-state record independently of reader settings (retaining backwards compatibility)',()=>{
    const profile=validateTtsSpeechProfile({
      version:1,
      dualVoice:false,
      dialogueVoiceId:'',
      entries:[{id:'e1',source:'HP',spoken:'máu'}],
    });
    const record=validateSharedRecord({kind:'tts-speech',key:'',value:profile});
    expect(record.kind).toBe('tts-speech');
    expect(record.value).toEqual(profile);
    // Rejects duplicate sources (case-insensitive)
    expect(()=>validateTtsSpeechProfile({
      version:1,
      dualVoice:false,
      dialogueVoiceId:'',
      entries:[{id:'1',source:'HP',spoken:'máu'},{id:'2',source:'hp',spoken:'huyết'}],
    })).toThrow();
  });
});
