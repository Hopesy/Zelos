import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { posix, win32 } from 'node:path';
import { minimatch } from 'minimatch';
import { z } from 'zod';
import { piHookMatchers } from './pi-code-hooks.js';

export const hookEvents = ['SessionStart','UserPromptSubmit','PreToolUse','PermissionRequest','PostToolUse','PostToolUseFailure','Stop','SubagentStart','SubagentStop','SessionEnd','Notification','StopFailure','Elicitation'] as const;
export type HookEvent = typeof hookEvents[number];
const strings = z.array(z.string().min(1).max(2048)).max(512);
export const permissionsSchema = z.object({
  allow: strings.optional(), ask: strings.optional(), deny: strings.optional(),
  defaultMode: z.enum(['default','acceptEdits','bypassPermissions','plan','dontAsk']).optional(),
  disableBypassPermissionsMode: z.literal('disable').optional(),
}).strict();
export const envSchema = z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), z.string().max(16384).refine(value=>!value.includes('\0')))
  .refine(value=>Object.keys(value).length<=128 && JSON.stringify(value).length<=32768);
const common={timeout:z.number().positive().optional(),statusMessage:z.string().max(2048).optional(),onFailure:z.enum(['block','continue']).optional(),if:z.string().min(1).max(2048).optional()};
const commandSchema=z.object({...common,type:z.literal('command'),command:z.string().min(1).max(12000),shell:z.enum(['bash','powershell']).optional(),async:z.boolean().optional(),asyncRewake:z.boolean().optional()}).strict();
const httpSchema=z.object({...common,type:z.literal('http'),url:z.url().refine(value=>{const url=new URL(value);return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password;}),headers:z.record(z.string().max(256),z.string().max(8192)).refine(value=>Object.keys(value).length<=64).optional(),allowedEnvVars:z.array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/)).max(128).optional()}).strict();
const modelFields={...common,prompt:z.string().min(1).max(16000),model:z.string().min(1).max(256).optional()};
const promptSchema=z.object({...modelFields,type:z.literal('prompt')}).strict();
const agentSchema=z.object({...modelFields,type:z.literal('agent'),systemPrompt:z.string().max(16000).optional()}).strict();
const hookSchema=z.discriminatedUnion('type',[commandSchema,httpSchema,promptSchema,agentSchema]);
export const hookPolicySchema=z.object({disableAllHooks:z.boolean().optional(),allowedHttpHookUrls:z.array(z.string().min(1).max(2048)).max(128).optional()}).strict();
export const hooksSchema = z.partialRecord(z.enum(hookEvents),z.array(z.object({matcher:z.string().max(256).optional(),hooks:z.array(hookSchema).max(32)}).strict()).max(32));
const location={event:z.enum(hookEvents),matcher:z.string().max(256).optional(),source:z.string().max(240)};
export const executionSettingsSchema = z.object({
  env:envSchema.default({}),permissions:permissionsSchema.default({}),
  hooks:z.array(z.discriminatedUnion('type',[commandSchema.extend(location),httpSchema.extend(location),promptSchema.extend(location),agentSchema.extend(location)])).max(256).default([]),
  hookPolicy:hookPolicySchema.optional(),
  shellSandbox:z.literal('windows-mxc').optional(),
  invalid:z.boolean().default(false),
});
export type ExecutionSettings = z.infer<typeof executionSettingsSchema>;
export type HookCommand = ExecutionSettings['hooks'][number];
export function processEnvironment(base:NodeJS.ProcessEnv,overlay:Record<string,string>):NodeJS.ProcessEnv{
  const result={...base};
  for(const [key,value] of Object.entries(overlay)){
    if(process.platform==='win32')for(const previous of Object.keys(result))if(previous.toLowerCase()===key.toLowerCase())delete result[previous];
    result[key]=value;
  }
  return result;
}
export const emptyExecutionSettings = ():ExecutionSettings=>({env:{},permissions:{},hooks:[],invalid:false});
export const executionSettingsVersion = (value:ExecutionSettings)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const executionContext = new AsyncLocalStorage<{settings:ExecutionSettings;version:string;authorized?:boolean}>();
export const hasExecutionSettings=(settings:ExecutionSettings)=>!!(settings.invalid||Object.keys(settings.env).length||settings.hooks.length||settings.hookPolicy||settings.shellSandbox||Object.values(settings.permissions).some(item=>item?.length));
export const nativeSandboxTool=(tool:string,args:any)=>['bash','powershell','grep','find','run_skill'].includes(tool)||tool==='verify_project_delivery'&&!args?.callerContract||['mcp_request','mcp_catalog'].includes(tool)&&args?.connection?.transport==='stdio';
export function activeSettingsVersion(){
  const value=executionContext.getStore();
  return value&&hasExecutionSettings(value.settings)?value.version:undefined;
}

export function mergeExecutionSettings(base:ExecutionSettings, next:ExecutionSettings):ExecutionSettings {
  const permissions={...base.permissions,...next.permissions};
  for(const key of ['allow','ask','deny'] as const)permissions[key]=[...new Set([...(base.permissions[key]||[]),...(next.permissions[key]||[])])];
  const hooks=[...base.hooks];
  const identity=(hook:HookCommand)=>{const {source,...config}=hook;return JSON.stringify(Object.entries(config).sort(([a],[b])=>a.localeCompare(b)));};
  for(const hook of next.hooks)if(!hooks.some(previous=>identity(previous)===identity(hook)))hooks.push(hook);
  // Windows environment names are case insensitive; keep the highest layer's spelling.
  const env={...base.env};
  for(const [key,value] of Object.entries(next.env)){
    if(process.platform==='win32')for(const previous of Object.keys(env))if(previous.toLowerCase()===key.toLowerCase())delete env[previous];
    env[key]=value;
  }
  return executionSettingsSchema.parse({env,permissions,hooks,...(base.hookPolicy||next.hookPolicy?{hookPolicy:{...base.hookPolicy,...next.hookPolicy}}:{}),...((base.shellSandbox||next.shellSandbox)?{shellSandbox:base.shellSandbox||next.shellSandbox}:{}),invalid:base.invalid||next.invalid});
}

const aliases:Record<string,string>={bash:'Bash',workspace_exec:'Bash',powershell:'PowerShell',read:'Read',read_file:'Read',write:'Write',write_file:'Write',edit:'Edit',grep:'Grep',find:'Glob',ls:'LS',fetch_content:'WebFetch',web_search:'WebSearch',spawn_agents:'Agent',delegate_tasks:'Agent'};
export function toolNames(name:string,args:any):string[]{
  return [name,aliases[name]||name,...(name==='mcp_call'?[`mcp__${args.serverName||args.server||args.serverId}__${args.tool}`]:[])];
}
export function validPermissionRule(rule:string){
  return /^(?:[A-Za-z][\w*.-]*)(?:\([^\r\n]+\))?$/.test(rule)&&! /^(?:Read|Write|Edit|Grep|Glob|LS|read|write|edit|read_file|write_file)\(~[\\/]/.test(rule);
}
const wildcard=(value:string,pattern:string)=>new RegExp('^'+pattern.split('*').map(part=>part.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('.*')+'$','s').test(value);
export function permissionRuleMatches(rule:string,name:string,args:any,cwd='.',kind:'allow'|'ask'|'deny'='deny'){
  const match=/^([^()]+)(?:\((.*)\))?$/.exec(rule);if(!match)return false;
  if(!toolNames(name,args).some(value=>wildcard(value,match[1]!)||/^mcp__[^*]+$/.test(match[1]!)&&!match[1]!.slice(5).includes('__')&&value.startsWith(match[1]+'__')))return false;
  if(match[2]===undefined||match[2]==='*')return true;
  let pattern=match[2];
  if(['bash','powershell','workspace_exec'].includes(name)){
    const command=String(args.command||'').trim();
    if(pattern.endsWith(':*'))pattern=pattern.slice(0,-2)+' *';
    // Narrow allow rules cannot approve a second command or shell expansion.
    if(kind==='allow'&&/[\n\r;&|`<>]|\$\(/.test(command))return false;
    const values=kind==='allow'?[command]:[command,...command.split(/[;&|\n\r]+/).map(value=>value.trim())];
    return values.some(value=>wildcard(value,pattern)||(pattern.endsWith(' *')&&value===pattern.slice(0,-2)));
  }
  if(name==='fetch_content'){
    try{return pattern.startsWith('domain:')&&wildcard(new URL(args.url).hostname,pattern.slice(7));}catch{return false;}
  }
  let path=String(args.path||args.file_path||'.').replaceAll('\\','/');
  if(path.startsWith('/work/'))path=path.slice(6);
  const paths=/^[A-Za-z]:[\\/]/.test(cwd)?win32:posix;
  const absolute=paths.resolve(cwd,path).replaceAll('\\','/');
  const relative=paths.relative(cwd,absolute).replaceAll('\\','/');
  pattern=pattern.replaceAll('\\','/');
  if(/^[A-Za-z]:\//.test(pattern))return minimatch(absolute,pattern,{dot:true,nocase:true});
  if(pattern.startsWith('//'))return minimatch(absolute,pattern.slice(1),{dot:true,nocase:paths===win32});
  pattern=pattern.replace(/^\.?\//,'');
  return minimatch(relative,pattern,{dot:true,nocase:paths===win32});
}
export function configuredPermission(settings:ExecutionSettings,name:string,args:any,cwd?:string):'allow'|'ask'|'deny'|undefined{
  if(settings.invalid)return 'deny';
  for(const kind of ['deny','ask','allow'] as const)if(settings.permissions[kind]?.some(rule=>permissionRuleMatches(rule,name,args,cwd,kind)))return kind;
  return undefined;
}
export function hookMatches(hook:HookCommand,event:HookEvent,input:any){
  if(hook.event!==event)return false;
  const values=event==='Notification'?[input.notification_type||'']:event==='Elicitation'?[input.mcp_server_name||'']:input.tool_name?toolNames(input.zelos_tool_name||input.tool_name,input.tool_input||{}):[input.source||input.reason||input.agent_type||''];
  const groups=[{matcher:['UserPromptSubmit','Stop','StopFailure'].includes(event)?undefined:hook.matcher,hooks:[{...hook}]}];
  if(!piHookMatchers.matchingCommands!(groups,values).length)return false;
  return piHookMatchers.passesIfFilter!(hook,input.tool_name?{piName:input.zelos_tool_name||input.tool_name,claudeName:values.at(-1),input:input.tool_input||{},anchors:{cwd:input.cwd||'.',projectRoot:input.project_root||input.cwd||'.',home:input.cwd||'.'}}:undefined);
}
