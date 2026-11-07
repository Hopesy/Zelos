import { storage } from './storage.js';
import { copyTaskModelBinding } from './model-profiles.js';
import { copyTaskResourceBinding } from './service-resources.js';
import { Inject,Injectable,type OnApplicationBootstrap } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {storedThinkingLevel} from './session-model.js';
import { open,mkdir,lstat } from './guarded-fs.mjs';
import {resolve} from 'node:path';
import {SessionManager,type AgentSession} from '@earendil-works/pi-coding-agent';
import { Database,type Sql } from './database.js';
import { Config } from './config.js';
import { ModelsService } from './models.js';
import { modelSecrets,redactModelSecrets } from './model-headers.js';
import { conversationSnapshot } from './conversation-tree.js';
import { navigationPresentation } from './conversation-presentation.js';
import { requireContextIdle } from './agent-context-state.js';
import { pendingInputSql } from './agent-input-state.js';
import {taskWorkspaceRoot} from './workspace-catalog.js';
import {requireActiveWorkspace} from './workspace-lifecycle.js';
import type {Replacement,ReplacementHost} from './extension-session-replacement.js';

type Navigation={id:string;kind:'tree';targetId:string;status:'running'|'completed'|'cancelled'|'failed'|'interrupted';error?:string;anchorId?:string;startedAt:string;finishedAt?:string};

/** Commands operate on their leased SDK session. Persist the native position
 * before publishing its desktop projection, and reconcile that commit window
 * on restart without invoking an extension or model again. */
@Injectable()
export class ExtensionSessionActions implements OnApplicationBootstrap {
  constructor(@Inject(Database) private db:Database,@Inject(Config) private config:Config,@Inject(ModelsService) private models:ModelsService){}
  async replace(source:any,session:AgentSession,request:Replacement,signal:AbortSignal,secrets:string[],execute:ReplacementHost,
    release:(reason:'new'|'fork'|'resume',path?:string)=>Promise<void>){
    await session.waitForIdle();signal.throwIfAborted();
    if(request.kind==='resume'&&request.path===session.sessionFile){await request.options?.withSession?.(session.createReplacedSessionContext());return {cancelled:false};}
    if(source.assistant_id)throw Error('助手任务需要保持原会话；其他工作请通过主对话安排独立任务');
    if(request.kind!=='resume'&&!source.workspace_id)throw Error('请先将旧会话关联到工作空间，再从插件创建会话');
    let leaf:string|null|undefined,selectedText:string|undefined;
    if(request.kind==='fork'){
      const entry=session.sessionManager.getEntry(request.entryId);
      if(!entry)throw Error('分支节点不存在');
      if(request.options?.position==='at')leaf=entry.id;
      else{
        if(entry.type!=='message'||entry.message.role!=='user')throw Error('before 分支需要选择用户消息');
        leaf=entry.parentId;selectedText=typeof entry.message.content==='string'?entry.message.content:entry.message.content.filter(part=>part.type==='text').map(part=>part.text).join('\n');
      }
    }
    if(request.kind==='new'&&request.options?.parentSession&&!(await this.db.one('SELECT id FROM tasks WHERE owner_id=$1 AND session_path=$2',[source.owner_id,request.options.parentSession])))throw Error('父会话不属于当前账号');
    const before=request.kind==='fork'?await session.extensionRunner.emit({type:'session_before_fork',entryId:request.entryId,position:request.options?.position||'before'})
      :await session.extensionRunner.emit({type:'session_before_switch',reason:request.kind,targetSessionFile:request.kind==='resume'?request.path:undefined});
    if(before?.cancel)return {cancelled:true};
    const target=await this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[source.owner_id]);await requireContextIdle(tx,source.id);signal.throwIfAborted();
      if((await tx.query(pendingInputSql,[source.id])).rows.length)throw Error('还有未交付的输入，不能切换会话');
      if(request.kind==='resume'){
        const row=(await tx.query('SELECT * FROM tasks WHERE owner_id=$1 AND session_path=$2 FOR UPDATE',[source.owner_id,request.path])).rows[0];
        if(!row||row.archived_at)throw Error('会话不存在或已归档');
        if(row.assistant_id)throw Error('请从云端助手或任务详情打开该会话，插件不能替换助手的执行身份');
        await requireContextIdle(tx,row.id);await requireActiveWorkspace(tx,row.owner_id,row.workspace_id);
        if(['queued','running'].includes(row.status)||row.status==='waiting'&&request.options?.withSession)throw Error('目标会话仍在执行或等待答复');
        if((await tx.query(pendingInputSql,[row.id])).rows.length)throw Error('目标会话还有未交付输入');
        if(row.workspace_id&&(await tx.query("SELECT id FROM tasks WHERE workspace_id=$1 AND status='running' AND id<>$2 AND id<>$3 LIMIT 1",[row.workspace_id,row.id,source.id])).rows.length)throw Error('目标工作空间仍有其他任务运行');
        await tx.query("UPDATE tasks SET status='running',updated=now() WHERE id=$1",[row.id]);return {...row,preserve:row,agent_state:{}};
      }
      await requireActiveWorkspace(tx,source.owner_id,source.workspace_id);
      const row=(await tx.query(`INSERT INTO tasks(id,owner_id,project_id,workspace_id,title,prompt,status,permission_mode,model,thinking_level,model_provider,model_catalog,scene_context)
        VALUES($1,$2,$3,$4,$5,'','running',$6,$7,$8,$9,(SELECT model_catalog FROM tasks WHERE id=$10),$11) RETURNING *`,[randomUUID(),source.owner_id,source.project_id,source.workspace_id,request.kind==='fork'?source.title+' · 分支':'新会话',source.permission_mode,source.model,source.thinking_level,source.model_provider||null,source.id,request.kind==='fork'&&source.scene_context?JSON.stringify(source.scene_context):null])).rows[0];
      await copyTaskModelBinding(tx,source.owner_id,source.id,row.id);
      await copyTaskResourceBinding(tx,source.owner_id,source.id,row.id);
      await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'extension_session_created',$2)",[row.id,JSON.stringify({sourceId:source.id,kind:request.kind})]);return row;
    });
    let entered=false;
    try{
      const directory=storage.session(this.config.dataDir,target),cwd=taskWorkspaceRoot(this.config.dataDir,target);await mkdir(directory,{recursive:true});await mkdir(cwd,{recursive:true});
      let manager:SessionManager;
      if(request.kind==='resume'){
        const snapshot=await conversationSnapshot(this.config.dataDir,target);if(!snapshot)throw Error('会话记录缺失');
        manager=SessionManager.open(snapshot.path,directory,cwd);
      }else if(request.kind==='fork'&&leaf){
        if(!session.sessionFile||!await lstat(session.sessionFile).catch(()=>null))throw Error('原会话尚未保存，不能创建分支');
        manager=SessionManager.open(session.sessionFile,directory,cwd);if(!manager.createBranchedSession(leaf))throw Error('创建原生分支失败');
      }else{
        manager=SessionManager.create(cwd,directory);const parent=request.kind==='fork'?session.sessionFile:request.options?.parentSession;
        if(parent)manager.newSession({parentSession:parent});
      }
      const path=manager.getSessionFile()!;
      await release(request.kind,path);signal.throwIfAborted();
      if(request.kind==='new'&&request.options?.setup)await request.options.setup(manager);
      // Pi delays empty-session writes. Persist its actual header and reopen so
      // a blank replacement is recoverable and future appends do not use wx.
      if(!await lstat(path).catch(()=>null)){const handle=await open(path,'wx',0o600);try{await handle.writeFile([manager.getHeader(),...manager.getEntries()].map(entry=>JSON.stringify(entry)).join('\n')+'\n');await handle.sync();}finally{await handle.close();}manager=SessionManager.open(path,directory,cwd);}
      target.session_path=path;
      await this.db.transaction(async tx=>{
        await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[source.owner_id]);
        await tx.query('UPDATE tasks SET session_path=$2 WHERE id=$1',[target.id,path]);
        if(request.kind!=='resume'&&manager.getEntries().length){
          const view=navigationPresentation(target.id,manager,[],[],manager.getLeafId()||'',secrets),viewId=randomUUID();
          await tx.query('INSERT INTO conversation_views(id,task_id,anchor_id,cutoff,messages,events,draft) VALUES($1,$2,$3,$4,$5,$6,$7)',[viewId,target.id,manager.getLeafId(),view.cutoff,JSON.stringify(view.messages),JSON.stringify(view.events),JSON.stringify(view.draft)]);
          await tx.query('UPDATE tasks SET conversation_view_id=$2 WHERE id=$1',[target.id,viewId]);target.conversation_view_id=viewId;
        }
        await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'extension_session_switch',$2)",[source.id,JSON.stringify({taskId:target.id,kind:request.kind,title:target.title})]);
      });
      entered=true;
      await execute(target,{manager,event:{type:'session_start',reason:request.kind,previousSessionFile:session.sessionFile},preserve:target.preserve,
        run:async ctx=>{if(selectedText)ctx.ui.setEditorText(selectedText);await request.options?.withSession?.(ctx);}});
      return {cancelled:false};
    }catch(error){
      if(!entered&&target.preserve)await this.db.query('UPDATE tasks SET status=$2,error=$3,updated=now() WHERE id=$1 AND status=\'running\'',[target.id,target.preserve.status,target.preserve.error]);
      else await this.db.query("UPDATE tasks SET status='failed',error=$2,updated=now() WHERE id=$1 AND status='running'",[target.id,redactModelSecrets((error as Error).message,secrets).slice(0,1200)]);throw error;
    }
  }
  private async save(sql:Sql,id:string,value:Navigation){
    await sql.query('UPDATE tasks SET extension_operation=$2,updated=now() WHERE id=$1',[id,JSON.stringify(value)]);
    await sql.query("INSERT INTO events(task_id,type,data) VALUES($1,'extension_session_action',$2)",[id,JSON.stringify(value)]);
  }
  private async present(task:any,manager:SessionManager,operation:Navigation,secrets:string[]){
    await this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[task.owner_id]);
      const row=(await tx.query('SELECT extension_operation FROM tasks WHERE id=$1',[task.id])).rows[0];
      if(row?.extension_operation?.id!==operation.id)throw Error('插件会话操作已变化');
      const messages=(await tx.query('SELECT id,role,content,created FROM messages WHERE task_id=$1 ORDER BY created,id',[task.id])).rows;
      const events=(await tx.query('SELECT id,type,data,created FROM events WHERE task_id=$1 ORDER BY id',[task.id])).rows;
      const view=navigationPresentation(task.id,manager,messages,events,operation.targetId,secrets);
      await tx.query(`INSERT INTO conversation_views(id,task_id,anchor_id,cutoff,messages,events,draft) VALUES($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT(id) DO UPDATE SET anchor_id=EXCLUDED.anchor_id,cutoff=EXCLUDED.cutoff,messages=EXCLUDED.messages,events=EXCLUDED.events,draft=EXCLUDED.draft`,
        [operation.id,task.id,operation.anchorId||manager.getLeafId(),view.cutoff,JSON.stringify(view.messages),JSON.stringify(view.events),JSON.stringify(view.draft)]);
      await tx.query("UPDATE tasks SET conversation_view_id=$2,file_ids='[]' WHERE id=$1",[task.id,operation.id]);
      await this.save(tx,task.id,operation);
    });
  }
  async navigate(task:any,session:AgentSession,targetId:string,options:Parameters<AgentSession['navigateTree']>[1],signal:AbortSignal,secrets:string[],flush:()=>Promise<void>){
    await session.waitForIdle();signal.throwIfAborted();await flush();
    if(!session.sessionManager.getEntry(targetId))throw Error('会话节点不存在');
    const operation:Navigation={id:randomUUID(),kind:'tree',targetId,status:'running',startedAt:new Date().toISOString()};
    await this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[task.owner_id]);
      await requireContextIdle(tx,task.id);
      if((await tx.query(pendingInputSql,[task.id])).rows.length)throw Error('还有未交付的输入，请先处理或撤回后再切换节点');
      const current=(await tx.query('SELECT status,session_path FROM tasks WHERE id=$1',[task.id])).rows[0];
      if(current?.status!=='running'||current.session_path!==session.sessionFile)throw Error('会话执行状态已变化');
      await this.save(tx,task.id,operation);
    });
    const previousLeaf=session.sessionManager.getLeafId();
    const abort=()=>session.abortBranchSummary();signal.addEventListener('abort',abort,{once:true});
    try{
      const result=await session.navigateTree(targetId,options);
      await flush();
      if(result.cancelled){operation.status='cancelled';operation.finishedAt=new Date().toISOString();await this.save(this.db,task.id,operation);return result;}
      operation.anchorId=session.sessionManager.appendCustomEntry('zelos:extension-position',{operationId:operation.id,targetId});
      const handle=await open(session.sessionFile!,'r+');try{await handle.sync();}finally{await handle.close();}
      operation.status='completed';operation.finishedAt=new Date().toISOString();
      await this.present(task,session.sessionManager,operation,secrets);
      signal.throwIfAborted();
      return {cancelled:false};
    }catch(error){
      // A marker means native navigation already committed. Leave the durable
      // running operation for recovery if its desktop acknowledgement failed.
      if(!operation.anchorId){
        operation.status=signal.aborted?'cancelled':'failed';operation.finishedAt=new Date().toISOString();operation.error=redactModelSecrets((error as Error).message,secrets).slice(0,1200);
        // A hook can fail after Pi has already changed the branch. Publish the
        // saved native position even on failure; a failed acknowledgement is
        // left running for the same startup reconciliation as a normal commit.
        if(previousLeaf!==session.sessionManager.getLeafId())await this.present(task,session.sessionManager,operation,secrets);
        else await this.save(this.db,task.id,operation);
      }
      throw error;
    }finally{signal.removeEventListener('abort',abort);}
  }
  async onApplicationBootstrap(){
    for(const task of await this.db.rows("SELECT * FROM tasks WHERE extension_operation->>'status'='running'")){
      if(task.extension_operation.kind==='model'){
        const snapshot=await conversationSnapshot(this.config.dataDir,task),choice=snapshot?.manager.buildSessionContext();
        await this.db.query("UPDATE tasks SET model=COALESCE($2,model),model_provider=COALESCE($3,model_provider),thinking_level=COALESCE($4,thinking_level),extension_operation='{}' WHERE id=$1",[task.id,choice?.model?.modelId,choice?.model?.provider,storedThinkingLevel(choice?.thinkingLevel,task.thinking_level)]);continue;
      }
      const operation:Navigation={...task.extension_operation,finishedAt:new Date().toISOString()};
      try{
        const snapshot=await conversationSnapshot(this.config.dataDir,task);
        if(!snapshot)throw Error('缺少原生会话');
        const marker=snapshot.manager.getEntries().find(entry=>entry.type==='custom'&&entry.customType==='zelos:extension-position'&&(entry.data as any)?.operationId===operation.id);
        operation.anchorId=marker?.id;operation.status=marker?'completed':'interrupted';
        if(!marker)operation.error='插件会话操作中断，已显示实际保存的上下文；未自动重试';
        await this.present(task,snapshot.manager,operation,modelSecrets(await this.models.resolveTask(task.owner_id,task.id)));
      }catch{operation.status='interrupted';operation.error='插件会话操作恢复失败，请核对原生会话记录';await this.save(this.db,task.id,operation);}
    }
  }
}
