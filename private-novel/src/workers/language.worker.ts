import {LanguageEngine} from '../features/names-convert/services/language';
import {loadLanguageEngine} from '../features/names-convert/services/load-language-engine';
import {normalizeKey} from '../features/names-convert/services/reference-convert';
let engine=new LanguageEngine();
let baseVietphrase=new Map<string,string[]>();
self.onmessage=async(e:MessageEvent)=>{
  const {id,type}=e.data;
  try {
    if(type==='load') {
      const next=await loadLanguageEngine(e.data.files,{packed:{enabled:true,normalizeKey},onProgress:(name,percent)=>self.postMessage({id,type:'progress',message:`Đang mở từ điển đã lưu: ${name}`,percent})});
      const base=new Map<string,string[]>();
      for(const {key,value} of e.data.overrides??[]){
        base.set(key,next.engine.lookup(key).meanings);
        next.engine.add('vp',`${key}=${value}`);
      }
      engine=next.engine;
      baseVietphrase=base;
      self.postMessage({id,type:'result',result:next.stats});
    }else if(type==='convert')self.postMessage({id,type:'result',result:engine.convert(e.data.text,e.data.names,e.data.options)});
    else if(type==='lookup'){
      const source=e.data.source,result=engine.lookup(source),baseMeanings=baseVietphrase.get(source);
      self.postMessage({id,type:'result',result:baseMeanings?{...result,baseMeanings}:result});
    }
  }catch(error){self.postMessage({id,type:'error',message:error instanceof Error?error.message:String(error)});}
};
