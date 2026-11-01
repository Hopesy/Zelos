import { createHash } from 'node:crypto';
import { getCurrentTools, toToolDeclaration, type TranscriptContext } from '@earendil-works/pi-ai';
import { estimateTextTokens } from '@earendil-works/pi-ai/utils/estimate';
import type { AgentSession } from '@earendil-works/pi-coding-agent';
import type { NativeToolMetadata } from './agent-native-extensions.js';

type HostContext = { target:string; permission:string; resourceVersion?:string; skills?:{name:string;checksum?:string}[]; views?:unknown[] };
const hosts = new WeakMap<AgentSession,()=>HostContext>();
const requests = new WeakMap<AgentSession,{at:string;tools:Map<string,string>}>();
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const source=(info?:{source:string;scope:string;origin:string})=>!info?'unknown':info.source==='builtin'?'builtin':info.origin==='package'?'package':info.scope;
export function bindCapabilityContext(session:AgentSession,context:()=>HostContext){hosts.set(session,context);}
/** Capture the final native projection; observing a catalog never invokes a
 * prepareLoadout hook or installs a second schema registry. */
export function observeCapabilityLoadout(session:AgentSession,context:TranscriptContext){
  requests.set(session,{at:new Date().toISOString(),tools:new Map(getCurrentTools(context.messages).map(tool=>[tool.name,hash(toToolDeclaration(tool))]))});
}
export function capabilityCatalog(session:AgentSession,metadata?:Map<string,NativeToolMetadata>){
  const host=hosts.get(session)?.(),active=new Set(session.getActiveToolNames()),callable=new Set(session.getCallableToolNames()),request=requests.get(session);
  const tools=session.getAllTools().map(tool=>{
    const mcp=metadata?.get(tool.name),definition=session.getToolDefinition(tool.name),declaration=toToolDeclaration(tool);
    return {kind:'tool',name:tool.name,source:mcp?'mcp':source(tool.sourceInfo),scope:tool.sourceInfo?.scope,origin:tool.sourceInfo?.origin,
      exposure:tool.exposure,active:active.has(tool.name),callable:callable.has(tool.name),prepareLoadout:!!definition?.prepareLoadout,
      declaredInLastRequest:request?request.tools.has(tool.name):undefined,lastRequestSchemaVersion:request?.tools.get(tool.name),
      schemaVersion:hash(declaration),schemaTokens:{source:'pi-sdk-estimate',tokens:estimateTextTokens(JSON.stringify(declaration))},
      target:mcp?.target||host?.target,permission:host?.permission,permissionCheck:'host-at-invocation',
      ...(mcp?{mcp:{serverId:mcp.serverId,serverName:mcp.serverName,toolName:mcp.toolName,definitionKey:mcp.definitionKey}}:{})};
  });
  const skills=session.resourceLoader.getSkills().skills.map(skill=>({kind:'skill',name:skill.name,source:source(skill.sourceInfo),scope:skill.sourceInfo?.scope,
    origin:skill.sourceInfo?.origin,modelInvocable:!skill.disableModelInvocation,version:host?.skills?.find(item=>item.name===skill.name)?.checksum,
    target:host?.target,catalogTokens:{source:'pi-sdk-estimate',tokens:estimateTextTokens(skill.name+'\n'+skill.description)}}));
  // A bounded fingerprint identifies the metadata snapshot; paths/content stay local.
  return {version:1,source:'pi-native-registry',revision:hash({tools,skills,views:host?.views||[],resourceVersion:host?.resourceVersion}),resourceVersion:host?.resourceVersion,
    lastRequestAt:request?.at,tools,skills,views:host?.views||[]};
}
