import type { Sql } from './database.js';
import type { ProjectSourceManifest } from './project-sources.js';
import { fileColumns } from './file-columns.js';
import {z} from 'zod';

export const projectStateQuery=z.object({sourceId:z.string().optional(),offset:z.number().int().min(0).default(0),limit:z.number().int().min(1).max(100).default(20)}).strict();
export async function projectState(db:Sql,owner:string,taskId:string,raw:unknown){
  const query=projectStateQuery.parse(raw),parent=(await db.query('SELECT * FROM tasks WHERE id=$1 AND owner_id=$2',[taskId,owner])).rows[0];
  if(!parent||parent.parent_task_id)throw Error('只能查询本项目交付');
  const entries=await projectDeliveryEntries(db,parent);
  if(query.sourceId&&!entries.some(entry=>entry.sourceId===query.sourceId))throw Error('原图不属于本项目');
  const selected=query.sourceId?entries.filter(entry=>entry.sourceId===query.sourceId):entries.slice(query.offset,query.offset+query.limit);
  return {taskId,status:parent.status,total:entries.length,run:parent.project_run?{previousTaskId:parent.project_run.previousTaskId,selectedSourceIds:parent.project_run.selectedSourceIds}:null,
    progress:{classified:entries.filter(entry=>entry.disposition!=='pending').length,required:entries.filter(entry=>entry.disposition==='process').length,
      verified:entries.filter(entry=>entry.deliveryStatus==='verified').length},
    publication:{manifestPath:`deliverables/${taskId}/manifest.json`,phase:['completed','failed','blocked','cancelled','interrupted'].includes(parent.status)?'after_execution':'after_finish_task',
      notice:'宿主在本轮执行结束后自动发布固定目录。完成逐图核验和项目关系登记后即可 finish_task；最终交付状态以宿主汇总与发布回执为准。'},
    entries:selected.map(entry=>({...entry,delivery:entry.delivery?{...entry.delivery,fileTotal:entry.delivery.files.length,
      files:query.sourceId?entry.delivery.files.slice(query.offset,query.offset+query.limit):[],nextOffset:query.sourceId&&entry.delivery.files.length>query.offset+query.limit?query.offset+query.limit:null}:undefined})),
    nextOffset:!query.sourceId&&entries.length>query.offset+query.limit?query.offset+query.limit:null,
    relations:query.sourceId?undefined:parent.project_relations?{...parent.project_relations,relations:parent.project_relations.relations.slice(query.offset,query.offset+query.limit),total:parent.project_relations.relations.length,
      nextOffset:parent.project_relations.relations.length>query.offset+query.limit?query.offset+query.limit:null}:null,
    notice:'指定 sourceId 后 offset/limit 对文件版本分页；不指定则对原图与关系分页。文件校验不证明识别准确。'};
}

/** A selection refers to immutable file revisions, including those explicitly
 * carried from an earlier run. Never select a child merely because it ended. */
export async function projectDeliveryEntries(db: Sql, parent: any) {
  const manifest = parent.project_sources as ProjectSourceManifest | null;
  if (!manifest || parent.parent_task_id) return [];
  const children = (await db.query('SELECT id,status,error,execution_epoch,subtask_spec,project_delivery FROM tasks WHERE parent_task_id=$1 AND coordination_id=$2', [parent.id,parent.coordination_id])).rows;
  const candidates = manifest.sources.map(source => {
    const child = children.find(task => task.subtask_spec?.sourceId === source.sourceId);
    const inherited = parent.project_run?.reused?.find((entry:any) => entry.sourceId === source.sourceId);
    const proof = child?.project_delivery || inherited?.delivery;
    const current = child ? child.status === 'completed' && proof?.taskId===child.id && proof?.executionEpoch === child.execution_epoch : !!inherited;
    return {source,child,inherited,proof,current};
  });
  const ids = candidates.flatMap(item => item.proof?.files?.map((file:any) => file.id) || []);
  const registered = ids.length ? (await db.query("SELECT id,task_id,content_hash,version,size FROM files WHERE owner_id=$1 AND id=ANY($2::text[]) AND kind='artifact'", [parent.owner_id,ids])).rows : [];
  const index = new Map(registered.map(file => [file.id,file]));
  return candidates.map(({source,child,inherited,proof,current}) => {
    const verified = current && proof?.deliveryStatus === 'verified' && proof.sourceId === source.sourceId &&
      !!proof.files?.length && proof.files.every((file:any) => {
        const row = index.get(file.id);
        return row && row.task_id === proof.taskId && row.content_hash === file.sha256 && row.version === file.version && Number(row.size) === file.bytes;
      });
    return {sourceId:source.sourceId,sha256:source.sha256,bytes:source.bytes,scope:source.scope,references:source.references,
      disposition:source.disposition,reason:source.reason,taskId:child?.id || inherited?.delivery.taskId,
      executionStatus:child?.status || (inherited ? 'completed' : 'not_started'),
      deliveryStatus:['excluded','reference'].includes(source.disposition) ? 'excluded' : verified ? 'verified' : child || inherited ? 'unverified' : 'missing',
      reviewStatus:'pending',...(inherited && !child ? {reusedFromTaskId:inherited.projectTaskId} : {}),
      verification:current&&['verifying','failed'].includes(proof?.deliveryStatus)?{
        status:proof.deliveryStatus,attemptId:proof.attemptId,startedAt:proof.startedAt,finishedAt:proof.finishedAt,
        errors:proof.errors||[],warnings:proof.warnings||[],diagnostics:proof.diagnostics||[]}:undefined,
      delivery:verified?proof:undefined,error:verified?undefined:(current&&proof?.errors?.join('；')) || child?.error || (inherited ? '沿用成果的登记版本缺失或已变化' : undefined)};
  });
}

export async function selectedProjectFiles(db: Sql, parent: any) {
  const entries = await projectDeliveryEntries(db,parent);
  const ids = entries.filter(entry=>entry.deliveryStatus==='verified').flatMap(entry=>entry.delivery.files.map((file:any)=>file.id));
  if (!ids.length) return [];
  return (await db.query(`SELECT ${fileColumns},(SELECT title FROM tasks WHERE id=files.task_id) AS task_title FROM files WHERE owner_id=$1 AND id=ANY($2::text[]) ORDER BY created,version`, [parent.owner_id,ids])).rows;
}
