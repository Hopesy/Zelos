import { randomUUID } from 'node:crypto';
import { Agent } from '@earendil-works/pi-agent-core';
import type { ModelRuntime, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { hookEvaluation, piHookRunners } from './pi-code-hooks.js';
import type { HookCommand } from './workspace-execution-settings.js';
import { workspaceHookTimeoutMs, type HookProcessResult } from './workspace-hooks.js';

export function modelHookRunner(options:{runtime:()=>ModelRuntime;model:()=>{provider:string;id:string};tools:()=>ToolDefinition[];authorize:()=>Promise<void>;usage:(model:any,usage:any)=>Promise<void>}){
  return async(hook:HookCommand,payload:any,signal?:AbortSignal):Promise<HookProcessResult>=>{
    if(hook.type!=='prompt'&&hook.type!=='agent')throw Error('模型 Hook 类型无效');
    const runtime=options.runtime(),current=options.model();
    const model=hook.model?(await runtime.getAvailable()).find(value=>value.id===hook.model&&value.provider===current.provider||`${value.provider}/${value.id}`===hook.model):runtime.getModel(current.provider,current.id);
    if(!model)throw Error('Hook 所选模型在当前任务账户中不可用');
    const timeout=workspaceHookTimeoutMs(hook),deadline=AbortSignal.timeout(Math.ceil(timeout)),combined=AbortSignal.any([deadline,...(signal?[signal]:[])]);
    const registry={streamSimple:(selected:any,context:any,request:any)=>({result:async()=>{
      combined.throwIfAborted();await options.authorize();
      const message=await runtime.completeSimple(selected,context,{...request,signal:AbortSignal.any([combined,...(request.signal?[request.signal]:[])])});
      await options.usage(selected,message.usage);return message;
    }})};
    const runAgent=async(request:any)=>{
      let turns=0,calls=0;let toolFailure:unknown;const prefix=`hook-check:${randomUUID()}`;
      const scopedSignal=AbortSignal.any([combined,...(request.signal?[request.signal]:[])]);
      const tools=options.tools().filter(tool=>['read','read_file','grep','find','ls','search_file','list_files'].includes(tool.name)&&tool.exposure!=='hidden');
      const agent=new Agent({initialState:{model,thinkingLevel:'off',systemPrompt:['Verify the supplied condition using the available read tools. Return ONLY JSON: {"ok":true} or {"ok":false,"reason":"specific evidence"}.',request.systemPrompt||''].join('\n'),tools:tools.map(tool=>({...tool,execute:async(id,args,_signal,update)=>{
        if(++calls>20)throw Error('Agent hook 已达到 20 次读取上限');
        scopedSignal.throwIfAborted();try{return await tool.execute(`${prefix}:${id}`,args,scopedSignal,update,{} as any);}catch(error){toolFailure=error;throw error;}
      }}))},toolExecution:'sequential',
        prepareRequest:async()=>{scopedSignal.throwIfAborted();await options.authorize();if(++turns>8)throw Error('Agent hook 已达到 8 轮上限');},
        streamFn:(selected,context,request)=>runtime.streamSimple(selected,context,{...request,maxTokens:1024,signal:scopedSignal}),
      });
      agent.subscribe(async event=>{if(event.type==='message_end'&&event.message.role==='assistant')await options.usage(model,event.message.usage);});
      const abort=()=>agent.abort();scopedSignal.addEventListener('abort',abort,{once:true});
      try{
        scopedSignal.throwIfAborted();await agent.prompt(request.prompt);scopedSignal.throwIfAborted();
        if(toolFailure)throw toolFailure;
        const last=agent.state.messages.findLast(message=>message.role==='assistant');
        if(last?.role!=='assistant'||last.stopReason==='error'||last.stopReason==='aborted')throw Error('Agent hook 检查未完成');
        return last.content.filter(part=>part.type==='text').map(part=>part.text).join('\n');
      }finally{scopedSignal.removeEventListener('abort',abort);agent.abort();}
    };
    const prepared={...hook,command:hook.prompt,prompt:hook.prompt.includes('$ARGUMENTS')?hook.prompt:hook.prompt+'\n\n$ARGUMENTS'};
    const result=await hookEvaluation.run({runAgent},()=>hook.type==='prompt'
      ?piHookRunners.runPromptHook!(prepared,payload,model,timeout,registry)
      :piHookRunners.runAgentHook!(prepared,payload,timeout,model.id));
    signal?.throwIfAborted();
    return {exitCode:result.code,stdout:result.stdout,stderr:result.stderr,failed:result.timedOut||result.spawnFailed};
  };
}
