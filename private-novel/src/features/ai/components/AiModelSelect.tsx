import type {ComponentPropsWithoutRef} from 'react';
import {AI_MODELS} from '../types/ai-models';

export function AiModelSelect(props: Omit<ComponentPropsWithoutRef<'select'>, 'children'>) {
  return <select {...props}>
    {AI_MODELS.map(model => <option key={model.id} value={model.id}>{model.label}</option>)}
  </select>;
}
