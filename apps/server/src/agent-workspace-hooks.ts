import { createHash } from 'node:crypto';
import { Type } from 'typebox';
import { defineTool, type Extension, type InputEvent } from '@earendil-works/pi-coding-agent';
import { hookMatches, type HookCommand } from './workspace-execution-settings.js';
import { cloudHookCode, cloudHttpHook, runWorkspaceHooks, workspaceHookTimeoutMs, type HookResult, type HookProcessResult } from './workspace-hooks.js';
import type { AgentExecution } from './agent-execution.js';
import type { DeviceExecution } from './device-execution.js';
import type { WorkspacesService } from './workspaces.js';

export function attachWorkspaceHooks(options:{execution:AgentExecution;task:any;desktop:boolean;devices:DeviceExecution;workspaces:WorkspacesService;emit:(type:string,data:any)=>Promise<void>}){
  const {execution,task,desktop,devices,workspaces,emit}=options;
  const controller=new AbortController(),pending=new Set<Promise<void>>();
  const feedback:string[]=[],errors:unknown[]=[];let wakeReason:string|undefined;
  let modelRunner:((hook:HookCommand,payload:any,signal?:AbortSignal)=>Promise<HookProcessResult>)|undefined;
  const drain=async()=>{await Promise.all([...pending]);if(errors.length)throw errors.shift();};
  execution.drainWorkspaceHooks=drain;
  execution.workspaceHooks=async(event,input,id,signal)=>{
    if(['Stop','SubagentStop','SessionEnd'].includes(event))await drain();
    if(errors.length)throw errors.shift();
    const settings=execution.workspaceSettings;
    const aggregate:HookResult={context:feedback.splice(0),warnings:[]};
    if(task.permission_mode==='plan'||settings.hookPolicy?.disableAllHooks)return aggregate;
    const combined=AbortSignal.any([controller.signal,...(signal?[signal]:[])]);
    const payloadInput={cwd:execution.workspaceCwd,...input};
    const version=createHash('sha256').update(JSON.stringify(settings)).digest('hex');
    let firstMatch=true;
    for(const [index,hook] of settings.hooks.entries()){
    if(!hookMatches(hook,event,payloadInput))continue;
    const background=hook.type==='command'&&(hook.async||hook.asyncRewake)&&!['SessionEnd','Notification','StopFailure'].includes(event);
    if(background&&pending.size>=32)await drain();
    // Keep the first receipt key compatible with the previous event dispatcher:
    // an interrupted pre-upgrade call must conflict, rather than run twice.
    const callId=`workspace-hook:${id}:${event}${firstMatch?'':':'+index}`;firstMatch=false;
    const args={workspace:task.workspace_id,version,event,index,input:payloadInput};
    let started!:()=>void;const dispatched=new Promise<void>(resolve=>{started=resolve;});
    let rewake=false;
    const tool=execution.wrap(defineTool({name:'run_workspace_hook',label:'运行工作空间 Hook',description:'',parameters:Type.Object({}),execute:async()=>{
      started();
      const result=await runWorkspaceHooks({...settings,hooks:[hook]},event,{session_id:task.id,permission_mode:task.permission_mode,...payloadInput},async(hook,payload)=>{
        combined.throwIfAborted();
        if(hook.type==='prompt'||hook.type==='agent'){
          if(!modelRunner)throw Error('模型 Hook 执行器尚未就绪');
          return modelRunner(hook,payload,combined);
        }
        if(desktop){const output=await devices.call(task.owner_id,{id:createHash('sha256').update(JSON.stringify([task.id,callId,index,version])).digest('hex'),taskId:task.id,runId:execution.state.runId,workspaceId:task.workspace_id,tool:'workspace_hook',args:{index,event,input:payload}},combined);rewake=output.exitCode===2;return output;}
        if(hook.type==='http')return cloudHttpHook(hook,{...payload,cwd:'/work'},settings.env,combined);
        const output=await workspaces.run(task,{kind:'code',language:'javascript',code:cloudHookCode(hook,payload,settings.env),timeoutSeconds:Math.min(2147483,Math.ceil(workspaceHookTimeoutMs(hook)/1000)+5),outputs:[]},combined);
        if(output.result.exitCode!==0)throw Error('云端 Hook 运行器未正常完成');
        const result=JSON.parse(output.result.stdout.trim());rewake=result.exitCode===2;return result;
      });
      return {content:[{type:'text',text:'工作空间 Hook 已执行'}],details:{hookResult:result}};
    }}),false,true,false);
    await emit('tool_start',{id:callId,name:'run_workspace_hook',runId:execution.state.runId,input:{text:JSON.stringify({event,type:hook.type,async:!!background,statusMessage:hook.statusMessage,sources:[hook.source]})},startedAt:Date.now()});
    const run=async()=>{
    try{
      const output=await tool.execute(callId,args as any,combined,undefined,{} as any);
      const result=(output.details as any)?.hookResult as HookResult|undefined;
      if(!result)throw Error('Hook 尚未执行，请处理当前授权后继续');
      await emit('tool_end',{id:callId,name:'run_workspace_hook',runId:execution.state.runId,output:{text:JSON.stringify({event,decision:result.decision,warnings:result.warnings})}});
      for(const message of result.warnings)await emit('extension_notice',{message,level:'warning',runId:execution.state.runId});
      return result;
    }catch(error){await emit('tool_end',{id:callId,name:'run_workspace_hook',runId:execution.state.runId,error:true,output:{text:'Hook 未完成，请检查配置或执行状态'}});throw error;}
    };
    if(background){
      const job=run();
      const tracked=job.then(result=>{
        feedback.push(...result.context,...result.warnings,...(result.reason?[result.reason]:[]));
        if(hook.type==='command'&&hook.asyncRewake&&(rewake||result.decision==='deny'||result.stop))wakeReason=result.reason||result.warnings.join('\n')||'异步 Hook 检查需要继续处理';
      },error=>{errors.push(error);}).finally(()=>pending.delete(tracked));
      pending.add(tracked);
      // Authorization and the started receipt settle before dispatch is exposed.
      await Promise.race([dispatched,job.then(()=>{})]);
    }else{
      const result=await run();aggregate.context.push(...result.context);aggregate.warnings.push(...result.warnings);
      const rank={allow:1,ask:2,deny:3};
      if(result.decision&&rank[result.decision]>(aggregate.decision?rank[aggregate.decision]:0)){aggregate.decision=result.decision;aggregate.reason=result.reason;}
      if(result.updatedInput)aggregate.updatedInput=result.updatedInput;if(result.stop)aggregate.stop=true;
    }
    }
    if(['Stop','SubagentStop','SessionEnd'].includes(event)){await drain();aggregate.context.push(...feedback.splice(0));}
    if(wakeReason&&['Stop','SubagentStop'].includes(event)){aggregate.decision='deny';aggregate.reason=[aggregate.reason,wakeReason].filter(Boolean).join('\n');wakeReason=undefined;}
    return aggregate;
  };
  return {setModelRunner:(runner:NonNullable<typeof modelRunner>)=>{modelRunner=runner;},drain,close:async()=>{controller.abort();await Promise.all([...pending]);}};
}

export function workspaceInputHooks(execution:AgentExecution,signal:AbortSignal,skip:()=>boolean):Extension{
  let sequence=0;
  return {path:'<zelos:workspace-hooks>',resolvedPath:'<zelos:workspace-hooks>',sourceInfo:{path:'<zelos:workspace-hooks>',source:'zelos',scope:'temporary',origin:'top-level'},
    handlers:new Map([['input',[async(raw:any)=>{
      const event=raw as InputEvent;if(skip()||event.source==='extension')return;
      try{
        const result=await execution.workspaceHooks?.('UserPromptSubmit',{prompt:event.text},`${execution.state.runId}:input:${sequence++}`,signal);
        if(result?.decision==='deny'||result?.stop)throw Error(result.reason||'UserPromptSubmit hook 阻止了本次输入');
        if(result?.context.length)return {action:'transform',text:event.text+'\n\n工作空间 Hook 上下文：\n'+result.context.join('\n'),images:event.images};
      }catch(error){
        // Pi reports input-handler exceptions and otherwise continues. Latch
        // the host stop and consume this input so denied text never reaches a model.
        try{execution.stop((error as Error).message);}catch{}
        return {action:'handled'};
      }
    }]]]),tools:new Map(),messageRenderers:new Map(),commands:new Map(),flags:new Map(),shortcuts:new Map()};
}
