import {Type} from 'typebox';
import {defineTool} from '@earendil-works/pi-coding-agent';
import type {SkillExecution} from './skill-runtime.js';
export function skillRuntimeTool(invoke:(id:string,args:any,signal?:AbortSignal)=>Promise<SkillExecution>,emit:(type:string,data:any)=>Promise<void>){
  return defineTool({name:'run_skill',label:'运行技能命令',executionMode:'sequential',
    description:'执行已安装 skill 运行包声明的命令。skill 为技能名，command 和 args 按该技能 SKILL.md/runtime.json 填写。宿主固定版本、校验路径并保存可信回执；专用依赖和资源由技能管理。',
    parameters:Type.Object({skill:Type.String(),command:Type.String(),args:Type.Record(Type.String(),Type.Unknown())}),
    execute:async(id,args,signal)=>{const result=await invoke(id,args,signal);if(result.receipt&&result.event)await emit(result.event,result.receipt);
      return {content:[{type:'text' as const,text:JSON.stringify({...result.value,...(result.receipt?{receiptId:result.receipt.id,toolchainChecksum:result.receipt.toolchainChecksum,files:Object.keys(result.receipt.files||{})}:{})})}],details:{}};}});
}
