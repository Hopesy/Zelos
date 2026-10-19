import {randomUUID} from 'node:crypto';
import type {Database} from './database.js';
import type {ToolDefinition} from '@earendil-works/pi-coding-agent';
import {permissionDigest,permissionScope} from './tool-permissions.js';
/** Maintenance is an explicitly requested, separately owned operation. Its
 * selected chat model is already authorized for summarization; other paid
 * tools require their existing conversation grant or full permission. */
export function maintenanceModelGate(db:Database,task:any,operationId:string,selected:()=>any,emit:(type:string,data:any)=>Promise<void>){
 return (tool:ToolDefinition):ToolDefinition=>({...tool,execute:async(id,args,signal,update,ctx)=>{
  signal?.throwIfAborted();
  const row=await db.one('SELECT owner_id,permission_mode,agent_state FROM tasks WHERE id=$1',[task.id]);
  if(row?.owner_id!==task.owner_id||row.agent_state?.contextOperation?.id!==operationId||row.agent_state.contextOperation.status!=='running')throw Error('上下文操作已结束，插件模型调用失效');
  const decision=await db.one('SELECT allowed FROM task_tool_permissions WHERE task_id=$1 AND name=$2 AND digest IN ($3,$4) ORDER BY (digest=$3) DESC LIMIT 1',[task.id,tool.name,permissionDigest(args),permissionScope(tool.name,args)]);
  const model=selected(),value=args as any,summary=tool.name==='model_complete'&&model?.id===value.model&&model.provider===value.provider;
  if(decision?.allowed===false||!summary&&row.permission_mode!=='full'&&!decision?.allowed)throw Error('请先在对话中允许该插件模型调用，再重新发起上下文操作');
  const key=randomUUID(),receipt={key,id,name:tool.name,runId:operationId,callId:id,digest:permissionDigest(args),status:'started'};
  await emit('tool_receipt',receipt);
  try{const result=await tool.execute(id,args,signal,update,ctx);await emit('tool_receipt',{...receipt,status:result.isError?'failed':'succeeded'});return result;}
  catch(error){await emit('tool_receipt',{...receipt,status:'uncertain',message:'模型请求未完整确认，请核对供应商记录后再重试'});throw error;}
 }});
}
