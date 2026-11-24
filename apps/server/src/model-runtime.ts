import { defaultContextWindow } from "./agent-policy.js";
import { ModelRuntime, type AgentSession, type SessionManager } from "@earendil-works/pi-coding-agent";
import { mkdir } from "./guarded-fs.mjs";
import { resolve } from "node:path";
import type { ModelConfig } from "./models.js";
import { literalModelHeaders } from "./model-headers.js";
import { nativeModel, nativeReasoningMetadata, resolveModelCapabilities } from './model-capabilities.js';
import { isolateModelAuth } from './model-accounts.js';
import { accountProviderBoundary } from './model-provider-boundary.js';
import { modelCatalogStore, memoryModelCatalogStore } from './model-catalog-store.js';
import {registerLlamaProvider} from './llama-native.js';

/** Explicit SDK constructor options affect restored runtimes without appending
 * selection entries. Keep the native branch consistent with the effective,
 * capability-clamped model settings used by the host. */
export function recordSessionModelSelection(session: AgentSession, manager: SessionManager) {
  const previous = manager.buildSessionContext(), model = session.model;
  if (model && (previous.model?.provider !== model.provider || previous.model?.modelId !== model.id))
    manager.appendModelChange(model.provider, model.id);
  if (previous.thinkingLevel !== session.thinkingLevel) manager.appendThinkingLevelChange(session.thinkingLevel);
}

export async function createModelRuntime(
  config: ModelConfig,
  directory: string,
  maxTokens: number,
  signal?: AbortSignal,
  restoreCatalog = true,
  allowMissingModel = false,
  storage?:any,
) {
  if(config.runtimeBase){const base=config.runtimeBase;config={...base,options:base.options?{...base.options,harness:config.options?.harness||base.options.harness}:config.options};}
  if(!config.accountProvider)config = await resolveModelCapabilities(config);
  await mkdir(directory, { recursive: true });
  const runtime = await ModelRuntime.create({
    ...(config.credentials ? { credentials: config.credentials } : {}),
    authPath: resolve(directory, "auth.json"),
    modelsPath: null,
    modelsStorePath: resolve(directory, "models-cache.json"),
    modelsStore:restoreCatalog?modelCatalogStore(config.modelCatalogPath||resolve(directory,'models-cache.json')):memoryModelCatalogStore(),
    allowModelNetwork: false,
    refreshOnCreate: false,
    signal,
  });
  registerLlamaProvider(runtime);isolateModelAuth(runtime,storage);
  if(config.options?.harness&&(config.options.harness.httpProxy||config.options.harness.httpIdleTimeoutMs!==undefined))for(const provider of runtime.getProviders())runtime.registerNativeProvider(accountProviderBoundary(provider,config.options.harness));
  if(restoreCatalog)await runtime.refresh({allowNetwork:false,signal});
  // Known models retain Pi's supported reasoning levels and protocol mappings.
  // Unknown proxy models may explicitly support the extended levels themselves.
  const native = await nativeModel(config);
  if (config.accountProvider) {
    const selected = runtime.getModel(config.accountProvider, config.model);
    if (!selected) {if(allowMissingModel)return runtime;throw Error('供应商模型已经不可用，请重新选择');}
    config=await resolveModelCapabilities(config,selected);
    const provider = runtime.getProvider(selected.provider)!;
    const configured: typeof selected = { ...selected,
      input: config.options?.vision !== false ? selected.input : ['text'],
      contextWindow: config.options?.contextWindow || selected.contextWindow,
      maxTokens: config.options?.outputLimit === 'custom' ? maxTokens : selected.maxTokens,
      cost: config.pricing?.rates || { input:0,output:0,cacheRead:0,cacheWrite:0 },
      promptCache: config.pricing ? selected.promptCache : undefined,
      samplingParams: { ...selected.samplingParams, ...config.options?.samplingParams },
      samplingParamsByThinkingLevel: mergeSamplingLevels(selected.samplingParamsByThinkingLevel, config.options?.samplingParamsByThinkingLevel),
    };
    // registerProvider replaces native provider auth with the built-in defaults.
    // Preserve the account-only resolver when applying per-model preferences.
    runtime.registerNativeProvider({ ...provider,
      getModels: () => provider.getModels().map(model => model.id === selected.id ? configured : model),
      getAllModels: () => (provider.getAllModels?.() || provider.getModels()).map(model => model.id === selected.id && (!model.type || model.type === 'chat') ? configured : model),
    });
    return runtime;
  }
  runtime.registerProvider("zelos", {
    api: config.provider,
    baseUrl: config.baseUrl,
    authHeader: !Object.hasOwn(config.headers || {}, "authorization"),
    headers: literalModelHeaders(config.headers),
    models: await Promise.all([...new Set([config.model,...(config.modelIds||[])])].map(async id=>{
      const selected=await resolveModelCapabilities({...config,model:id}),native=await nativeModel(selected);
      // DeepSeek's Anthropic endpoint ignores budget_tokens and reads effort
      // from output_config. Pi exposes this through its adaptive compatibility
      // option; keep request construction inside the SDK.
      return {
        id,
        name: id,
        reasoning: selected.options?.reasoning || false,
        ...await nativeReasoningMetadata(selected,native),
        ...(native?.inputLimits ? {inputLimits:native.inputLimits} : {}),
        samplingParams: { ...native?.samplingParams, ...config.options?.samplingParams },
        samplingParamsByThinkingLevel: mergeSamplingLevels(native?.samplingParamsByThinkingLevel, config.options?.samplingParamsByThinkingLevel),
        input: config.options?.vision !== false ? ["text", "image"] : ["text"],
        cost: selected.pricing?.rates || { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        ...(native?.promptCache && selected.pricing ? { promptCache: native.promptCache } : {}),
        contextWindow: selected.options?.contextWindow || defaultContextWindow,
        // Automatic mode uses the catalog, or Pi's own provider default for
        // unknown IDs. A stale custom input (previously 4096) is not capacity.
        maxTokens: config.options?.outputLimit === 'custom' ? maxTokens : selected.modelSpecifications?.[id]?.maxTokens ?? native?.maxTokens ?? 16384,
      };
    })),
  });
  await runtime.setRuntimeApiKey("zelos", config.apiKey);
  runtime.registerNativeProvider(accountProviderBoundary(runtime.getProvider('zelos')!,config.options?.harness,storage));
  return runtime;
}

function mergeSamplingLevels(native: Record<string, Record<string, unknown>> = {}, custom: Record<string, Record<string, unknown>> = {}) {
  return Object.fromEntries([...new Set([...Object.keys(native), ...Object.keys(custom)])].map(level => [level, { ...native[level], ...custom[level] }]));
}
