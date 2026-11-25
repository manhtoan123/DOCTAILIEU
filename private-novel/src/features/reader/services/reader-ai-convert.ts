import {applyAiHanRepair,planAiHanRepair} from '../../ai/services/ai-han-repair';

export async function convertRemainingHan(
  texts: readonly string[],
  names: readonly string[],
  convert: (text: string) => Promise<string>,
  signal: AbortSignal,
): Promise<string[]> {
  const plans=texts.map(text=>planAiHanRepair(text,names));
  const converted=new Map<string,string>();
  for(const plan of plans){
    for(const span of plan?.spans??[]){
      signal.throwIfAborted();
      if(!converted.has(span.text)&&converted.size<128)converted.set(span.text,await convert(span.text));
    }
  }
  signal.throwIfAborted();
  return texts.map((text,index)=>{
    const spans=plans[index]?.spans.filter(span=>{
      const value=converted.get(span.text);
      return value!==undefined&&applyAiHanRepair({original:text,spans:[span]},{[span.id]:value})!==undefined;
    });
    if(!spans?.length)return text;
    return applyAiHanRepair({original:text,spans},Object.fromEntries(spans.map(span=>[span.id,converted.get(span.text)])))??text;
  });
}
