import type { Delegation } from './agent-subtasks.js';
import { z } from 'zod';

export const subtaskModelSchema=z.object({provider:z.string().trim().min(1).max(200),model:z.string().trim().min(1).max(200)}).strict();
export type SubtaskModelDefault=z.infer<typeof subtaskModelSchema>;

/** Resolve the pair together; a model ID alone is ambiguous across providers. */
export function subtaskModel(parent: { model?: string | null; model_provider?: string | null }, spec: Delegation['tasks'][number], defaults?:SubtaskModelDefault|null) {
  const model = spec.model ?? spec.agentDefinition?.model ?? defaults?.model;
  const provider = spec.provider ?? spec.agentDefinition?.provider ?? defaults?.provider;
  return {
    model: model && model !== 'inherit' ? model : parent.model,
    provider: provider && provider !== 'inherit' ? provider : parent.model_provider,
  };
}
