import type {AiHybridSettings,AiContinuation} from '../services/ai-hybrid-prompt';
<<<<<<< HEAD
export interface ReadingAiSettings {systemPrompt:string;userPromptTemplate:string;model:string;modelMode?:'auto'|'fixed';temperature:number;splitParts?:boolean;fallbackModels?:string[];hybrid?:AiHybridSettings;/** Runtime only; never restored from saved settings. */continuation?:AiContinuation;addressingRules?:string}
=======
export interface ReadingAiSettings {systemPrompt:string;userPromptTemplate:string;model:string;modelMode?:'auto'|'fixed';temperature:number;splitParts?:boolean;fallbackModels?:string[];/** Device-wide order used by automatic model fallback. */fallbackOrder?:string[];hybrid?:AiHybridSettings;/** Runtime only; never restored from saved settings. */continuation?:AiContinuation;addressingRules?:string}
>>>>>>> 6edf930 (Update current Private Novel code and docs)
