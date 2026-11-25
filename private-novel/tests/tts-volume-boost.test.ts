import {afterEach,expect,it,vi} from 'vitest';
import {TtsVolumeBooster,TTS_VOLUME_BOOST_LEVEL,clampTtsVolumeBoost} from '../src/features/tts/services/tts-volume-boost';

afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});

function mockAudioContext(){
  const connections:[string,string][]=[];
  const gainParam={value:1,setTargetAtTime:vi.fn((v:number)=>{gainParam.value=v;})};
  const makeParam=(initial=0)=>({value:initial,setValueAtTime:vi.fn(function(this:{value:number},v:number){this.value=v;})});
  const compressor={
    id:'compressor',
    threshold:makeParam(),
    knee:makeParam(),
    ratio:makeParam(),
    attack:makeParam(),
    release:makeParam(),
    connect:vi.fn((dest:{id?:string})=>connections.push(['compressor',dest?.id??'destination']))
  };
  const gain={
    id:'gain',
    gain:gainParam,
    connect:vi.fn((dest:{id?:string})=>connections.push(['gain',dest?.id??'destination']))
  };
  const source={
    id:'source',
    connect:vi.fn((dest:{id?:string})=>connections.push(['source',dest?.id??'destination']))
  };
  let state:'suspended'|'running'='suspended';
  const ctx={
    get state(){return state;},
    currentTime:0.5,
    destination:{id:'destination'},
    createMediaElementSource:vi.fn(()=>source),
    createGain:vi.fn(()=>gain),
    createDynamicsCompressor:vi.fn(()=>compressor),
    resume:vi.fn(async()=>{state='running';}),
    suspend:vi.fn(async()=>{state='suspended';})
  };
  const AudioContextCtor=vi.fn(()=>ctx);
  vi.stubGlobal('window',{AudioContext:AudioContextCtor});
  return {AudioContextCtor,ctx,source,gain,gainParam,compressor,connections};
}

it('clamps volume boost to the safe 1.0..3.0 range',()=>{
  expect(clampTtsVolumeBoost(undefined)).toBe(1);
  expect(clampTtsVolumeBoost(0.2)).toBe(1);
  expect(clampTtsVolumeBoost(1.75)).toBe(1.75);
  expect(clampTtsVolumeBoost(5)).toBe(3);
  expect(clampTtsVolumeBoost(Number.NaN)).toBe(1);
});

it('stays lazy at 100% and connects GainNode + DynamicsCompressorNode once boost exceeds 100%',()=>{
  const mock=mockAudioContext();
  const booster=new TtsVolumeBooster();
  const audio={} as HTMLAudioElement;

  booster.attach(audio);
  expect(mock.AudioContextCtor).not.toHaveBeenCalled();

  booster.setBoost(TTS_VOLUME_BOOST_LEVEL,true);
  expect(mock.AudioContextCtor).toHaveBeenCalledTimes(1);
  expect(mock.ctx.createMediaElementSource).toHaveBeenCalledTimes(1);
  expect(mock.connections).toEqual([
    ['gain','compressor'],
    ['source','gain'],
    ['compressor','destination']
  ]);
  expect(booster.hasCompressor()).toBe(true);
  expect(mock.gainParam.value).toBe(2);
  expect(mock.ctx.resume).toHaveBeenCalled();

  booster.setBoost(1,true);
  expect(mock.gainParam.value).toBe(1);

  // Re-attaching the same reused HTMLAudioElement never creates a duplicate MediaElementSource.
  booster.attach(audio);
  expect(mock.ctx.createMediaElementSource).toHaveBeenCalledTimes(1);

  booster.suspend();
  expect(mock.ctx.suspend).toHaveBeenCalledTimes(1);
});
