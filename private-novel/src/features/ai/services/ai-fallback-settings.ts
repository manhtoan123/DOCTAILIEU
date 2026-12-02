import {AI_MODELS} from '../types/ai-models';

/** Quality order explicitly requested by the user; no provider change/fan-out. */
export const AI_QUALITY_ORDER=['gemini-3.8-flash','gemini-3.7-flash','gemini-3.5-flash','gemini-2.5-flash','qwen/qwen3.8-27b','gemini-3.5-flash-lite','gemma-4-26b-a4b-it','gemini-3-flash-preview'] as const;
export const DEFAULT_AI_FALLBACK_ORDER=[...AI_QUALITY_ORDER,...AI_MODELS.map(({id})=>id).filter(id=>!(AI_QUALITY_ORDER as readonly string[]).includes(id))];
export const REQUESTED_AI_MODELS=['gemini-4-hydrogen','gemini-3.8-flash','gemini-3.7-flash','gemini-3.5-flash','gemma-4-31b-it','gemma-4-26b-a4b-it','gemini-2.5-flash','qwen/qwen3.8-27b'] as const;
export const AI_FALLBACK_SETTINGS_KEY='ai-fallback-settings';
export interface AiFallbackSettings {order:string[];enabled:string[]}

export function readAiFallbackSettings(value:unknown):AiFallbackSettings|undefined{
 const row=value as Partial<AiFallbackSettings>|undefined;
 if(!row||!Array.isArray(row.enabled))return;
 const enabledIds=row.enabled;
 const order=normalizeAiFallbackOrder(row.order);
 const enabled=order.filter(id=>enabledIds.includes(id));
 if(enabled.length)return {order,enabled};
}
export function normalizeAiFallbackOrder(value:unknown):string[]{
 const allowed=new Set<string>(AI_MODELS.map(({id})=>id)),order=Array.isArray(value)?value.filter((id):id is string=>typeof id==='string'&&allowed.has(id)):[];
 return [...new Set([...order,...DEFAULT_AI_FALLBACK_ORDER])];
}
export function recommendedFallbackModels(model:string,order:readonly string[]=DEFAULT_AI_FALLBACK_ORDER):string[]{
 if(order!==DEFAULT_AI_FALLBACK_ORDER){
  const normalized=normalizeAiFallbackOrder(order).filter(id=>id!=='gemini-4-hydrogen'||id===model);
  const index=normalized.indexOf(model);
  return index<0?normalized:[...normalized.slice(index+1),...normalized.slice(0,index)];
 }
 const index=AI_QUALITY_ORDER.findIndex(candidate=>candidate===model);
 return index>=0?AI_QUALITY_ORDER.slice(index+1):['gemini-2.5-flash','qwen/qwen3.8-27b','gemini-3.5-flash-lite','gemini-3-flash-preview'];
}
