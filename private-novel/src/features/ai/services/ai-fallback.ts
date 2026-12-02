import {normalizeAiModel} from '../types/ai-models';
import {AiTranslateClientError} from './ai-translate';
import {isTransientAiFailure} from './ai-recovery';
import type {ReadingAiSettings} from '../types/ai-settings-type';
import {isHybridLiteModel} from './ai-hybrid-schema';
import {AI_QUALITY_ORDER,DEFAULT_AI_FALLBACK_ORDER,REQUESTED_AI_MODELS,AI_FALLBACK_SETTINGS_KEY,readAiFallbackSettings,normalizeAiFallbackOrder,recommendedFallbackModels,type AiFallbackSettings} from './ai-fallback-settings';
export {AI_QUALITY_ORDER,DEFAULT_AI_FALLBACK_ORDER,REQUESTED_AI_MODELS,AI_FALLBACK_SETTINGS_KEY,readAiFallbackSettings,normalizeAiFallbackOrder,recommendedFallbackModels,type AiFallbackSettings};
export function readingAiModels(settings:Pick<ReadingAiSettings,'model'|'modelMode'|'fallbackModels'|'fallbackOrder'|'autoModels'|'continuation'|'hybrid'>):string[]{
 const {model,modelMode,autoModels,fallbackModels,fallbackOrder}=settings;
 const models=modelMode==='fixed'?[model]:modelMode==='auto'&&autoModels?autoModels:
  [model,...((modelMode==='auto'?undefined:fallbackModels)??recommendedFallbackModels(model,fallbackOrder))];
 return [...new Set(models.filter(id=>!settings.hybrid||!isHybridLiteModel(id)).map(id=>settings.continuation&&isHybridLiteModel(id)?id:normalizeAiModel(id)??id))];
}
export const hasHybridFirstModel=(settings:ReadingAiSettings)=>settings.modelMode==='auto'&&settings.autoModels?readingAiModels(settings).length>0:!isHybridLiteModel(settings.model);
export function validReadingResult(result:import('./ai-translate').AiTranslateClientResponse,settings:ReadingAiSettings):boolean{
 const models=readingAiModels(settings);
 if(result.model!=='hybrid')return !result.halves&&models.includes(result.model);
 const h=result.halves;return !!settings.hybrid&&h?.version===1&&Array.isArray(h.models)&&h.models.length===2&&models.includes(h.models[0])&&h.models[1]===settings.hybrid.liteModel&&typeof h.sampleHash==='string'&&/^[a-f0-9]{64}$/.test(h.sampleHash);
}
export const readingPartModels=(settings:ReadingAiSettings)=>[...readingAiModels(settings),...(settings.hybrid?[settings.hybrid.liteModel]:[])];
export function mayFallbackModel(error:unknown,immediate=false):error is AiTranslateClientError{return error instanceof AiTranslateClientError&&error.code==='ai_provider_unavailable'||isTransientAiFailure(error)||immediate&&error instanceof AiTranslateClientError&&(error.code==='ai_untranslated_result'||error.code==='ai_empty_result'||error.code==='ai_incomplete_result'&&error.reason==='output_limit')||error instanceof AiTranslateClientError&&['ai_upstream_error','ai_invalid_model'].includes(error.code)&&error.status===404;}
