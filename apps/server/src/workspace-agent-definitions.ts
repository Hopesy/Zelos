import {parseFrontmatter} from '@earendil-works/pi-coding-agent';
import {z} from 'zod';
import {minimatch} from 'minimatch';

const names=z.preprocess(value=>typeof value==='string'?value.split(',').map(item=>item.trim()).filter(Boolean):value,z.array(z.string().min(1).max(120)).max(100));
export const agentDefinitionSchema=z.object({
  name:z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),description:z.string().trim().min(1).max(1000),
  tools:names.optional(),disallowedTools:names.optional(),skills:names.optional(),model:z.string().min(1).max(200).optional(),provider:z.string().min(1).max(200).optional(),
  permissionMode:z.enum(['default','plan']).optional(),
}).strict();
export type AgentDefinition=z.infer<typeof agentDefinitionSchema>&{path:string;hash:string;prompt:string};
export function parseAgentDefinition(file:{path:string;hash:string;content:string}):AgentDefinition{
  const {frontmatter,body}=parseFrontmatter(file.content),definition=agentDefinitionSchema.parse(frontmatter);
  if(!body.trim())throw Error('Agent 定义正文为空');
  return {...definition,path:file.path,hash:file.hash,prompt:body};
}
const aliases:Record<string,string>={Read:'read',Write:'write',Edit:'edit',Bash:'bash',Glob:'find',Grep:'grep',LS:'ls',AskUserQuestion:'ask_user',Task:'spawn_agents',Agent:'spawn_agents'};
export function agentToolAllowed(definition:AgentDefinition|undefined,name:string){
  if(!definition)return true;
  // Lifecycle and business-message tools remain available so a restricted
  // worker can explain a block and return its result to the coordinator.
  if(['finish_task','update_plan','ask_user','send_agent_message','ack_agent_message','list_agent_messages'].includes(name))return true;
  const matches=(pattern:string)=>minimatch(name,aliases[pattern]||pattern,{nocase:false,nobrace:true});
  return !definition.disallowedTools?.some(matches)&&(!definition.tools||definition.tools.some(matches));
}
