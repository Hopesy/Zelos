import { defaultContextWindow } from "./agent-policy.js";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import type { ModelConfig } from "./models.js";
import { literalModelHeaders } from "./model-headers.js";

export async function createModelRuntime(
  config: ModelConfig,
  directory: string,
  maxTokens: number,
  signal?: AbortSignal,
) {
  await mkdir(directory, { recursive: true });
  const runtime = await ModelRuntime.create({
    authPath: resolve(directory, "auth.json"),
    modelsPath: null,
    modelsStorePath: resolve(directory, "models-cache.json"),
    allowModelNetwork: false,
    refreshOnCreate: false,
    signal,
  });
  // Pi's extended levels are opt-in. Without these mappings Pi silently
  // clamps XHigh/Max to High before assembling the provider request.
  // Keep provider-specific mappings/compatibility from Pi's own catalog
  // for native Anthropic models (including adaptive versus budget thinking).
  const native = config.provider === 'anthropic-messages'
    ? runtime.getModel('anthropic', config.model)
    : undefined;
  runtime.registerProvider("zelos", {
    api: config.provider,
    baseUrl: config.baseUrl,
    authHeader: !Object.hasOwn(config.headers || {}, "authorization"),
    headers: literalModelHeaders(config.headers),
    models: [
      {
        id: config.model,
        name: config.model,
        reasoning: config.options?.reasoning || false,
        thinkingLevelMap: { xhigh: 'xhigh', max: 'max', ...native?.thinkingLevelMap },
        ...(native?.compat ? { compat: native.compat } : {}),
        input: config.options?.vision !== false ? ["text", "image"] : ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: config.options?.contextWindow || defaultContextWindow,
        maxTokens,
      },
    ],
  });
  await runtime.setRuntimeApiKey("zelos", config.apiKey);
  return runtime;
}
