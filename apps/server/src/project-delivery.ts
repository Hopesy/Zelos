import {isDigitizationScene} from './scene-workflow.js';
import { storage } from './storage.js';
import {SkillRuntime,skillRuntimeManifest} from './skill-runtime.js';
import {join} from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { basename } from 'node:path';
import { z } from 'zod';
import type { Database, Sql } from './database.js';
import type { Config } from './config.js';
import type { FilesService } from './files.js';
import type { DeviceExecution } from './device-execution.js';
import type { WorkspacesService } from './workspaces.js';
import { taskWorkspaceRoot } from './workspace-catalog.js';
import { workspacePath } from './workspace.js';
import { readWorkspaceContext } from './workspace-context.js';
import { deliveryPath } from './delivery-path.js';
import { verificationReport, missingDeliveryContract } from './delivery-verification.js';
import type { ProjectSourceManifest } from './project-sources.js';
import { permissionDigest } from './tool-permissions.js';
import { fileColumns } from './file-columns.js';
import { projectDeliveryEntries } from './project-selection.js';
import {emptyRelations,relationsProblem} from './project-relations.js';
import {deliveryModelProvenance} from './delivery-model-provenance.js';
import {taskCallerDelivery,callerInventoryProblem,verifyCallerDelivery} from './caller-delivery.js';

export const projectDeliveryRequest = z.object({ taskId:z.uuid(), directory:deliveryPath.default('deliverables') }).strict();

export async function projectCompletionProblem(db:Sql,taskId:string) {
  const parent=(await db.query('SELECT * FROM tasks WHERE id=$1',[taskId])).rows[0];
  if(parent&&!parent.parent_task_id){const contract=await taskCallerDelivery(db,parent);if(contract){const problem=callerInventoryProblem(contract,parent);if(problem)return problem;}}
  if(requiresDigitizationProject(parent)&&!parent.project_sources)return '完整数字化请先登记全部原件（含单张原图），按 sourceId 派发子任务并逐图完成宿主交付核验';
  if(!parent?.project_sources||parent.parent_task_id)return null;
  const entries=await projectDeliveryEntries(db,parent),missing=entries.filter(entry=>entry.disposition==='pending'||!['verified','excluded'].includes(entry.deliveryStatus));
  return missing.length?'原图仍待分类、派发或交付核验；用 get_task_state 查询清单，逐图调用 verify_project_delivery：'+missing.slice(0,5).map(row=>row.sourceId).join(', '):relationsProblem(parent.project_relations,entries);
}

export function requiresDigitizationProject(task:any){return !!task&&!task.parent_task_id&&isDigitizationScene(task.scene_context)&&![ 'screen','review' ].includes(task.scene_context?.templateId);}

export class ProjectDelivery {
  constructor(private db:Database, private config:Config, private files:FilesService, private devices:DeviceExecution, private workspaces:WorkspacesService) {}

  async verify(parent:any, raw:unknown, signal:AbortSignal) {
    const input=projectDeliveryRequest.parse(raw);
    const child=await this.db.one(`SELECT * FROM tasks WHERE id=$1 AND parent_task_id=$2 AND owner_id=$3
      AND coordination_id=$4`,[input.taskId,parent.id,parent.owner_id,parent.coordination_id]);
    if(!child || child.stop_requested_at) throw Error('只能核验本项目已结束的成功子任务');
    if(child.status!=='completed') throw Error(
      '只能核验本项目已结束的成功子任务。子任务在本地 delivery_valid=true 且识别工作完成后，应先调用 finish_task(completed)，再由主任务调用 verify_project_delivery。'
      +'本地脚本未接收宿主查看回执时，hostViewedTiles 的旧版 0 或新版 null 表示等待宿主核验；以主任务本工具返回的实际回执和诊断为准。'
      +'请勿因本地未核验计数反复重读或保持 blocked。');
    const source=child.subtask_spec?.source;
    if(!source || child.subtask_spec.workspace!=='isolated') throw Error('交付缺少已登记原图及独立输入快照');
    const attemptId=randomUUID(),startedAt=new Date().toISOString();
    const checking={taskId:child.id,sourceId:source.sourceId,executionEpoch:child.execution_epoch,
      attemptId,startedAt,deliveryStatus:'verifying'};
    await this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[parent.owner_id]);signal.throwIfAborted();
      const current=(await tx.query('SELECT status,stop_requested_at,execution_epoch FROM tasks WHERE id=$1',[child.id])).rows[0];
      const coordinator=(await tx.query('SELECT status,stop_requested_at FROM tasks WHERE id=$1',[parent.id])).rows[0];
      if(current?.status!=='completed'||current.stop_requested_at||current.execution_epoch!==child.execution_epoch||coordinator?.status!=='running'||coordinator.stop_requested_at)
        throw Error('项目或子任务状态已变化');
      // A failed recheck must not leave an earlier passed verdict selected.
      await tx.query('UPDATE tasks SET project_delivery=$2 WHERE id=$1',[child.id,JSON.stringify(checking)]);
      await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'subtask_artifacts',$2)",[parent.id,JSON.stringify({taskId:child.id,replace:true,files:[]})]);
      await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'project_delivery',$2)",[child.id,JSON.stringify(checking)]);
      const project=(await tx.query('SELECT * FROM tasks WHERE id=$1',[parent.id])).rows[0];
      await reconcileProjectDelivery(tx,project,project.status);
    });
    const failed=async(errors:string[],warnings:string[]=[],diagnostics:unknown[]=[])=>{
      const value={...checking,deliveryStatus:'failed',finishedAt:new Date().toISOString(),errors,warnings,diagnostics};
      await this.db.transaction(async tx=>{
        await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[parent.owner_id]);
        const updated=await tx.query(`UPDATE tasks SET project_delivery=$2 WHERE id=$1 AND execution_epoch=$3
          AND project_delivery->>'attemptId'=$4 RETURNING id`,[child.id,JSON.stringify(value),child.execution_epoch,attemptId]);
        if(updated.rows.length){
          await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'project_delivery',$2)",[child.id,JSON.stringify(value)]);
          const project=(await tx.query('SELECT * FROM tasks WHERE id=$1',[parent.id])).rows[0];
          await reconcileProjectDelivery(tx,project,project.status);
        }
      });
    };
    try {
    const workspace=child.workspace_id?await this.db.one('SELECT execution_target FROM workspace_catalog WHERE id=$1',[child.workspace_id]):null;
    const desktop=workspace?.execution_target==='desktop';
    let sourcePath=source.references.find((ref:any)=>ref.path&&(child.subtask_spec.inputFiles||[]).map((p:string)=>p.replaceAll('\\','/')).includes(ref.path))?.path;
    if(sourcePath) sourcePath='input/'+sourcePath;
    else {
      const id=source.references.find((ref:any)=>ref.fileId&&(child.file_ids||[]).includes(ref.fileId))?.fileId;
      if(!id) throw Error('原图未包含在子任务显式输入中');
      const file=await this.files.get(parent.owner_id,id),name=file.name.replace(/[<>:"|?*\\/]/g,'_');
      sourcePath=desktop?`.zelos/runtime/inputs/${id}-${name}`:`input/${id.slice(0,8)}-${name}`;
    }
    const {taskId:_,...paths}=input;
    const digital=isDigitizationScene(child.scene_context);
    const viewed=digital?(await this.db.query("SELECT DISTINCT data->>'sha256' AS hash FROM events WHERE task_id=$1 AND type='visual_observation'",[child.id])).rows:[];
    const receipts=digital?(await this.db.query("SELECT data FROM events WHERE task_id=$1 AND type='digitization_receipt' ORDER BY id",[child.id])).rows.map(row=>row.data):[];
    const request={...paths,sourcePath,sha256:source.sha256,bytes:source.bytes,
      ...(digital?{contract:'zelos.digitized-drawing.v1' as const,visualImageHashes:viewed.map(row=>row.hash),hostReceipts:receipts}:{})};
    let rawReport:any,verifierChecksum:string;
    const caller=await taskCallerDelivery(this.db,parent);
    if(!caller&&!digital)throw Error(missingDeliveryContract);
    if(caller&&digital)throw Error('项目同时声明了两种交付合同，请在场景中选择一种核验合同');
    if(caller){
      const problem=callerInventoryProblem(caller,parent);if(problem)throw Error(problem);
      const root=taskWorkspaceRoot(this.config.dataDir,child);
      rawReport=desktop
        ?await this.devices.call(parent.owner_id,{id:randomUUID(),taskId:child.id,runId:'project-delivery',workspaceId:child.workspace_id,tool:'verify_project_delivery',args:{...request,callerContract:caller}},signal)
        :await verifyCallerDelivery(caller,source,sourcePath,input.directory,(path,limit)=>readWorkspaceContext(value=>workspacePath(root,value),path,signal,limit));
      verifierChecksum=rawReport.verifierChecksum;
    } else if(desktop) {
      rawReport=await this.devices.call(parent.owner_id,{id:randomUUID(),taskId:child.id,runId:'project-delivery',workspaceId:child.workspace_id,tool:'verify_project_delivery',args:request},signal);
      verifierChecksum=rawReport.verifierChecksum;
    } else {
      const runtime=new SkillRuntime(storage.servicePath(this.config.dataDir,'skill-verifiers',child.id),{mount:(...args)=>this.workspaces.mount(...args),privateRoot:storage.servicePath(this.config.dataDir,'skill-runs')});
      try {const root=taskWorkspaceRoot(this.config.dataDir,child);
        rawReport=(await runtime.execute(root,{id:randomUUID(),taskId:child.id,ownerId:child.owner_id,args:{skill:'digitize-drawing',command:'verify',args:request}},signal)).value;
        verifierChecksum=(await skillRuntimeManifest('digitize-drawing')).checksum;
      }finally{await runtime.close();}
    }
    const report=verificationReport.parse(rawReport);
    if(report.source_id!==source.sourceId || !/^[a-f0-9]{64}$/.test(verifierChecksum)) throw Error('执行器校验身份无效');
    const observedModels=(await this.db.query(`SELECT DISTINCT data->>'provider' AS provider,data->>'model' AS model
      FROM events WHERE task_id=$1 AND type='model_request' AND data->>'purpose'='conversation'`,[child.id])).rows;
    const modelProvenance=deliveryModelProvenance(observedModels,report.declaredModels);
    report.scope.modelProvenance=modelProvenance.provenance;
    report.diagnostics.push(...modelProvenance.diagnostics);
    report.warnings.push(...modelProvenance.diagnostics.map(item=>item.message));
    if(!report.delivery_valid) {
      await failed(report.errors,report.warnings,report.diagnostics);
      return {...report,registered:false};
    }
    const files:{id:string;path:string;name:string;version:number;sha256:string;bytes:number}[]=[];const seen=new Set<string>();
    // Snapshot the exact verified bytes, including every audit artifact. Local
    // snapshots stay on the desktop; the server receives only metadata.
    for(const item of report.files) {
      signal.throwIfAborted();
      if(seen.has(item.path))throw Error('成果清单路径重复');seen.add(item.path);
      let file:any;
      if(desktop){
        const info=await this.devices.call(parent.owner_id,{id:randomUUID(),taskId:child.id,runId:'project-delivery',workspaceId:child.workspace_id,tool:'snapshot_file',args:{path:item.path,hash:item.sha256}},signal);
        if(info.hash!==item.sha256||info.size!==item.size_bytes)throw Error('校验后成果已变化');
        file=await this.files.registerLocal(child,info);
      } else {
        const maxBytes=caller&&item.path===sourcePath?128*1024*1024:undefined;
        const value=await readWorkspaceContext(path=>workspacePath(taskWorkspaceRoot(this.config.dataDir,child),path),item.path,signal,maxBytes);
        if(value.info.hash!==item.sha256||value.info.size!==item.size_bytes)throw Error('校验后成果已变化');
        file=await this.files.put(parent.owner_id,item.path,value.bytes,{taskId:child.id,projectId:child.project_id,kind:'artifact',...(maxBytes?{maxBytes}:{})});
      }
      files.push({id:file.id,path:item.path,name:basename(item.path),version:file.version,sha256:item.sha256,bytes:item.size_bytes});
    }
    const proof={schemaVersion:'zelos.drawing-delivery.v1',sourceId:source.sourceId,taskId:child.id,executionEpoch:child.execution_epoch,
      deliveryStatus:'verified',reviewStatus:'pending',recognitionAccuracyVerified:false,resultSha256:report.result_json_sha256,
      scope:report.scope,verifierChecksum,files,warnings:report.warnings,diagnostics:report.diagnostics,verifiedAt:new Date().toISOString()};
    await this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[parent.owner_id]);signal.throwIfAborted();
      const current=(await tx.query('SELECT * FROM tasks WHERE id=$1',[child.id])).rows[0];
      const coordinator=(await tx.query('SELECT * FROM tasks WHERE id=$1',[parent.id])).rows[0];
      if(!current||current.status!=='completed'||current.stop_requested_at||current.execution_epoch!==child.execution_epoch||current.project_delivery?.attemptId!==attemptId||
        coordinator?.status!=='running'||coordinator.stop_requested_at||!coordinator.project_sources?.sources.some((s:any)=>s.sourceId===source.sourceId&&s.disposition==='process'))
        throw Error('校验期间项目或子任务状态已变化，请重新核验');
      await tx.query('UPDATE tasks SET project_delivery=$2 WHERE id=$1',[child.id,JSON.stringify(proof)]);
      await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'project_delivery',$2)",[child.id,JSON.stringify(proof)]);
      const selected=(await tx.query(`SELECT ${fileColumns} FROM files WHERE id=ANY($1::text[])`,[files.map(file=>file.id)])).rows;
      await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'subtask_artifacts',$2)",[parent.id,JSON.stringify({taskId:child.id,replace:true,files:selected.map(file=>({...file,task_title:child.title}))})]);
      await reconcileProjectDelivery(tx,coordinator,coordinator.status);
    });
    return {...proof,files:proof.files.slice(0,20),fileTotal:proof.files.length};
    } catch(error) {
      const message=error instanceof Error?error.message:String(error);
      await failed([message.slice(0,4000)],[],[{code:signal.aborted?'verification-interrupted':'verification-error',severity:'blocking',scope:'verification',message:message.slice(0,4000)}]);
      throw error;
    }
  }
}

/** No I/O under the owner lock. Each selected file is an immutable registered
 * revision; a resumed child invalidates its proof via the execution epoch. */
export async function reconcileProjectDelivery(tx:Sql,parent:any,executionStatus:string) {
  const manifest=parent.project_sources as ProjectSourceManifest|null;
  if(!manifest||parent.parent_task_id)return null;
  const entries=await projectDeliveryEntries(tx,parent);
  const caller=await taskCallerDelivery(tx,parent);
  const complete=(!caller||!callerInventoryProblem(caller,parent))&&entries.every(entry=>entry.disposition!=='pending'&&['verified','excluded'].includes(entry.deliveryStatus))&&!relationsProblem(parent.project_relations,entries);
  const value={schemaVersion:'zelos.project-delivery.v1',projectTaskId:parent.id,sourceRevision:manifest.revision,executionStatus,
    deliveryStatus:complete?'complete':'incomplete',reviewStatus:'pending',recognitionAccuracyVerified:false,
    ...(parent.project_run?{run:{previousTaskId:parent.project_run.previousTaskId,rootTaskId:parent.project_run.rootTaskId,selectedSourceIds:parent.project_run.selectedSourceIds}}:{}),entries,relations:parent.project_relations||emptyRelations()};
  const digest=createHash('sha256').update(permissionDigest(value)).digest('hex');
  const previous=parent.project_delivery;
  const result=previous?.digest===digest?previous:{...value,version:(previous?.version||0)+1,digest,createdAt:new Date().toISOString()};
  if(result!==previous){
    await retainTaskFiles(tx,parent.id,manifestFileIds(result),'delivery',{allowMissing:result.deliveryStatus!=='complete'});
    await tx.query('UPDATE tasks SET project_delivery=$2 WHERE id=$1',[parent.id,JSON.stringify(result)]);
    await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'project_delivery',$2)",[parent.id,JSON.stringify(result)]);
  }
  return result;
}
import {retainTaskFiles,manifestFileIds} from './task-file-references.js';
