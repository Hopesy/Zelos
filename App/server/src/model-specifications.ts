import { createHash } from 'node:crypto';

export type ModelSpecifications = Record<string, { contextWindow?: number; maxTokens?: number }>;

/** A gateway's exact model ID and declared capacities take precedence over the
 * bundled catalog. Missing metadata is not guessed from alias names. */
export function modelSpecifications(items: unknown[], google = false): ModelSpecifications {
  const result: ModelSpecifications = {};
  const capacity = (...values: unknown[]) => values.find(value => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 100_000_000) as number | undefined;
  for (const item of items.slice(0, 10000)) {
    if (!item || typeof item !== 'object') continue;
    const value = item as Record<string, any>;
    const rawId = google ? value.name : value.id;
    const id = typeof rawId === 'string' ? (google ? rawId.replace(/^models\//, '') : rawId).trim() : '';
    if (typeof id !== 'string' || !id || id.length > 200 || /[\r\n]/.test(id) || ['__proto__','constructor','prototype'].includes(id)) continue;
    const contextWindow = capacity(value.context_window, value.context_length, value.inputTokenLimit, value.top_provider?.context_length);
    const maxTokens = capacity(value.max_output_tokens, value.max_completion_tokens, value.outputTokenLimit, value.top_provider?.max_completion_tokens);
    if (contextWindow || maxTokens) result[id] = { ...(contextWindow ? { contextWindow } : {}), ...(maxTokens ? { maxTokens } : {}) };
  }
  return result;
}

/** Keep discovered specs scoped to the endpoint and credential, including when
 * a user previews another connection before saving it. Never expose this hash. */
export function modelConnectionKey(value: { provider: string; baseUrl: string; apiKey: string; headers?: Record<string,string> }) {
  return createHash('sha256').update(JSON.stringify([value.provider,value.baseUrl.replace(/\/+$/, ''),value.apiKey,Object.entries(value.headers || {}).sort(([a],[b])=>a.localeCompare(b))])).digest('hex');
}
