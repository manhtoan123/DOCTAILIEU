export const TTS_VOLUME_BOOST_MIN=1;
export const TTS_VOLUME_BOOST_MAX=3;
export const TTS_VOLUME_BOOST_LEVEL=2;
export const TTS_VOLUME_BOOST_STEP=0.1;

export function clampTtsVolumeBoost(value:unknown):number{
  const numeric=typeof value==='number'?value:Number(value);
  if(!Number.isFinite(numeric))return TTS_VOLUME_BOOST_MIN;
  const clamped=Math.min(TTS_VOLUME_BOOST_MAX,Math.max(TTS_VOLUME_BOOST_MIN,numeric));
  return Math.round(clamped*100)/100;
}

type AudioContextCtor=new ()=>AudioContext;

function getAudioContextCtor():AudioContextCtor|undefined{
  if(typeof window==='undefined')return undefined;
  const w=window as unknown as {AudioContext?:AudioContextCtor;webkitAudioContext?:AudioContextCtor};
  return w.AudioContext||w.webkitAudioContext;
}

/**
 * Web Audio volume booster for HTMLAudioElement:
 * MediaElementSource -> GainNode (1.0x..3.0x) -> DynamicsCompressorNode (soft limiter) -> destination.
 * Lazily initialized only when boost > 1 so default 100% playback stays on native <audio>.
 */
export class TtsVolumeBooster {
  private boost=TTS_VOLUME_BOOST_MIN;
  private ctx?:AudioContext;
  private gain?:GainNode;
  private compressor?:DynamicsCompressorNode;
  private source?:MediaElementAudioSourceNode;
  private attachedElement?:HTMLAudioElement;

  currentBoost(){return this.boost;}

  setBoost(value:number,active=false){
    this.boost=clampTtsVolumeBoost(value);
    if(this.boost>TTS_VOLUME_BOOST_MIN&&this.attachedElement&&!this.ctx){
      this.ensureGraph(this.attachedElement);
    }
    this.applyGain();
    if(active)this.resume();
  }

  attach(element:HTMLAudioElement){
    this.attachedElement=element;
    if(this.boost>TTS_VOLUME_BOOST_MIN){
      this.ensureGraph(element);
    }
    if(this.ctx){
      this.applyGain();
      this.resume();
    }
  }

  resume(){
    if(!this.ctx||this.ctx.state!=='suspended')return;
    try{void this.ctx.resume().catch(()=>{});}catch{/* Optional audio context resume. */}
  }

  suspend(){
    if(!this.ctx||this.ctx.state!=='running')return;
    try{void this.ctx.suspend().catch(()=>{});}catch{/* Optional audio context suspend. */}
  }

  private ensureGraph(element:HTMLAudioElement){
    if(this.ctx&&this.source&&this.attachedElement===element)return;
    const Ctor=getAudioContextCtor();
    if(!Ctor)return;
    try{
      const ctx=this.ctx??new Ctor();
      if(typeof ctx.createMediaElementSource!=='function'||typeof ctx.createGain!=='function')return;
      const source=ctx.createMediaElementSource(element);
      const gain=ctx.createGain();
      // Soft-knee limiter prevents digital clipping / distortion when gain > 1.0 on mobile speakers.
      let output:AudioNode=gain;
      if(typeof ctx.createDynamicsCompressor==='function'){
        const compressor=ctx.createDynamicsCompressor();
        this.setParam(compressor.threshold,-12,ctx.currentTime);
        this.setParam(compressor.knee,18,ctx.currentTime);
        this.setParam(compressor.ratio,12,ctx.currentTime);
        this.setParam(compressor.attack,0.003,ctx.currentTime);
        this.setParam(compressor.release,0.15,ctx.currentTime);
        gain.connect(compressor);
        output=compressor;
        this.compressor=compressor;
      }
      source.connect(gain);
      output.connect(ctx.destination);
      this.ctx=ctx;
      this.source=source;
      this.gain=gain;
      this.attachedElement=element;
      this.applyGain();
    }catch{
      // Fall back to native HTMLAudioElement playback if Web Audio cannot attach.
    }
  }

  private setParam(param:AudioParam|undefined,value:number,now:number){
    if(!param)return;
    if(typeof param.setValueAtTime==='function')param.setValueAtTime(value,now);
    else param.value=value;
  }

  private applyGain(){
    if(!this.gain||!this.ctx)return;
    try{
      if(typeof this.gain.gain.setTargetAtTime==='function'){
        this.gain.gain.setTargetAtTime(this.boost,this.ctx.currentTime,0.015);
      }else{
        this.gain.gain.value=this.boost;
      }
    }catch{/* Ignore audio parameter errors. */}
  }

  hasCompressor(){return !!this.compressor;}
}
