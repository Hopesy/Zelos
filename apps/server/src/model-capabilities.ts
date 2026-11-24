import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { defaultContextWindow, resolveModelOptions, thinkingLevelSchema } from './agent-policy.js';
import { getSupportedThinkingLevels, type Model } from '@earendil-works/pi-ai';
import { BadRequestException } from '@nestjs/common';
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

/** Use the same native reasoning metadata for configuration and execution. */
export async function nativeReasoningMetadata(config: ModelConfig, native?:Model<any>) {
  native ||= await nativeModel(config);
  const deepseek=config.provider==='anthropic-messages'&&!config.accountProvider
    ? (await nativeModelCatalog()).getModel('deepseek',config.model) : undefined;
  const reasoningModel=deepseek||native;
  return {
    ...(reasoningModel?.thinkingLevelMap ? {thinkingLevelMap:reasoningModel.thinkingLevelMap}
      : !reasoningModel ? {thinkingLevelMap:{xhigh:'xhigh',max:'max'}} : {}),
    ...(deepseek?{compat:{forceAdaptiveThinking:true}}:native?.compat?{compat:native.compat}:{}),
  };
}
export function selectableThinkingLevels(model: Pick<Model<any>,'reasoning'|'thinkingLevelMap'>) {
  return getSupportedThinkingLevels(model as Model<any>).filter(level=>
    thinkingLevelSchema.options.some(value=>value===level)
    && (typeof model.thinkingLevelMap?.[level]!=='string'||model.thinkingLevelMap[level]===level));
}
function requireLevel(id:string,levels:string[],level:string){
  if(levels.length&&!levels.includes(level as any))
    throw new BadRequestException(`模型 ${id} 的思考强度支持 ${levels.join('、')}；请明确选择其中一档，当前值为 ${level}`);
}
export function requireThinkingLevel(model: Pick<Model<any>,'id'|'reasoning'|'thinkingLevelMap'>, level:string) {
  requireLevel(model.id,selectableThinkingLevels(model),level);
}
export async function configuredThinkingLevels(config:ModelConfig,accountModel?:Model<any>) {
  const model=accountModel||{reasoning:resolveModelOptions(config.options).reasoning,...await nativeReasoningMetadata(config)};
  return selectableThinkingLevels(model);
}
export async function requireConfiguredThinking(config:ModelConfig,accountModel?:Model<any>) {
  const levels=await configuredThinkingLevels(config,accountModel),level=resolveModelOptions(config.options).thinkingLevel;
  requireLevel(config.model,levels,level);
  return config;
}

export async function resolveModelCapabilities(config: ModelConfig, accountModel?:ReturnType<ModelRuntime['getModel']>): Promise<ModelConfig> {
  const options = resolveModelOptions(config.options);
  const native = accountModel || await nativeModel(config);
  const discovered = config.accountProvider ? undefined : config.modelSpecifications?.[config.model];
  // Literal model capacity can be shared across gateway wire protocols.
  // Protocol headers, thinking mappings and authentication remain local.
  const matches = !native && !config.accountProvider
    ? (await nativeModelCatalog()).getModels().filter(model=>model.id===config.model) : [];
  const capacity = native || (matches.length && matches.every(model=>model.contextWindow===matches[0]!.contextWindow&&model.maxTokens===matches[0]!.maxTokens)
    ? matches[0] : undefined);
  const specs = {...(capacity?{contextWindow:capacity.contextWindow,maxTokens:capacity.maxTokens}:{}),...discovered};
  return { ...config, ...(!config.accountProvider&&Object.keys(specs).length?{modelSpecifications:{...config.modelSpecifications,[config.model]:specs}}:{}),
    ...(config.accountProvider && native ? { provider: native.api as ModelConfig['provider'], baseUrl:native.baseUrl } : {}), pricing: resolveModelPricing({ ...config, options }, native), options: { ...options,
    contextWindow: options.contextWindowMode === 'custom' ? options.contextWindow : specs.contextWindow || defaultContextWindow,
  } };
}
