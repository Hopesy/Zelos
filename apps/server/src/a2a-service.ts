import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { coreImage } from './image-profile.js';
import { setTimeout as delay } from 'node:timers/promises';
import { AgentCard, Artifact, Message, Role, Task, TaskState, taskStateToJSON,
  type SendMessageRequest, type GetTaskRequest, type ListTasksRequest, type ListTasksResponse,
  type CancelTaskRequest, type SubscribeToTaskRequest, type StreamResponse,
} from '@a2a-js/sdk';
import { type A2ARequestHandler, type ServerCallContext } from '@a2a-js/sdk/server';
import { RequestMalformedError, TaskNotFoundError, TaskNotCancelableError, UnsupportedOperationError,
  PushNotificationNotSupportedError, ExtendedAgentCardNotConfiguredError } from '@a2a-js/sdk/errors';
import { Database, type Sql } from './database.js';
import { TasksService } from './tasks.js';
import { FilesService } from './files.js';
import { Config } from './config.js';
import { A2AAuth, type A2APrincipal } from './a2a-auth.js';
import { contractType, taskOptions, requestHash, validateSchema, type TaskOptions } from './a2a-contract.js';
import { selectedProjectFiles } from './project-selection.js';
import { ServiceResources } from './service-resources.js';
import {callerDeliveryPrompt} from './caller-delivery.js';
import {taskTreeUsage} from './task-usage.js';
import {projectCompletionProblem} from './project-delivery.js';
import {inspectInputBundles} from './input-bundles.js';
import {childQuestionSql,hasOpenQuestion,ownQuestionSql,taskDescendantSql} from './task-questions.js';

const S=TaskState;
const terminal=new Set([S.TASK_STATE_COMPLETED,S.TASK_STATE_FAILED,S.TASK_STATE_CANCELED,S.TASK_STATE_REJECTED]);
const settled=(task:Task)=>terminal.has(task.status!.state)||[S.TASK_STATE_INPUT_REQUIRED,S.TASK_STATE_AUTH_REQUIRED].includes(task.status!.state);
const states:Record<string,TaskState>={queued:S.TASK_STATE_SUBMITTED,running:S.TASK_STATE_WORKING,completed:S.TASK_STATE_COMPLETED,
  cancelled:S.TASK_STATE_CANCELED,failed:S.TASK_STATE_FAILED,blocked:S.TASK_STATE_FAILED,interrupted:S.TASK_STATE_FAILED,waiting:S.TASK_STATE_INPUT_REQUIRED};
// The schema compiler is shared by standalone CLI and service execution.
function validateRequestSchema(schema:Record<string,unknown>) {
  try { validateSchema(schema); }
  catch(error) { throw new RequestMalformedError((error as Error).message); }
}
function validateHistoryLength(length?:number){
  if(length!==undefined&&(!Number.isInteger(length)||length<0))throw new RequestMalformedError('historyLength 必须为非负整数');
}
const principal=(context:ServerCallContext)=>{
  const value=context.state.get('principal') as A2APrincipal|undefined;
  if(!value||context.tenant)throw new RequestMalformedError('本服务通过凭证确定账号，不支持 tenant 路由');
  return value;
};
const message=(id:string,contextId:string,text:string,metadata?:Record<string,unknown>)=>Message.fromJSON({
  messageId:id,contextId,role:'ROLE_AGENT',parts:[{text,mediaType:'text/plain'}],metadata,
});

import { followTask } from './a2a-updates.js';

@Injectable()
export class A2AService implements A2ARequestHandler, OnModuleDestroy {
  private shutdown=new AbortController();
  constructor(@Inject(Database) private db:Database, @Inject(TasksService) private tasks:TasksService,
    @Inject(FilesService) private files:FilesService, @Inject(Config) private config:Config,
    @Inject(A2AAuth) private auth:A2AAuth,@Inject(ServiceResources) private resources:ServiceResources) {}
  onModuleDestroy(){this.shutdown.abort();}
  // Scope the configured origin to this HTTP request, including async SSE iteration.
  // Never derive a destination for bearer-authenticated clients from an arbitrary Host.
  private readonly requestOrigin = new AsyncLocalStorage<string>();
  private readonly internalOrigin = process.env.A2A_INTERNAL_URL ? this.internalUrl(process.env.A2A_INTERNAL_URL) : undefined;
  private internalUrl(value:string) {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.href !== url.origin + '/')
      throw Error('A2A_INTERNAL_URL 需填写 HTTP 或 HTTPS 根地址');
    return url.origin;
  }
  withOrigin(origin:string, next:()=>void) {
    if (this.internalOrigin && origin.toLowerCase() === this.internalOrigin) return this.requestOrigin.run(this.internalOrigin, next);
    next();
  }
  get baseUrl(){return this.requestOrigin.getStore() || (process.env.A2A_PUBLIC_URL||`http://127.0.0.1:${this.config.port}`).replace(/\/+$/,'');}
  get uploadBytes(){return Math.max(1,Math.min(512,Number(process.env.A2A_MAX_FILE_MB)||128))*1024*1024;}
  async getAgentCard():Promise<AgentCard> {
    return AgentCard.fromJSON({name:'Zelos',description:'具备场景、Skill、工具和独立执行目录的云端任务服务',version:'1.0.0',
      supportedInterfaces:[{url:`${this.baseUrl}/api/a2a`,protocolBinding:'JSONRPC',protocolVersion:'1.0'}],
      capabilities:{streaming:true,pushNotifications:false,extendedAgentCard:false},
      defaultInputModes:['text/plain','application/json','application/pdf','image/png','image/jpeg','application/octet-stream'],
      defaultOutputModes:['text/plain','application/json','application/octet-stream'],
      securitySchemes:{serviceToken:{httpAuthSecurityScheme:{scheme:'Bearer'}}},securityRequirements:[{schemes:{serviceToken:{list:[]}}}],
      skills:[{id:'task',name:'云端任务',description:'通过 zelos.task.v1 选择场景、输入文件和输出 Schema；普通任务可按需委派，observation 用于结构化模型观察',tags:['agent','tools','multi-agent']},
        ...(coreImage() ? [] : [
          {id:'drawings',name:'图纸识别',description:'加载 extract-terminal-strip-drawings 同源 Skill，通过 RePDF/ReCAD MCP 查看原件、局部图和原生文字',tags:['pdf','cad','terminal-recognition']},
          {id:'digitize-drawings',name:'数字化图纸',description:'加载 digitize-drawing Skill，使用 Skill 随包提供的 XDTrace 工具和 Recad 生成 DXF、MCDESIGN 单 JSON 与核验成果',tags:['pdf','cad','xdtrace','mcdesign']},
        ])],
    });
  }
  async getAuthenticatedExtendedAgentCard():Promise<AgentCard>{throw new ExtendedAgentCardNotConfiguredError();}
  async createTaskPushNotificationConfig():Promise<never>{throw new PushNotificationNotSupportedError();}
  async getTaskPushNotificationConfig():Promise<never>{throw new PushNotificationNotSupportedError();}
  async listTaskPushNotificationConfigs():Promise<never>{throw new PushNotificationNotSupportedError();}
  async deleteTaskPushNotificationConfig():Promise<never>{throw new PushNotificationNotSupportedError();}

  async file(owner:string,id:string) {
    const row=await this.db.one(`SELECT f.id FROM files f WHERE f.id=$1 AND f.owner_id=$2 AND f.device_id IS NULL
      AND (EXISTS(SELECT 1 FROM a2a_uploads u WHERE u.file_id=f.id AND u.owner_id=$2)
        OR EXISTS(SELECT 1 FROM a2a_tasks a WHERE a.task_id=f.task_id AND a.owner_id=$2)
        OR EXISTS(SELECT 1 FROM tasks child JOIN tasks parent ON ${taskDescendantSql('child','parent')}
          JOIN a2a_tasks a ON a.task_id=parent.id AND a.owner_id=$2
          WHERE child.id=f.task_id AND child.owner_id=$2))`,[id,owner]);
    if(!row)throw new TaskNotFoundError('服务文件不存在');
    return this.files.get(owner,id);
  }
  async upload(owner:string,name:string,bytes:Buffer) {
    const file=await this.files.put(owner,name,bytes,{maxBytes:this.uploadBytes});
    try{await this.db.query('INSERT INTO a2a_uploads(file_id,owner_id) VALUES($1,$2)',[file.id,owner]);}
    catch(error){await this.files.remove(owner,file.id);throw error;}
    return {...file,url:this.fileUrl(file.id)};
  }
  private async linked(owner:string,id:string) {
    const row=await this.db.one('SELECT * FROM a2a_tasks WHERE task_id=$1 AND owner_id=$2',[id,owner]);
    if(!row)throw new TaskNotFoundError();return row;
  }
  async projectArchive(owner:string,id:string,signal?:AbortSignal){await this.linked(owner,id);return this.tasks.projectArchive(owner,id,signal);}
  async projectManifest(owner:string,id:string){await this.linked(owner,id);return this.tasks.projectManifest(owner,id);}
  async projectOutput(owner:string,id:string){await this.linked(owner,id);return this.tasks.projectOutput(owner,id);}
  async projectOutputDocument(owner:string,id:string,name:string,signal?:AbortSignal){await this.linked(owner,id);return this.tasks.projectOutputDocument(owner,id,name,signal);}
  private async duplicate(owner:string,id:string,hash:string) {
    const old=await this.db.one('SELECT * FROM a2a_messages WHERE owner_id=$1 AND message_id=$2',[owner,id]);
    if(old&&old.request_hash!==hash)throw new RequestMalformedError('messageId 已用于不同内容，请使用新 messageId');
    return old;
  }
  private async submit(params:SendMessageRequest, context:ServerCallContext):Promise<string> {
    const who=principal(context), incoming=params.message;
    validateHistoryLength(params.configuration?.historyLength);
    if(params.configuration?.taskPushNotificationConfig)throw new PushNotificationNotSupportedError();
    if(!incoming||incoming.role!==Role.ROLE_USER||!incoming.messageId||incoming.messageId.length>150||!incoming.parts.length||incoming.parts.length>120)
      throw new RequestMalformedError('需要 ROLE_USER、messageId 和消息内容');
    if(incoming.contextId.length>150||incoming.taskId.length>150||incoming.referenceTaskIds.length>20)throw new RequestMalformedError('任务关联参数无效');
    const hash=requestHash(Message.toJSON(incoming)), old=await this.duplicate(who.owner_id,incoming.messageId,hash);
    if(old)return old.task_id;
    const optionParts=incoming.parts.filter(p=>p.content?.$case==='data'&&p.content.value?.type===contractType);
    if(optionParts.length>1)throw new RequestMalformedError('每条消息只能包含一个 zelos.task.v1');
    const parsed=taskOptions.safeParse(optionParts[0]?.content?.value||{type:contractType});
    if(!parsed.success)throw new RequestMalformedError('zelos.task.v1 参数无效：'+parsed.error.issues.map(i=>`${i.path.join('.')}: ${i.message}`).join('; ').slice(0,600));
    const options=parsed.data;
    if(options.maxOutputTokens!==undefined&&options.executionMode!=='observation')
      throw new RequestMalformedError('maxOutputTokens 用于 observation 节点，其他模式沿模型配置');
    if(options.executionMode==='observation'&&(!options.resultSchema||options.scene||options.inputBundles?.length||options.projectDelivery||options.rerunProject))
      throw new RequestMalformedError('observation 模式需要 resultSchema，输入使用 fileIds 和 input');
    if(options.resultSchema)validateRequestSchema(options.resultSchema);
    if(options.projectDelivery){
      if(options.scene)throw new RequestMalformedError('调用方项目交付通过 resources 提供业务能力');
      validateRequestSchema(options.projectDelivery.resultSchema);
    }
    let prompt=incoming.parts.filter(p=>p.content?.$case==='text').map(p=>p.content!.value).join('\n\n');
    for(const part of incoming.parts){
      if(part.content?.$case==='data'&&!optionParts.includes(part))prompt+='\n输入数据：\n'+JSON.stringify(part.content.value);
      if(part.content?.$case==='raw')throw new RequestMalformedError('文件请先通过 multipart 上传，再传 url 或 fileIds');
      if(part.content?.$case==='url'){
        let url:URL;try{url=new URL(part.content.value);}catch{throw new RequestMalformedError('文件 URL 无效');}
        const match=/^\/api\/a2a\/files\/([0-9a-f-]{36})$/.exec(url.pathname);
        if(url.origin!==new URL(this.baseUrl).origin||!match||url.search||url.hash)throw new RequestMalformedError('仅接受本服务已上传文件的 URL');
        options.fileIds.push(match[1]);
      }
    }
    if(!prompt.trim()||prompt.length>256000)throw new RequestMalformedError('提示词不能为空且不能超过 256000 字符');
    if(incoming.taskId){
      const link=await this.linked(who.owner_id,incoming.taskId);
      if(incoming.contextId&&incoming.contextId!==link.context_id)throw new RequestMalformedError('contextId 与 taskId 不匹配');
      const current=await this.snapshot(who.owner_id,incoming.taskId);
      if(terminal.has(current.status!.state))throw new UnsupportedOperationError('任务已结束；请在同一 contextId 中创建新任务');
      if(!options.questionId)throw new RequestMalformedError('继续任务须提供当前 questionId；新工作请创建新 Task');
      const questionOwner=await this.db.one(`SELECT t.id FROM tasks t JOIN tasks root ON root.id=$2 WHERE t.owner_id=$1 AND (t.id=root.id OR ${taskDescendantSql('t','root')})
        AND (t.agent_state->'question'->>'id'=$3 OR EXISTS(SELECT 1 FROM events e WHERE e.task_id=t.id AND e.type='question_answer' AND e.data->>'questionId'=$3))`,[who.owner_id,incoming.taskId,options.questionId]);
      const answerTaskId=questionOwner?.id||incoming.taskId;
      if(!current.metadata?.questions?.some((question:any)=>question.id===options.questionId&&question.taskId===answerTaskId)){
        const answered=await this.db.one("SELECT data FROM events WHERE task_id=$1 AND type='question_answer' AND data->>'questionId'=$2",[answerTaskId,options.questionId]);
        if(!answered||answered.data.answer!==prompt)throw new RequestMalformedError('问题已变化或已用不同内容答复');
      }
      if(options.fileIds.length||optionParts.length&&Object.keys(optionParts[0].content!.value).some(k=>!['type','questionId'].includes(k)))
        throw new RequestMalformedError('回答等待问题仅接受文本和 questionId；改变输入文件或执行配置请新建任务');
      await this.tasks.answer(who.owner_id,answerTaskId,options.questionId,prompt,async tx=>{
        // Tasks.answer holds the account lock. Recheck membership and cancellation
        // here so a replaced child cannot resume between projection and acceptance.
        const eligible=(await tx.query(`SELECT t.id FROM tasks t JOIN tasks root ON root.id=$2
          WHERE t.id=$3 AND t.owner_id=$1 AND root.owner_id=$1 AND root.stop_requested_at IS NULL
          AND root.status IN ('queued','running','waiting','interrupted') AND t.stop_requested_at IS NULL
          AND (t.id=root.id OR ${taskDescendantSql('t','root')}
            AND NOT EXISTS(SELECT 1 FROM tasks r WHERE r.coordination_id=t.coordination_id AND r.subtask_spec->>'retryOf'=t.id))`,
          [who.owner_id,incoming.taskId,answerTaskId])).rows[0];
        if(!eligible)throw new RequestMalformedError('问题所属任务已结束或已替换，请刷新');
        await this.recordMessage(tx,who.owner_id,incoming.messageId,hash,incoming.taskId);
      });
      return incoming.taskId;
    }
    if(options.questionId)throw new RequestMalformedError('questionId 必须与 taskId 一起提供');
    let contextId=incoming.contextId;
    if(contextId&&!await this.db.one('SELECT task_id FROM a2a_tasks WHERE owner_id=$1 AND context_id=$2 LIMIT 1',[who.owner_id,contextId]))
      throw new TaskNotFoundError('contextId 不存在');
    if(options.rerunProject){
      const rawOptions=optionParts[0]?.content?.value||{};
      if(incoming.referenceTaskIds.length||options.fileIds.length||
        Object.keys(rawOptions).some(key=>!['type','executionMode','rerunProject','batchId','externalTaskId'].includes(key)))
        throw new RequestMalformedError('定向补跑继承原配置；不能同时改变附件、场景、模型或结果约定');
      const prior=await this.linked(who.owner_id,options.rerunProject.taskId);
      if(!await this.db.one('SELECT id FROM tasks WHERE id=$1 AND project_sources IS NOT NULL',[prior.task_id])||contextId&&contextId!==prior.context_id)throw new RequestMalformedError('补跑必须引用同一 contextId 的项目');
      const previous=await this.snapshot(who.owner_id,prior.task_id);
      if(!terminal.has(previous.status!.state))throw new RequestMalformedError('原项目尚未结束');
      const inherited={...prior.request,rerunProject:options.rerunProject,...(options.batchId?{batchId:options.batchId}:{}),...(options.externalTaskId?{externalTaskId:options.externalTaskId}:{})};
      if(inherited.resultSchema)prompt+=`\n\n交付约定：最终结构化 JSON 写入 ${inherited.resultFile} 并注册为成果，按以下 Schema 校验：\n${JSON.stringify(inherited.resultSchema)}`;
      if(inherited.projectDelivery)prompt+=callerDeliveryPrompt(inherited.projectDelivery);
      const task=await this.tasks.rerunProject(who.owner_id,prior.task_id,{sourceIds:options.rerunProject.sourceIds,
        prompt,idempotencyKey:'a2a:'+requestHash([who.owner_id,incoming.messageId])},{source:'a2a',permissionMode:who.permission_mode,created:async(tx,task)=>{
          await tx.query('INSERT INTO a2a_tasks(task_id,owner_id,credential_id,context_id,request) VALUES($1,$2,$3,$4,$5)',
            [task.id,who.owner_id,who.id,prior.context_id,JSON.stringify(inherited)]);
          await this.recordMessage(tx,who.owner_id,incoming.messageId,hash,task.id);
        }});
      return task.id;
    }
    for(const id of incoming.referenceTaskIds){
      const ref=await this.linked(who.owner_id,id);
      if(!contextId)contextId=ref.context_id;
      if(ref.context_id!==contextId)throw new RequestMalformedError('引用任务必须属于同一 contextId');
      const prior=await this.snapshot(who.owner_id,id);
      if(!terminal.has(prior.status!.state))throw new RequestMalformedError('引用任务仍未结束，请等待产物稳定后再提交');
      const task=await this.db.one('SELECT file_ids FROM tasks WHERE id=$1',[id]);
      options.fileIds.push(...(task.file_ids||[]));
      for(const artifact of prior.artifacts)for(const part of artifact.parts)if(part.metadata?.fileId)options.fileIds.push(part.metadata.fileId);
      prompt+=`\n\n关联任务 ${id} 的结果（作为参考材料）：\n${prior.status?.message?.parts.filter(p=>p.content?.$case==='text').map(p=>p.content!.value).join('\n')||''}`;
    }
    options.fileIds=[...new Set(options.fileIds)];
    if(options.fileIds.length>100)throw new RequestMalformedError('单个任务最多 100 个文件，请按关联组提交');
    for(const id of options.fileIds)await this.file(who.owner_id,id);
    if(options.inputBundles?.length){
      if(options.projectDelivery?.sources.some(source=>options.inputBundles!.some(bundle=>bundle.fileId===source.fileId)))throw new RequestMalformedError('输入包作为辅助资料登记，原件使用独立 fileId');
      try{await inspectInputBundles(this.files,who.owner_id,options.inputBundles,options.fileIds,context.state.get('signal') as AbortSignal|undefined);}
      catch(error){throw new RequestMalformedError('输入包校验失败：'+(error as Error).message.slice(0,600));}
    }
    for(const source of options.projectDelivery?.sources||[]){
      if(!options.fileIds.includes(source.fileId))throw new RequestMalformedError('调用方原件须包含在显式 fileIds 中');
      const file=await this.file(who.owner_id,source.fileId);
      if(file.content_hash!==source.sha256||Number(file.size)<1)throw new RequestMalformedError('调用方原件摘要或大小与已上传文件不一致');
    }
    if(options.input!==undefined)prompt+='\n\n业务输入：\n'+JSON.stringify(options.input);
    if(options.projectDelivery)prompt+=callerDeliveryPrompt(options.projectDelivery);
    if(options.resultSchema)prompt+=options.executionMode==='observation'
      ? `\n\n观察结果合同：直接回复符合以下 Schema 的完整 JSON；服务端负责校验并保存为 ${options.resultFile}。不确定项按合同表达。\n${JSON.stringify(options.resultSchema)}`
      : `\n\n交付约定：除证据文件外，将最终结构化 JSON 写入 ${options.resultFile} 并注册为成果；交付前按以下 JSON Schema 校验。不能确认的内容如实标记，不得虚构。\n${JSON.stringify(options.resultSchema)}`;
    if(prompt.length>256000)throw new RequestMalformedError('合并后的输入超过 256000 字符，请使用文件传递资料');
    contextId||=randomUUID();
    const resourceBinding=options.resources?await this.resources.select(who.owner_id,options.resources):undefined;
    const environment=resourceBinding?.metadata.execution;
    if(options.executionMode==='observation'&&environment?.kind==='workspace')throw new RequestMalformedError('observation 模式使用独立任务输入，请选择 isolated 资源');
    const task=await this.tasks.create(who.owner_id,{prompt,model:options.model,modelProfile:options.modelProfile,modelConfiguration:options.modelConfiguration,thinkingLevel:options.thinkingLevel,
      workspaceId:environment?.kind==='workspace'?environment.workspaceId:undefined,
      fileIds:options.fileIds,scene:options.scene,executionTarget:'cloud',permissionMode:who.permission_mode,
      idempotencyKey:'a2a:'+requestHash([who.owner_id,incoming.messageId]),
    },false,false,{source:'a2a',created:async(tx,task)=>{
      if(options.executionMode==='project'||options.projectDelivery)await tx.query('UPDATE tasks SET coordination_id=id WHERE id=$1',[task.id]);
      const duplicate=(await tx.query('SELECT * FROM a2a_messages WHERE owner_id=$1 AND message_id=$2',[who.owner_id,incoming.messageId])).rows[0];
      if(duplicate){if(duplicate.request_hash!==hash)throw new RequestMalformedError('messageId 已用于不同内容');return;}
      if(resourceBinding)await this.resources.bind(tx,who.owner_id,task.id,resourceBinding);
      await tx.query('INSERT INTO a2a_tasks(task_id,owner_id,credential_id,context_id,request) VALUES($1,$2,$3,$4,$5)',
        [task.id,who.owner_id,who.id,contextId,JSON.stringify(options)]);
      await tx.query('INSERT INTO a2a_messages(owner_id,message_id,request_hash,task_id) VALUES($1,$2,$3,$4)',[who.owner_id,incoming.messageId,hash,task.id]);
    }});
    return task.id;
  }
  private async recordMessage(tx:Sql,owner:string,id:string,hash:string,taskId:string){
      const old=(await tx.query('SELECT request_hash,task_id FROM a2a_messages WHERE owner_id=$1 AND message_id=$2',[owner,id])).rows[0];
      if(old){if(old.request_hash!==hash||old.task_id!==taskId)throw new RequestMalformedError('messageId 已用于不同内容');return;}
      await tx.query('INSERT INTO a2a_messages(owner_id,message_id,request_hash,task_id) VALUES($1,$2,$3,$4)',[owner,id,hash,taskId]);
  }
  private history(task:Task,length?:number){
    return {...task,history:length===0?[]:task.history.slice(-Math.min(length??100,100))};
  }
  private fileUrl(id:string){return `${this.baseUrl}/api/a2a/files/${id}`;}
  private projectUrls(id:string){
    const manifestUrl=`${this.baseUrl}/api/a2a/tasks/${id}/project-output`;
    return {manifestUrl,archiveUrl:manifestUrl+'/archive.zip'};
  }
  // The persisted task owns the file identities. The serving instance owns the URLs.
  private restoredSnapshot(snapshot:unknown){
    const task=Task.fromJSON(snapshot);
    for(const artifact of task.artifacts)for(const part of artifact.parts){
      if(part.content?.$case==='url'&&part.metadata?.fileId===artifact.artifactId)
        part.content.value=this.fileUrl(artifact.artifactId);
    }
    const output=task.metadata?.projectOutput;
    task.metadata={...task.metadata,activity:this.activityLink(task.id),
      ...(output?{projectOutput:{...output,...this.projectUrls(task.id)}}:{})};
    return task;
  }
  private async snapshot(owner:string,id:string):Promise<Task> {
    const link=await this.linked(owner,id);
    if(link.final_snapshot)return this.restoredSnapshot(link.final_snapshot);
    const row=await this.db.one('SELECT * FROM tasks WHERE id=$1 AND owner_id=$2',[id,owner]);
    if(!row)throw new TaskNotFoundError();
    const children=await this.db.rows(`SELECT id,parent_task_id,title,status,error,model,model_provider,thinking_level,agent_state,created,updated,project_delivery,execution_epoch,stop_requested_at,
      subtask_spec->>'sourceId' AS source_id,
      subtask_spec->>'retryOf' AS retry_of,
      (SELECT r.id FROM tasks r WHERE r.coordination_id=tasks.coordination_id AND r.subtask_spec->>'retryOf'=tasks.id) AS superseded_by
      FROM tasks WHERE EXISTS(SELECT 1 FROM tasks root WHERE root.id=$1 AND ${taskDescendantSql('tasks','root')}) ORDER BY created,subtask_index`,[id]);
    const questions=!row.stop_requested_at&&['queued','running','waiting','interrupted'].includes(row.status)?[row,...children]
      .filter(task=>!task.superseded_by&&hasOpenQuestion(task))
      .map(task=>{const question=task.agent_state.question;return {id:question.id,taskId:task.id,taskTitle:task.title,
        sourceId:task.source_id||undefined,kind:question.kind,title:question.title,options:question.options};}):[];
    const question=questions[0];
    let state=question?S.TASK_STATE_INPUT_REQUIRED:states[row.status]||S.TASK_STATE_FAILED;
    if(row.status==='blocked'&&row.agent_state?.publicationPending)state=S.TASK_STATE_WORKING;
    if(row.status==='waiting'&&(row.stop_requested_at||row.agent_state?.phase==='coordinating')&&!question)state=S.TASK_STATE_WORKING;
    const options=link.request as TaskOptions;
    const allRows=await this.db.rows("SELECT id,task_id,name,mime,size,content_hash,version,relative_path FROM files WHERE task_id=ANY($1::text[]) AND kind='artifact' AND device_id IS NULL ORDER BY created,version",[[id,...children.filter(child=>!child.superseded_by&&child.status==='completed').map(child=>child.id)]]);
    const rows=row.project_sources?[...allRows.filter(file=>file.task_id===id),...(await selectedProjectFiles(this.db,row)).filter(file=>!file.device_id)]:allRows;
    const progress=await this.db.one(`SELECT id,type,data->>'name' AS tool,data->>'label' AS label,created
      FROM events WHERE task_id=$1 AND type IN ('tool_start','tool_end') ORDER BY id DESC LIMIT 1`,[id]);
    const artifacts=rows.map(file=>Artifact.fromJSON({artifactId:file.id,name:file.name,parts:[{
      url:this.fileUrl(file.id),filename:file.name,mediaType:file.mime||'application/octet-stream',
      metadata:{fileId:file.id,sourceTaskId:file.task_id,relativePath:file.relative_path,sha256:file.content_hash,size:Number(file.size),version:file.version},
    }]}));
    const publishedSummary=row.status==='completed'&&row.agent_state?.checks?.some((check:any)=>check.scope==='project_output'&&check.passed)?row.agent_state.summary:undefined;
    let summary=row.agent_state?.publicationPending?'正在发布项目成果':question?.title||row.error||publishedSummary||row.output||'';
    let validation:Record<string,unknown>|undefined;
    if(state===S.TASK_STATE_COMPLETED&&options.projectDelivery){
      const problem=await projectCompletionProblem(this.db,id);
      if(problem){state=S.TASK_STATE_FAILED;summary=problem;validation={passed:false,error:problem};}
    }
    if(state===S.TASK_STATE_COMPLETED&&options.resultSchema){
      const file=rows.filter(f=>f.task_id===id&&f.name===options.resultFile).at(-1);
      // Only a delivery contract failure belongs in the immutable final snapshot.
      // A failed storage read leaves validation pending for the next request.
      const bytes=file&&Number(file.size)<=this.uploadBytes?await this.files.bytes(owner,file.id):undefined;
      try{
        if(!file)throw Error(`未交付 ${options.resultFile}`);
        if(!bytes)throw Error('结构化结果超过服务文件大小限制');
        const data=JSON.parse(bytes.toString('utf8'));
        const validate=validateSchema(options.resultSchema);
        if(!validate(data))throw Error('JSON Schema 校验失败：'+JSON.stringify(validate.errors).slice(0,1200));
        artifacts.push(Artifact.fromJSON({artifactId:'structured-result',name:'structured-result',parts:[{data,mediaType:'application/json'}]}));
        validation={passed:true,fileId:file.id};
      }catch(error){state=S.TASK_STATE_FAILED;summary=(error as Error).message;validation={passed:false,error:summary};}
    }
    const binding=await this.db.one('SELECT metadata FROM task_model_bindings WHERE task_id=$1 AND owner_id=$2',[id,owner]);
    const resourceBinding=await this.db.one('SELECT metadata FROM task_resource_bindings WHERE task_id=$1 AND owner_id=$2',[id,owner]);
    const messages=await this.db.rows('SELECT id,role,content FROM messages WHERE task_id=$1 ORDER BY created DESC,id DESC LIMIT 100',[id]);
    const task:Task={id,contextId:link.context_id,status:{state,timestamp:new Date(row.updated).toISOString(),
      message:summary?{...message(`${id}:${row.status}`,link.context_id,summary,question?{question}:undefined),taskId:id}:undefined},
      artifacts,history:messages.reverse().map(m=>({...message(m.id,link.context_id,m.content),taskId:id,role:m.role==='user'?Role.ROLE_USER:Role.ROLE_AGENT})),
      metadata:{contract:contractType,activity:this.activityLink(id),questions,batchId:options.batchId,externalTaskId:options.externalTaskId,phase:row.agent_state?.phase,
        ...(terminal.has(state)?{usage:await taskTreeUsage(this.db,owner,id)}:{}),
        ...(binding?{modelConfiguration:{...binding.metadata,model:row.model,provider:row.model_provider,thinkingLevel:row.thinking_level}}:{}),
        ...(resourceBinding?{resourceConfiguration:resourceBinding.metadata}:{}),
        executionMode:options.executionMode||'single',projectRunId:row.coordination_id||undefined,
        ...(row.project_delivery?{projectDelivery:row.project_delivery}:{}),
        ...(row.project_sources?{projectOutput:{schemaVersion:'zelos.project-output.v1',manifestPath:`deliverables/${id}/manifest.json`,
          ...this.projectUrls(id)}}:{}),
        ...(row.project_run?{projectRun:{previousTaskId:row.project_run.previousTaskId,rootTaskId:row.project_run.rootTaskId,selectedSourceIds:row.project_run.selectedSourceIds}}:{}),
        ...(children.length?{children:children.map(child=>({taskId:child.id,parentTaskId:child.parent_task_id,title:child.title,status:child.status,model:child.model,provider:child.model_provider,thinkingLevel:child.thinking_level,phase:child.agent_state?.phase,error:child.error,retryOf:child.retry_of||undefined,supersededBy:child.superseded_by||undefined,checks:child.agent_state?.checks||[]}))}:{}),
        ...(progress?{progress:{eventId:String(progress.id),type:progress.type,tool:progress.tool,label:progress.label,at:new Date(progress.created).toISOString()}}:{}),
        ...(row.agent_state?.observationOptions?{observationOptions:row.agent_state.observationOptions}:{}),
        ...(options.executionMode==='observation'&&row.agent_state?.responseIncomplete
          ?{failure:{code:'model_output_truncated',requestOptions:{maxOutputTokens:options.maxOutputTokens??'configured'}}}
          :row.agent_state?.observationFailure?{failure:row.agent_state.observationFailure}:{}),
        ...(validation?{validation}:{}),...(row.status==='interrupted'?{interrupted:true,retry:'new-task'}:{})},
    };
    if(terminal.has(state)){
      // Host publication can resolve a blocked project after its first terminal
      // snapshot. A projection started before that transaction must not restore
      // the obsolete cache after the host invalidates it.
      const saved=await this.db.one(`UPDATE a2a_tasks SET final_snapshot=COALESCE(final_snapshot,$2::jsonb) WHERE task_id=$1
        AND EXISTS(SELECT 1 FROM tasks t WHERE t.id=$1 AND t.status=$3 AND t.project_delivery IS NOT DISTINCT FROM $4::jsonb) RETURNING final_snapshot`,
        [id,JSON.stringify(Task.toJSON(task)),row.status,row.project_delivery==null?null:JSON.stringify(row.project_delivery)]);
      if(!saved)return this.snapshot(owner,id);
      return this.restoredSnapshot(saved.final_snapshot);
    }
    return task;
  }
  private activityLink(id:string){return {schemaVersion:'zelos.task-activity.v1',url:`/api/a2a/tasks/${id}/activity`};}
  runtime(owner:string){return this.tasks.serviceRuntime(owner);}
  async getTask(params:GetTaskRequest,context:ServerCallContext){
    validateHistoryLength(params.historyLength);
    return this.history(await this.snapshot(principal(context).owner_id,params.id),params.historyLength);
  }
  async sendMessage(params:SendMessageRequest,context:ServerCallContext):Promise<Task>{
    const id=await this.submit(params,context);
    if(params.configuration?.returnImmediately)return this.getTask({id,tenant:'',historyLength:params.configuration.historyLength},context);
    let latest:Task|undefined;
    for await(const event of this.watch(id,context))if(event.payload?.$case==='task')latest=event.payload.value;
    if(!latest||!settled(latest))throw new UnsupportedOperationError('等待已中断，任务已保留，请使用 GetTask 查询');
    return this.history(latest,params.configuration?.historyLength);
  }
  async *sendMessageStream(params:SendMessageRequest,context:ServerCallContext):AsyncGenerator<StreamResponse>{
    const id=await this.submit(params,context);
    yield* this.stream(id,context,params.configuration?.historyLength);
  }
  async *resubscribe(params:SubscribeToTaskRequest,context:ServerCallContext):AsyncGenerator<StreamResponse>{
    const task=await this.snapshot(principal(context).owner_id,params.id);
    if(terminal.has(task.status!.state))throw new UnsupportedOperationError('任务已结束，请使用 GetTask 获取结果');
    yield* this.stream(params.id,context);
  }
  private async *stream(id:string,context:ServerCallContext,length?:number):AsyncGenerator<StreamResponse>{
    let first=true;const artifacts=new Map<string,string>();
    for await(const event of this.watch(id,context,length)){
      if(event.payload?.$case!=='task')continue;
      const task=event.payload.value;
      if(first){yield event;first=false;for(const artifact of task.artifacts)artifacts.set(artifact.artifactId,requestHash(artifact));continue;}
      for(const artifact of task.artifacts){
        const hash=requestHash(artifact);if(artifacts.get(artifact.artifactId)===hash)continue;artifacts.set(artifact.artifactId,hash);
        yield {payload:{$case:'artifactUpdate',value:{taskId:id,contextId:task.contextId,artifact,append:false,lastChunk:true,metadata:undefined}}};
      }
      yield {payload:{$case:'statusUpdate',value:{taskId:id,contextId:task.contextId,status:task.status,metadata:task.metadata}}};
    }
  }
  private async *watch(id:string,context:ServerCallContext,length?:number):AsyncGenerator<StreamResponse>{
    const who=principal(context), signal=context.state.get('signal') as AbortSignal|undefined;
    let previous='', first=true;
    const updates=followTask(id,signal?AbortSignal.any([signal,this.shutdown.signal]):this.shutdown.signal);
    try{
    while(!signal?.aborted&&!this.shutdown.signal.aborted){
      if(!await this.auth.active(who.id))throw new UnsupportedOperationError('服务凭证已撤销');
      const task=this.history(await this.snapshot(who.owner_id,id),length), fingerprint=requestHash(Task.toJSON(task));
      if(first||fingerprint!==previous){
        // Full snapshots are used internally; stream() converts subsequent
        // snapshots into status/artifact events below without replaying LLM tokens.
        yield {payload:{$case:'task',value:task}};previous=fingerprint;first=false;
      }
      if(settled(task))return;
      await updates.next();
    }
    }finally{updates.close();}
    if(!first)return;
    throw new UnsupportedOperationError('订阅已中断；可查询原任务');
  }
  async cancelTask(params:CancelTaskRequest,context:ServerCallContext):Promise<Task>{
    const owner=principal(context).owner_id, current=await this.snapshot(owner,params.id);
    if(current.status!.state===S.TASK_STATE_CANCELED)return current;
    if(terminal.has(current.status!.state))throw new TaskNotCancelableError();
    await this.tasks.cancel(owner,params.id);
    // A permission question may still exist until the aborted tool unwinds.
    // Do not mistake that interrupted state for cancellation completion.
    const signal=context.state.get('signal') as AbortSignal|undefined;
    while(!signal?.aborted&&!this.shutdown.signal.aborted){
      const task=await this.snapshot(owner,params.id);if(terminal.has(task.status!.state))return task;
      await delay(100,undefined,{signal:signal?AbortSignal.any([signal,this.shutdown.signal]):this.shutdown.signal}).catch(()=>{});
    }
    throw new UnsupportedOperationError('取消请求已记录，请查询任务最终状态');
  }
  async listTasks(params:ListTasksRequest,context:ServerCallContext):Promise<ListTasksResponse>{
    const owner=principal(context).owner_id,size=params.pageSize??50;
    validateHistoryLength(params.historyLength);
    if(![0,1,2,3,4,5,6,7,8].includes(params.status))throw new RequestMalformedError('status 无效');
    if(!Number.isInteger(size)||size<1||size>100)throw new RequestMalformedError('pageSize 为 1–100');
    let offset=0;
    if(params.pageToken){try{offset=JSON.parse(Buffer.from(params.pageToken,'base64url').toString()).offset;}catch{throw new RequestMalformedError('pageToken 无效');}}
    if(!Number.isSafeInteger(offset)||offset<0)throw new RequestMalformedError('pageToken 无效');
    if(params.statusTimestampAfter&&!Number.isFinite(Date.parse(params.statusTimestampAfter)))throw new RequestMalformedError('时间格式无效');
    const selection=`a.owner_id=$1 AND ($2='' OR a.context_id=$2) AND ($3::timestamptz IS NULL OR t.updated >= $3::timestamptz)`;
    const filter=[owner,params.contextId,params.statusTimestampAfter||null];
    // Only completed executions can change state after delivery validation.
    if(params.status===S.TASK_STATE_COMPLETED||params.status===S.TASK_STATE_FAILED){
      const pending=await this.db.rows(`SELECT a.task_id FROM a2a_tasks a JOIN tasks t ON t.id=a.task_id
        WHERE ${selection} AND a.final_snapshot IS NULL AND t.status='completed'`,filter);
      for(const link of pending)await this.snapshot(owner,link.task_id);
    }
    const projected=`COALESCE(a.final_snapshot->'status'->>'state',CASE
      WHEN t.stop_requested_at IS NULL AND t.status IN ('queued','running','waiting','interrupted') AND ((${ownQuestionSql})
        OR ${childQuestionSql}) THEN 'TASK_STATE_INPUT_REQUIRED'
      WHEN t.status='blocked' AND t.agent_state->>'publicationPending'='true' THEN 'TASK_STATE_WORKING'
      WHEN t.status='waiting' AND (t.stop_requested_at IS NOT NULL OR t.agent_state->>'phase'='coordinating') THEN 'TASK_STATE_WORKING'
      WHEN t.status='queued' THEN 'TASK_STATE_SUBMITTED' WHEN t.status='running' THEN 'TASK_STATE_WORKING'
      WHEN t.status='completed' THEN 'TASK_STATE_COMPLETED' WHEN t.status='cancelled' THEN 'TASK_STATE_CANCELED'
      WHEN t.status='waiting' THEN 'TASK_STATE_INPUT_REQUIRED' ELSE 'TASK_STATE_FAILED' END)`;
    const where=`${selection} AND ($4='' OR ${projected}=$4)`;
    const values=[...filter,params.status?taskStateToJSON(params.status):''];
    const total=Number((await this.db.one(`SELECT count(*) AS n FROM a2a_tasks a JOIN tasks t ON t.id=a.task_id WHERE ${where}`,values)).n);
    const links=await this.db.rows(`SELECT a.task_id FROM a2a_tasks a JOIN tasks t ON t.id=a.task_id WHERE ${where}
      ORDER BY t.updated DESC,a.task_id LIMIT $5 OFFSET $6`,[...values,size,offset]);
    const tasks:Task[]=[];
    for(const link of links){
      const task=this.history(await this.snapshot(owner,link.task_id),params.historyLength);
      // A live task can change state between the page query and its projection.
      if(params.status&&task.status!.state!==params.status)continue;
      tasks.push({...task,artifacts:params.includeArtifacts?task.artifacts:[]});
    }
    return {tasks,pageSize:size,totalSize:total,nextPageToken:offset+size<total?Buffer.from(JSON.stringify({offset:offset+size})).toString('base64url'):''};
  }
}
