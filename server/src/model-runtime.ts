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
        input: config.options?.vision ? ["text", "image"] : ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: config.options?.contextWindow || defaultContextWindow,
        maxTokens,
      },
    ],
  });
  await runtime.setRuntimeApiKey("zelos", config.apiKey);
  return runtime;
}
