import {z} from 'zod';
import type {Database} from './database.js';
import {relationSchema,relationsSchema} from './project-contracts.js';
import {projectDeliveryEntries} from './project-selection.js';
import {permissionDigest} from './tool-permissions.js';

export const projectRelationsRequest=z.object({relations:z.array(relationSchema).max(500)}).strict();
export const emptyRelations=()=>({schemaVersion:'zelos.project-relations.v1' as const,revision:0,reviewStatus:'pending' as const,relations:[]});
export function relationsProblem(relations:any,entries:Awaited<ReturnType<typeof projectDeliveryEntries>>) {
  const parsed=relationsSchema.safeParse(relations||emptyRelations());
  if(!parsed.success)return '跨图关系附表格式无效';
  const ids=new Set<string>();
  for(const relation of parsed.data.relations){
    if(ids.has(relation.id))return '跨图关系编号重复';ids.add(relation.id);
    const sources=new Set(relation.ends.map(end=>end.sourceId));
    if(sources.size<2)return '跨图关系必须涉及至少两份原图';
    for(const sourceId of sources){
      const entry=entries.find(entry=>entry.sourceId===sourceId);
      if(!entry||entry.deliveryStatus!=='verified')return '跨图关系引用了尚未校验的原图';
      if(!relation.evidence.some(evidence=>evidence.sourceId===sourceId))return '跨图关系每份原图都需要证据';
    }
    for(const evidence of relation.evidence){
      const entry=entries.find(entry=>entry.sourceId===evidence.sourceId);
      if(!sources.has(evidence.sourceId)||!entry?.delivery?.files.some((file:any)=>file.id===evidence.fileId))return '跨图关系证据不属于当前选定交付版本';
      if(evidence.page&&evidence.page>entry.delivery.scope.pageCount)return '跨图关系证据页码超出已校验范围';
    }
  }
  return null;
}
export async function recordProjectRelations(db:Database,owner:string,taskId:string,input:unknown,signal:AbortSignal) {
  const request=projectRelationsRequest.parse(input);
  return db.transaction(async tx=>{
    await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);signal.throwIfAborted();
    const parent=(await tx.query('SELECT * FROM tasks WHERE id=$1 AND owner_id=$2',[taskId,owner])).rows[0];
    if(!parent?.project_sources||parent.parent_task_id||parent.status!=='running'||parent.stop_requested_at)throw Error('仅运行中的项目主任务可登记跨图关系');
    const value={...emptyRelations(),revision:(parent.project_relations?.revision||0)+1,relations:request.relations};
    const problem=relationsProblem(value,await projectDeliveryEntries(tx,parent));if(problem)throw Error(problem);
    if(permissionDigest(request.relations)===permissionDigest(parent.project_relations?.relations||[]))return parent.project_relations||emptyRelations();
    await tx.query('UPDATE tasks SET project_relations=$2 WHERE id=$1',[taskId,JSON.stringify(value)]);
    await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'project_relations',$2)",[taskId,JSON.stringify(value)]);
    return value;
  });
}
