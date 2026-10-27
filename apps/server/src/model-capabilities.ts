import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { defaultContextWindow, resolveModelOptions } from './agent-policy.js';
import type { ModelConfig } from './models.js';
import { resolveModelPricing } from './model-pricing.js';
import {registerLlamaProvider} from './llama-native.js';

// Read the SDK's bundled catalog without loading any user's Pi credentials,
// local configuration, or remote model catalog.
let catalog: Promise<ModelRuntime> | undefined;
export async function nativeModelCatalog() {
  catalog ||= ModelRuntime.create({
    modelsPath: null, allowModelNetwork: false, refreshOnCreate: false,
    credentials: { read: async () => undefined, list: async () => [],
      modify: async () => { throw Error('模型规格目录不保存凭据'); }, delete: async () => {} },
  }).then(runtime=>{registerLlamaProvider(runtime);return runtime;}).catch(error => { catalog = undefined; throw error; });
  return catalog;
}
export async function nativeModel(config: Pick<ModelConfig, 'model' | 'provider' | 'accountProvider'>) {
  const runtime = await nativeModelCatalog();
  const provider = config.accountProvider || ({'anthropic-messages':'anthropic','google-generative-ai':'google','google-vertex':'google-vertex','mistral-conversations':'mistral','bedrock-converse-stream':'amazon-bedrock','azure-openai-responses':'azure-openai-responses','openai-codex-responses':'openai-codex','pi-messages':'radius'} as Record<string,string>)[config.provider] || 'openai';
  const preferred = runtime.getModel(provider, config.model);
  if (preferred) return preferred;
  const matches = runtime.getModels().filter(model => model.id === config.model && model.api === config.provider);
  // A gateway may expose a literal model ID from another provider. Only use
  // unambiguous specifications; never guess an alias from its display name.
  return matches.length && matches.every(model => model.contextWindow === matches[0]!.contextWindow && model.maxTokens === matches[0]!.maxTokens)
    ? matches[0] : undefined;
}

export async function resolveModelCapabilities(config: ModelConfig, accountModel?:ReturnType<ModelRuntime['getModel']>): Promise<ModelConfig> {
  const options = resolveModelOptions(config.options);
  const native = accountModel || await nativeModel(config);
  const discovered = config.accountProvider ? undefined : config.modelSpecifications?.[config.model];
  return { ...config, ...(config.accountProvider && native ? { provider: native.api as ModelConfig['provider'], baseUrl:native.baseUrl } : {}), pricing: resolveModelPricing({ ...config, options }, native), options: { ...options,
    contextWindow: options.contextWindowMode === 'custom' ? options.contextWindow : discovered?.contextWindow || native?.contextWindow || defaultContextWindow,
  } };
}
