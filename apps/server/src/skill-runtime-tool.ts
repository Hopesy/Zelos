import {Type} from 'typebox';
import {defineTool} from '@earendil-works/pi-coding-agent';
import type {SkillExecution} from './skill-runtime.js';
export function skillRuntimeTool(invoke:(id:string,args:any,signal?:AbortSignal,update?:(value:any)=>void)=>Promise<SkillExecution>,emit:(type:string,data:any)=>Promise<void>){
  return defineTool({name:'run_skill',label:'运行技能命令',executionMode:'sequential',
    description:'执行已安装 skill 运行包声明的命令。skill 为技能名，command 和 args 按该技能 SKILL.md/runtime.json 填写。宿主固定版本、校验路径并保存可信回执；专用依赖和资源由技能管理。',
    parameters:Type.Object({skill:Type.String(),command:Type.String(),args:Type.Record(Type.String(),Type.Unknown())}),
    execute:async(id,args,signal,update)=>{const result=await invoke(id,args,signal,value=>{const state=value?.runtimePreparation;if(state)update?.({content:[{type:'text',text:state.phase==='ready'?'技能运行环境已就绪':state.phase==='extracting'?'正在展开技能运行环境':`正在准备技能运行环境：${Math.round((state.bytes||0)/1048576)} / ${Math.round((state.total||0)/1048576)} MiB`}],details:{runtimePreparation:state}});});if(result.receipt&&result.event)await emit(result.event,result.receipt);
      return {content:[{type:'text' as const,text:JSON.stringify({...result.value,...(result.receipt?{receiptId:result.receipt.id,toolchainChecksum:result.receipt.toolchainChecksum,files:Object.keys(result.receipt.files||{})}:{})})}],details:{}};}});
}
