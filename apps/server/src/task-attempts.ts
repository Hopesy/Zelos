import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { lstat } from './guarded-fs.mjs';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { Database, ExecutionLeaseLost, type ExecutionFence, type Sql } from './database.js';
import { AssistantStore, isAssistantMain } from './assistant-store.js';
import { readSessionJsonl } from './session-jsonl.js';
import { isReadOnlyTool } from './tool-scheduler.js';
import { userCommand } from './agent-user-command.js';
import { ActivityService } from './activity.js';
import {enqueueExecutionRelease} from './execution-release.js';

const leaseSeconds = 30;
const operationPrefixes: Record<string,string> = {
  start_background_task:'task:', schedule_wakeup:'wake:',
  steer_background_task:'steer:', stop_background_task:'stop:',
  save_responsibility:'responsibility:',schedule_followup:'followup:',save_work_note:'note:',
  record_work_observation:'observation:',
  cancel_followup:'cancel-followup:',
};

/** One process still owns the database and native session directory. Attempts
 * fence stale callbacks; they do not enable multiple application replicas. */
@Injectable()
export class TaskAttempts {
  private worker = randomUUID();
  constructor(@Inject(Database) private db:Database, @Inject(AssistantStore) private assistants:AssistantStore,
    @Inject(ActivityService) private activity:ActivityService = new ActivityService(db)) {}
  async claim(tx:Sql, task:any):Promise<ExecutionFence|undefined> {
    if(!task.assistant_id&&!task.coordination_id)return;
    const current=(await tx.query('UPDATE tasks SET execution_epoch=execution_epoch+1 WHERE id=$1 RETURNING execution_epoch',[task.id])).rows[0];
    const id=randomUUID();
    await tx.query(`INSERT INTO task_attempts(id,task_id,epoch,worker_id,lease_until)
      VALUES($1,$2,$3,$4,clock_timestamp()+$5*interval '1 second')`,[id,task.id,current.execution_epoch,this.worker,leaseSeconds]);
    const packages=(await tx.query("SELECT id,revision,scope,execution_target FROM pi_packages WHERE owner_id=$1 AND enabled=true AND scope='account' ORDER BY id",[task.owner_id])).rows;
    const modelConfiguration=(await tx.query('SELECT metadata FROM task_model_bindings WHERE task_id=$1 AND owner_id=$2',[task.id,task.owner_id])).rows[0]?.metadata;
    const resourceConfiguration=(await tx.query('SELECT metadata FROM task_resource_bindings WHERE task_id=$1 AND owner_id=$2',[task.id,task.owner_id])).rows[0]?.metadata;
    await tx.query('UPDATE task_attempts SET snapshot=$2 WHERE id=$1',[id,JSON.stringify({model:task.model,provider:task.model_provider,thinkingLevel:task.thinking_level,modelConfiguration,resourceConfiguration,permissionMode:task.permission_mode,authorizationVersion:task.assistant_version,responsibilityVersion:task.responsibility_version,packages,runtimeImage:process.env.SANDBOX_IMAGE||'zelos-app:0.1.0'})]);
    task.execution_epoch=current.execution_epoch;
    return {id,taskId:task.id,owner:task.owner_id,epoch:current.execution_epoch};
  }
  heartbeat(fence:ExecutionFence, controller:AbortController) {
    let pending:Promise<unknown>|undefined;
    const timer=setInterval(()=>{
      if(pending)return;
      pending=this.db.withoutExecution(()=>this.db.transaction(async tx=>{
        await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[fence.owner]);
        const result=await tx.query(`UPDATE task_attempts a SET lease_until=clock_timestamp()+$4*interval '1 second'
          WHERE a.id=$1 AND a.task_id=$2 AND a.epoch=$3 AND a.state='active' AND a.lease_until>clock_timestamp()
          AND EXISTS(SELECT 1 FROM tasks t WHERE t.id=a.task_id AND t.execution_epoch=a.epoch) RETURNING id`,[fence.id,fence.taskId,fence.epoch,leaseSeconds]);
        if(!result.rows.length)throw new ExecutionLeaseLost();
      })).catch(error=>controller.abort(error)).finally(()=>{pending=undefined;});
    },5000);
    timer.unref();
    return async()=>{clearInterval(timer);await pending;};
  }
  async finish(tx:Sql,fence?:ExecutionFence) {
    if(fence)await tx.query("UPDATE task_attempts SET state='finished',finished=now() WHERE id=$1 AND state='active'",[fence.id]);
  }
  async recover(executing:ReadonlySet<string>=new Set(),startup=false) {
    const candidates=await this.db.rows(`SELECT t.id,t.owner_id FROM tasks t
      WHERE (t.assistant_id IS NOT NULL OR t.coordination_id IS NOT NULL) AND (t.status='interrupted' AND t.agent_state->>'restartPending'='true'
      OR t.status='running' AND ($1 OR EXISTS(SELECT 1 FROM task_attempts a WHERE a.task_id=t.id AND a.state='active' AND a.lease_until<=clock_timestamp())))`,[startup]);
    for(const candidate of candidates){
      if(executing.has(candidate.id))continue; // A lost lease never permits concurrent JSONL writers.
      await this.db.transaction(async tx=>{
        await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[candidate.owner_id]);
        const task=(await tx.query('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[candidate.id])).rows[0];
        if(!task||!['running','interrupted'].includes(task.status))return;
        if(!startup&&task.status==='running'&&!(await tx.query("SELECT id FROM task_attempts WHERE task_id=$1 AND state='active' AND lease_until<=clock_timestamp()",[task.id])).rows.length)return;
        await tx.query("UPDATE task_attempts SET state='interrupted',finished=now() WHERE task_id=$1 AND state='active'",[task.id]);
        const verdict=await this.classify(tx,task);
        const state={...task.agent_state,restartPending:undefined,backgroundInput:undefined};
        if(verdict.status==='queued'){state.resume=!!task.session_path||isAssistantMain(task);state.backgroundInput=isAssistantMain(task)||!!task.agent_state.backgroundInput;}
        await tx.query('UPDATE tasks SET status=$2,error=$3,agent_state=$4,updated=now() WHERE id=$1',[task.id,verdict.status,verdict.status==='queued'?null:verdict.reason,JSON.stringify(state)]);
        // Recovery starts a fresh run; retire the interrupted generation even
        // when the next turn is queued or waiting for its original question.
        if(task.workspace_id&&task.agent_state?.runId)await enqueueExecutionRelease(tx,task.owner_id,task.workspace_id,task.id,task.agent_state.runId);
        const event=(await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'task_recovery',$2) RETURNING id",[task.id,JSON.stringify(verdict)])).rows[0];
        await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'state',$2)",[task.id,JSON.stringify({status:verdict.status,error:verdict.status==='queued'?null:verdict.reason})]);
        await this.assistants.taskResult(tx,task,`recovery:${event.id}`,verdict.status,verdict.reason);
        await this.activity.notify(tx,{owner:task.owner_id,key:`recovery:${event.id}`,title:task.title,status:verdict.status,taskId:task.id});
      });
    }
  }
  private async classify(tx:Sql,task:any):Promise<{status:string;reason:string}> {
    if(task.stop_requested_at)return {status:'cancelled',reason:'任务已由用户停止，未自动恢复'};
    if(task.coordination_id&&!task.assistant_id)return {status:'interrupted',reason:'执行进程中断，已保留消息、输入快照和成果；核对未确认操作后继续，不自动重放识别或工具副作用'};
    try{await this.assistants.assertActive(tx,task);}catch{return {status:'cancelled',reason:'助手已暂停或授权已撤销，未自动恢复'};}
    if(task.agent_state?.question)return {status:'waiting',reason:'等待处理原来的问题，已有授权请求保持不变'};
    const blocked=(reason:string)=>({status:'blocked',reason});
    if(userCommand(task.prompt)||task.agent_state?.extensionCommand)return blocked('直接命令或插件指令执行中断，请核对已有成果后重新交代');
    // Installed executable extensions do not currently declare a replay-safe
    // contract. Resource-only plan/coordinator sessions are safe to restore.
    if(!isAssistantMain(task)&&task.permission_mode!=='plan'&&(await tx.query("SELECT id FROM pi_packages WHERE owner_id=$1 AND scope='account' AND enabled=true LIMIT 1",[task.owner_id])).rows.length)
      return blocked('扩展执行中断，请核对已有成果；该扩展尚未提供自动恢复协议');
    const receipts=(await tx.query("SELECT DISTINCT ON(data->>'key') data FROM events WHERE task_id=$1 AND type='tool_receipt' ORDER BY data->>'key',id DESC",[task.id])).rows.map(r=>r.data);
    if(receipts.some(r=>r.status==='started'))return blocked('有操作的执行结果尚未确认，请先在操作核对中检查，未自动重复执行');
    if((await tx.query("SELECT id FROM tasks WHERE parent_task_id=$1 AND status NOT IN ('completed','cancelled') LIMIT 1",[task.id])).rows.length)
      return blocked('子任务执行中断，请先核对子任务结果再继续');
    if(task.session_path){
      try{
        const stat=await lstat(task.session_path);if(!stat.isFile()||stat.isSymbolicLink())throw Error('invalid session');
        await readSessionJsonl(task.session_path);
        const manager=SessionManager.open(task.session_path),pending=new Map<string,{entry:any;call:any}>();
        for(const entry of manager.getBranch())if(entry.type==='message'){
          const message=entry.message;
          if(message.role==='assistant')for(const call of message.content)if(call.type==='toolCall')pending.set(call.id,{entry,call});
          if(message.role==='toolResult')pending.delete(message.toolCallId);
        }
        const repairs=[];
        for(const {entry,call} of pending.values()){
          const prefix=(isAssistantMain(task)||call.name==='record_work_observation')&&operationPrefixes[call.name];
          const operation=prefix?(await tx.query('SELECT result FROM assistant_operations WHERE assistant_id=$1 AND operation_key=$2',[task.assistant_id,`${prefix}${entry.id}:${call.id}`])).rows[0]:undefined;
          if(!prefix&&!isReadOnlyTool(call.name)&&!['get_task_state','update_plan','finish_task'].includes(call.name))
            return blocked('中断时存在尚未核对的工具调用，请先检查已有成果');
          repairs.push({call,operation});
        }
        // Only append known durable outcomes (or an explicit non-execution),
        // never re-run a tool while repairing its missing native result.
        for(const {call,operation} of repairs)manager.appendMessage({role:'toolResult',toolCallId:call.id,toolName:call.name,
          content:[{type:'text',text:operation?JSON.stringify(operation.result):'服务中断，此调用未取得完成回执。未在恢复时执行；请根据当前状态重新判断下一步。'}],
          isError:!operation,timestamp:Date.now()});
      }catch{return blocked('原生会话记录缺失或损坏，请先检查记录，未自动重新执行');}
    }
    return {status:'queued',reason:'已核对会话、授权和操作回执，继续处理未完成工作'};
  }
}
