import {isTerminalScene} from './scene-workflow.js';
import { copyTaskModelBinding } from './model-profiles.js';
import { copyTaskResourceBinding } from './service-resources.js';
import { storage } from './storage.js';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { randomUUID,createHash } from 'node:crypto';
import { mkdir,writeFile,rm } from 'node:fs/promises';
import { dirname,resolve,sep } from 'node:path';
import { z } from 'zod';
import type { Database,Sql } from './database.js';
import type { Config } from './config.js';
import type { FilesService } from './files.js';
import type { DeviceExecution } from './device-execution.js';
import type { ProjectSourceManifest } from './project-sources.js';
import { projectDeliveryEntries } from './project-selection.js';
import { reconcileProjectDelivery } from './project-delivery.js';
import { permissionDigest, type PermissionMode } from './tool-permissions.js';
import { taskWorkspaceRoot } from './workspace-catalog.js';
import { workspacePath } from './workspace.js';
import { readWorkspaceContext } from './workspace-context.js';
import { requireActiveWorkspace } from './workspace-lifecycle.js';
import { requireContextIdle } from './agent-context-state.js';
import {emptyRelations} from './project-relations.js';

export const projectRunRequest=z.object({
  sourceIds:z.array(z.string().regex(/^sha256:[a-f0-9]{64}$/)).min(1).max(100),
  idempotencyKey:z.string().min(1).max(150),prompt:z.string().trim().min(1).max(240000).optional(),
}).strict();
export const projectTerminalStatuses=['completed','failed','blocked','cancelled','interrupted'];
export type ProjectRunIntegration={source:'a2a';permissionMode:PermissionMode;created:(tx:Sql,task:any)=>Promise<void>};

export class ProjectRuns {
  constructor(private db:Database,private config:Config,private files:FilesService,private devices:DeviceExecution) {}

  async create(owner:string,prior:any,raw:unknown,integration?:ProjectRunIntegration,validate?:()=>Promise<void>) {
    const request=projectRunRequest.parse(raw),selected=[...new Set(request.sourceIds)].sort();
    if(selected.length!==request.sourceIds.length)throw new BadRequestException('补跑原图不能重复');
    const digest=permissionDigest({previousTaskId:prior.id,sourceIds:selected,prompt:request.prompt||null});
    const key='project-run:'+request.idempotencyKey;
    const existing=await this.db.one('SELECT * FROM tasks WHERE owner_id=$1 AND idempotency_key=$2',[owner,key]);
    const replay=(task:any)=>{
      if(task.project_run?.requestDigest!==digest)throw new ConflictException('补跑请求标识已用于不同内容');
      return task;
    };
    if(existing)return replay(existing);
    await validate?.();
    if(prior.owner_id!==owner||prior.parent_task_id||!prior.project_sources||!projectTerminalStatuses.includes(prior.status))
      throw new ConflictException('只能为已结束且登记过原图的项目建立新运行');
    const manifest=structuredClone(prior.project_sources) as ProjectSourceManifest;
    if(selected.some(id=>!manifest.sources.some(source=>source.sourceId===id&&['process','pending'].includes(source.disposition))))
      throw new BadRequestException('请选择清单中待处理或已经处理的原图');
    for(const source of manifest.sources)if(selected.includes(source.sourceId)&&source.disposition==='pending'){
      source.disposition='process';delete source.reason;manifest.revision++;
    }
    const target=prior.workspace_id?await this.db.one('SELECT execution_target FROM workspace_catalog WHERE id=$1 AND owner_id=$2',[prior.workspace_id,owner]):null;
    const id=randomUUID(),next={id,owner_id:owner,workspace_id:prior.workspace_id};
    const root=taskWorkspaceRoot(this.config.dataDir,next),parentDirectory=storage.unified(this.config.dataDir) ? resolve(storage.account(this.config.dataDir,owner),'projects') : resolve(this.config.dataDir,'workspaces',owner);
    let createdRoot=false,committed=false;
    try {
      // Only selected inputs and reference material are needed in the new run.
      // Other drawings are represented by their already verified immutable files.
      for(const source of manifest.sources.filter(source=>selected.includes(source.sourceId)||source.disposition==='reference')) {
        const inherited=prior.project_run?.reused?.find((entry:any)=>entry.sourceId===source.sourceId);
        const origin=inherited?await this.db.one('SELECT * FROM tasks WHERE id=$1 AND owner_id=$2',[inherited.projectTaskId,owner]):prior;
        if(!origin||!origin.project_sources?.sources.some((entry:any)=>entry.sourceId===source.sourceId))throw new ConflictException('沿用原图的来源项目已缺失');
        for(const reference of source.references) {
          if(reference.fileId){
            const file=await this.files.get(owner,reference.fileId);
            if(file.owner_id!==owner||file.content_hash!==source.sha256||Number(file.size)!==source.bytes)throw new ConflictException('原图附件版本已变化');
            if(file.device_id)await this.files.verify(file);
            else{
              const bytes=await this.files.bytes(owner,file.id);
              if(bytes.length!==source.bytes||createHash('sha256').update(bytes).digest('hex')!==source.sha256)throw new ConflictException('原图附件内容已变化');
            }
          } else if(reference.path) {
            let info:any;
            if(target?.execution_target==='desktop') {
              info=await this.devices.call(owner,{id:randomUUID(),taskId:origin.id,workspaceId:origin.workspace_id,runId:'project-rerun',tool:'stat_file',args:{path:reference.path}},new AbortController().signal);
            } else {
              const value=await readWorkspaceContext(path=>workspacePath(taskWorkspaceRoot(this.config.dataDir,origin),path),reference.path,new AbortController().signal,128*1024*1024);
              info=value.info;
              if(info.hash!==source.sha256||info.size!==source.bytes)throw new ConflictException('原图已变化，请作为新来源提交，不能沿用旧身份补跑');
              if(!prior.workspace_id){
                if(!createdRoot){await mkdir(dirname(root),{recursive:true});await mkdir(root);createdRoot=true;}
                const path=await workspacePath(root,reference.path);await mkdir(dirname(path),{recursive:true});await writeFile(path,value.bytes,{flag:'wx'});
              }
            }
            if(info.hash!==source.sha256||info.size!==source.bytes)throw new ConflictException('原图已变化，请作为新来源提交，不能沿用旧身份补跑');
          }
        }
      }
      const result=await this.db.transaction(async tx=>{
        await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);
        const duplicate=(await tx.query('SELECT * FROM tasks WHERE owner_id=$1 AND idempotency_key=$2',[owner,key])).rows[0];
        if(duplicate)return replay(duplicate);
        const current=(await tx.query('SELECT * FROM tasks WHERE id=$1 AND owner_id=$2',[prior.id,owner])).rows[0];
        if(!current||!projectTerminalStatuses.includes(current.status)||permissionDigest(current.project_sources)!==permissionDigest(prior.project_sources))
          throw new ConflictException('原项目状态或来源清单已变化，请重新读取');
        await requireContextIdle(tx,current.id);await requireActiveWorkspace(tx,owner,current.workspace_id);
        if((await tx.query("SELECT id FROM tasks WHERE parent_task_id=$1 AND coordination_id=$2 AND status IN ('queued','running','waiting') LIMIT 1",[current.id,current.coordination_id])).rows.length||
          (await tx.query("SELECT id FROM task_attempts WHERE (task_id=$1 OR task_id IN (SELECT id FROM tasks WHERE parent_task_id=$1)) AND state='active' LIMIT 1",[current.id])).rows.length)
          throw new ConflictException('原项目仍有执行尚未结束，请等待释放后补跑');
        const entries=await projectDeliveryEntries(tx,current);
        const reused:{sourceId:string;projectTaskId:string;delivery:any}[]=[];
        for(const entry of entries){
          if(selected.includes(entry.sourceId)||['excluded','reference'].includes(entry.disposition))continue;
          if(entry.deliveryStatus!=='verified')throw new ConflictException('未通过校验的原图必须一并选中补跑：'+entry.sourceId);
          reused.push({sourceId:entry.sourceId,projectTaskId:entry.reusedFromTaskId||current.id,delivery:entry.delivery});
        }
        const run={schemaVersion:'zelos.project-run.v1',previousTaskId:current.id,rootTaskId:current.project_run?.rootTaskId||current.id,
          selectedSourceIds:selected,reused,requestDigest:digest,createdAt:new Date().toISOString()};
        const relations={...emptyRelations(),relations:(current.project_relations?.relations||[]).filter((relation:any)=>relation.ends.every((end:any)=>reused.some(entry=>entry.sourceId===end.sourceId)))};
        const prompt=(request.prompt||current.prompt)+`\n\n本次是项目的新运行。仅重跑这些完整原图：${JSON.stringify(selected)}。其余已验证成果由宿主固定引用，不要重新派发。用 get_task_state 读取来源清单、沿用状态和文件版本，逐图校验本次新成果，再完成项目汇总。`;
        if(prompt.length>256000)throw new BadRequestException('补跑提示词过长，请提供较短的补跑说明');
        const permissions:PermissionMode[]=['plan','default','full'];
        const permissionMode=integration?permissions[Math.min(permissions.indexOf(current.permission_mode),permissions.indexOf(integration.permissionMode))]:current.permission_mode;
        const task=(await tx.query(`INSERT INTO tasks(id,owner_id,project_id,workspace_id,title,prompt,idempotency_key,file_ids,source,permission_mode,
          scene_context,model,model_provider,model_catalog,thinking_level,agent_state,coordination_id,project_sources,project_run,project_relations)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$1,$17,$18,$19) RETURNING *`,
          [id,owner,current.project_id,current.workspace_id,current.title,prompt,key,JSON.stringify(current.file_ids||[]),integration?.source||'manual',permissionMode,
            JSON.stringify(isTerminalScene(current.scene_context)?{...current.scene_context,qualityPolicy:'zelos.terminal-quality.v1'}:current.scene_context),current.model,current.model_provider,JSON.stringify(current.model_catalog||{}),current.thinking_level,
            JSON.stringify({resourceChoices:current.agent_state?.resourceChoices||[]}),JSON.stringify(manifest),JSON.stringify(run),JSON.stringify(relations)])).rows[0];
        await copyTaskModelBinding(tx,owner,current.id,id);
        await retainTaskFiles(tx,id,current.file_ids||[]);
        await copyTaskResourceBinding(tx,owner,current.id,id);
        await tx.query("INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,'user',$3)",[randomUUID(),id,prompt]);
        await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'state',$2),($1,'project_run',$3)",[id,JSON.stringify({status:'queued'}),JSON.stringify(run)]);
        task.project_delivery=await reconcileProjectDelivery(tx,task,'queued');
        await integration?.created(tx,task);
        return task;
      });
      committed=result.id===id;
      return result;
    } finally {
      // This UUID directory was created exclusively above and never published
      // on failure. Verify containment before removing only our unused output.
      if(createdRoot&&!committed){
        const path=resolve(root);
        const expected=storage.workspace(this.config.dataDir,owner,id);
        if(path!==resolve(expected)||!path.startsWith(parentDirectory+sep))throw Error('补跑临时目录边界无效');
        await rm(path,{recursive:true,force:true,maxRetries:3});
      }
    }
  }
}
import {retainTaskFiles} from './task-file-references.js';
