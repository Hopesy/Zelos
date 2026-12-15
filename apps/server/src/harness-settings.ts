import { loadPiInternal } from './pi/compatibility.mjs';
import { z } from 'zod';
import type { SettingsManager } from '@earendil-works/pi-coding-agent';
type Settings=ReturnType<SettingsManager['getSettings']>;
const { resolveModelScopeFromModels } = await loadPiInternal('modelScope');
const integer=z.number().int().nonnegative().max(2147483647),strings=z.array(z.string().min(1).max(4096)).max(1024);
const thinking=z.enum(['low','medium','high','xhigh','max']);
const retention=z.object({reserveTokens:integer.optional(),keepRecentTokens:integer.optional()}).strict();
export const harnessSettingsSchema=z.object({
 transport:z.enum(['auto','sse','websocket','websocket-cached']).optional(),
 httpProxy:z.string().url().refine(value=>{const url=new URL(value);return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password;},'代理地址不能包含凭据').optional(),
 httpIdleTimeoutMs:integer.optional(),websocketConnectTimeoutMs:integer.optional(),
 compaction:retention.extend({enabled:z.boolean().optional(),modelOverrides:z.record(z.string(),retention).optional()}).optional(),
 branchSummary:z.object({reserveTokens:integer.optional(),skipPrompt:z.boolean().optional()}).strict().optional(),
 retry:z.object({enabled:z.boolean().optional(),maxRetries:integer.optional(),baseDelayMs:integer.optional(),maxAgentDelayMs:integer.optional(),
  provider:z.object({maxRetries:integer.optional(),timeoutMs:integer.optional(),maxRetryDelayMs:integer.optional()}).strict().optional()}).strict().optional(),
 thinkingBudgets:z.object({low:integer.optional(),medium:integer.optional(),high:integer.optional()}).strict().optional(),
 codemode:z.object({mode:z.enum(['on','only']).optional(),inlineBudget:integer.optional()}).strict().optional(),
 modelThinkingLevels:z.record(z.string().min(1).max(300),thinking).optional(),enabledModels:strings.optional(),defaultTools:strings.optional(),
 images:z.object({autoResize:z.boolean().optional(),blockImages:z.boolean().optional()}).strict().optional(),
 shellPath:z.string().min(1).max(4096).optional(),shellCommandPrefix:z.string().max(4096).optional(),npmCommand:strings.optional(),
 enableSkillCommands:z.boolean().optional(),showCacheMissNotices:z.boolean().optional(),
 notices:z.object({cacheMisses:z.boolean().optional(),cacheWarming:z.boolean().optional(),compactionCosts:z.boolean().optional(),reasoningDrops:z.boolean().optional()}).strict().optional(),
 flags:z.record(z.string().min(1).max(200),z.union([z.boolean(),z.string().max(16000)])).optional(),
}).strict();
export type HarnessSettings=z.infer<typeof harnessSettingsSchema>;
/** Scalar/array replacement, recursive object merge, matching Pi settings. */
export function mergeHarnessSettings(...layers:(HarnessSettings|undefined)[]):HarnessSettings {
 const merge=(left:any,right:any):any=>{const next={...left};for(const [key,value]of Object.entries(right||{}))next[key]=key==='defaultTools'&&Array.isArray(value)&&Array.isArray(next[key])&&value.every(item=>typeof item==='string'&&/^[+-]/.test(item))?[...next[key],...value]:value&&typeof value==='object'&&!Array.isArray(value)?merge(next[key],value):value;return next;};
 return layers.reduce<HarnessSettings>((value,layer)=>merge(value,layer),{});
}
export function nativeHarnessSettings(value:HarnessSettings):Settings {const {flags,...native}=value;return native;}
export function harnessModelScope(models:readonly any[],settings:HarnessSettings):{scopedModels:{model:any;thinkingLevel:any}[];diagnostics:any[]}{
 const resolved=resolveModelScopeFromModels(settings.enabledModels||[],models);
 return {...resolved,scopedModels:resolved.scopedModels.map(({model,thinkingLevel}:any)=>({model,thinkingLevel:thinkingLevel??settings.modelThinkingLevels?.[`${model.provider}/${model.id}`]??settings.modelThinkingLevels?.[model.id]}))};
}
export function scopedHarnessModels(models:readonly any[],settings:HarnessSettings){return settings.enabledModels?.length?harnessModelScope(models,settings).scopedModels:undefined;}
