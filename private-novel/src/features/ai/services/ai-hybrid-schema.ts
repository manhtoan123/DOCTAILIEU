export const HYBRID_LITE_MODELS=[{id:'gemini-3.1-flash-lite',label:'Gemini 3.1 Flash-Lite'},{id:'gemini-3.5-flash-lite',label:'Gemini 3.5 Flash-Lite'}] as const;
export type HybridLiteModel=typeof HYBRID_LITE_MODELS[number]['id'];
export interface AiHybridSettings {version:1;liteModel:HybridLiteModel;rules:string;secondHalfPrompt?:string}
export const AI_HYBRID_SAMPLE_CHARS=96000,AI_HYBRID_SOURCE_CHARS=96000,AI_HYBRID_RULE_CHARS=2000;
export const isHybridLiteModel=(value:unknown):value is HybridLiteModel=>HYBRID_LITE_MODELS.some(m=>m.id===value);
export function readAiHybrid(value:unknown):AiHybridSettings|undefined{
 if(!value||typeof value!=='object')return;const row=value as Partial<AiHybridSettings>;
 if(row.version!==1||!isHybridLiteModel(row.liteModel)||typeof row.rules!=='string'||row.rules.length>AI_HYBRID_RULE_CHARS)return;
 if(row.secondHalfPrompt!==undefined&&(typeof row.secondHalfPrompt!=='string'||row.secondHalfPrompt.length>8000))return;
 return {version:1,liteModel:row.liteModel,rules:row.rules,...(row.secondHalfPrompt!==undefined?{secondHalfPrompt:row.secondHalfPrompt}:{})};
}
