import {isDrawingScene} from './scene-workflow.js';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Database, Sql } from './database.js';
import type { Config } from './config.js';
import type { FilesService } from './files.js';
import type { DeviceExecution } from './device-execution.js';
import { readWorkspaceContext } from './workspace-context.js';
import { taskWorkspaceRoot } from './workspace-catalog.js';
import { workspacePath } from './workspace.js';
import { permissionDigest } from './tool-permissions.js';
import {sourceDirectory,sourceInventory} from './source-inventory.js';
import {callerScope} from './caller-delivery-template.mjs';

const relativeFile = z.string().min(1).max(220).transform(path => path.replaceAll('\\', '/')).refine(path =>
  !path.split('/').some(part => !part || part === '.' || part === '..' || /[:\x00-\x1f]/.test(part)) &&
  !path.split('/').some(part => ['.zelos-tasks','.zelos','node_modules','.git'].includes(part)), '需要明确的原件相对路径');
export const projectSourceRequest = z.object({ inputDirectory:sourceDirectory.optional(),sources: z.array(z.object({
  path: relativeFile.optional(), fileId: z.uuid().optional(),
  disposition: z.enum(['pending','process','excluded','reference']).default('pending'),
  reason: z.string().trim().max(2000).optional(),
  document:callerScope.optional(),
}).strict().refine(source => !!source.path !== !!source.fileId, '每项提供 path 或 fileId 之一')
  .refine(source => !['excluded','reference'].includes(source.disposition) || !!source.reason, '排除或参考材料需要说明依据')).max(100).default([]) }).strict().refine(value=>!!value.inputDirectory||value.sources.length>0,'需要原图清单或输入文件夹');
export type SourceReference = { path?: string; fileId?: string };
export type ProjectSource = {
  sourceId: string; sha256: string; bytes: number; references: SourceReference[];
  scope: 'whole-original'; disposition: 'pending' | 'process' | 'excluded' | 'reference'; reason?: string;
  document?: z.infer<typeof callerScope>;
};
export type ProjectSourceManifest = { schemaVersion: 'zelos.project-sources.v1'; revision: number; sources: ProjectSource[];inputDirectory?:string };

export function sameSourceInventory(a: ProjectSource[], b: ProjectSource[]) {
  const identity = (sources: ProjectSource[]) => sources.map(({ sourceId, sha256, bytes, references, scope, document }) => ({ sourceId, sha256, bytes, references, scope, document }));
  return permissionDigest(identity(a)) === permissionDigest(identity(b));
}

/** A model chooses scope and classification; file identity always comes from
 * actual bytes on the authorized executor or the explicitly attached file. */
export class ProjectSources {
  constructor(private db: Database, private config: Config, private files: FilesService, private devices: DeviceExecution) {}

  async register(task: any, raw: unknown, signal: AbortSignal) {
    const request = projectSourceRequest.parse(raw);
    if (task.parent_task_id) throw Error('原图清单仅由项目主任务登记');
    const attached = new Set<string>(task.file_ids || []);
    const selected = new Set(request.sources.flatMap(source => source.fileId ? [source.fileId] : []));
    if ([...selected].some(id => !attached.has(id))) throw Error('原图附件必须来自父任务显式附件');
    if ([...attached].some(id => !selected.has(id))) throw Error('清单必须覆盖全部显式附件，参考资料也需登记分类');
    const workspace = task.workspace_id ? await this.db.one('SELECT execution_target FROM workspace_catalog WHERE id=$1 AND owner_id=$2 AND archived_at IS NULL AND deleted_at IS NULL', [task.workspace_id, task.owner_id]) : null;
    if (task.workspace_id && !workspace) throw Error('工作空间不可用');
    const inputDirectory=request.inputDirectory||task.project_sources?.inputDirectory;
    let discovered:{path:string;hash:string;size:number}[]=[];const automatic=new Set<string>();
    if(inputDirectory&&!task.project_run){
      discovered=workspace?.execution_target==='desktop'
        ?await this.devices.call(task.owner_id,{id:randomUUID(),taskId:task.id,workspaceId:task.workspace_id,runId:'project-source-inventory',tool:'project_source_inventory',args:{directory:inputDirectory}},signal)
        :await sourceInventory(path=>workspacePath(taskWorkspaceRoot(this.config.dataDir,task),path),inputDirectory,signal);
      for(const file of discovered)if(!request.sources.some(source=>source.path===file.path)){request.sources.push({path:file.path,disposition:'pending'});automatic.add(file.path);}
      if(request.sources.length>100)throw Error('原图及参考材料合计超过 100 个引用，请明确缩小输入范围');
    }
    if(!request.sources.length)throw Error('输入文件夹没有可登记文件');
    const sources = new Map<string, ProjectSource>();
    for (const item of request.sources) {
      signal.throwIfAborted();
      let hash: string, size: number;
      const inherited=task.project_run?.reused?.find((entry:any)=>task.project_sources?.sources.some((source:ProjectSource)=>source.sourceId===entry.sourceId&&source.references.some(ref=>item.path?ref.path===item.path:ref.fileId===item.fileId)));
      if(inherited){
        const source=task.project_sources.sources.find((source:ProjectSource)=>source.sourceId===inherited.sourceId);
        hash=source.sha256;size=source.bytes;
      } else if (item.fileId) {
        const data = await this.files.bytes(task.owner_id, item.fileId, signal);
        hash = createHash('sha256').update(data).digest('hex'); size = data.length;
      } else if (workspace?.execution_target === 'desktop') {
        const info = await this.devices.call(task.owner_id, { id: randomUUID(), taskId: task.id, workspaceId: task.workspace_id,
          runId: 'project-source-identity', tool: 'stat_file', args: { path: item.path } }, signal);
        hash = info.hash; size = info.size;
      } else {
        const value = await readWorkspaceContext(path => workspacePath(taskWorkspaceRoot(this.config.dataDir, task), path), item.path!, signal,128*1024*1024);
        hash = value.info.hash; size = value.info.size;
      }
      if (!/^[a-f0-9]{64}$/.test(hash) || !Number.isSafeInteger(size) || size < 0) throw Error('执行器未返回有效的原件身份');
      const observed=discovered.find(file=>file.path===item.path);
      if(observed&&(observed.hash!==hash||observed.size!==size))throw Error('枚举期间输入文件变化，请重新登记');
      const sourceId = `sha256:${hash}`, reference = item.path ? { path: item.path } : { fileId: item.fileId! };
      const document=item.document||task.project_sources?.sources.find((source:ProjectSource)=>source.sourceId===sourceId)?.document;
      const old = sources.get(sourceId);
      if (old) {
        if (!automatic.has(item.path||'')&&(old.disposition !== item.disposition || old.reason !== item.reason)) throw Error('相同原件的多个引用必须使用相同分类与依据');
        if (!old.references.some(value => permissionDigest(value) === permissionDigest(reference))) old.references.push(reference);
        if(old.document&&document&&permissionDigest(old.document)!==permissionDigest(document))throw Error('相同原件的完整页范围声明冲突');
        old.document ||= document;
      } else sources.set(sourceId, { sourceId, sha256: hash, bytes: size, references: [reference], scope: 'whole-original', disposition: item.disposition, ...(item.reason ? { reason: item.reason } : {}),...(document?{document}:{}) });
    }
    const inventory = [...sources.values()].sort((a,b) => a.sourceId.localeCompare(b.sourceId));
    if(task.scene_context?.projectDelivery&&inventory.some(source=>source.disposition==='process'&&!source.document))
      throw Error('请先通过文档 MCP 预检，再为每份待处理原件登记 document.kind 与完整 document.pageCount');
    for (const source of inventory) source.references.sort((a,b) => (a.path || a.fileId!).localeCompare(b.path || b.fileId!));
    const result = await this.db.transaction(async tx => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [task.owner_id]);
      signal.throwIfAborted();
      const current = (await tx.query('SELECT status,stop_requested_at,coordination_id,project_sources,project_run,file_ids FROM tasks WHERE id=$1 AND owner_id=$2', [task.id,task.owner_id])).rows[0];
      if (!current || current.status !== 'running' || current.stop_requested_at) throw Error('主任务已停止');
      if (permissionDigest(current.file_ids || []) !== permissionDigest(task.file_ids || [])) throw Error('附件已变化，请重新读取任务后登记原图');
      const children = (await tx.query('SELECT subtask_spec FROM tasks WHERE parent_task_id=$1 AND coordination_id=$2', [task.id,current.coordination_id])).rows;
      const prior = current.project_sources as ProjectSourceManifest | null;
      if(prior?.inputDirectory&&inputDirectory!==prior.inputDirectory)throw Error('已登记输入文件夹不能更换');
      if(current.project_run&&(!prior||prior.inputDirectory!==inputDirectory||!sameSourceInventory(prior.sources,inventory)||current.project_run.reused.some((entry:any)=>inventory.find(source=>source.sourceId===entry.sourceId)?.disposition!=='process')))
        throw Error('补跑必须保留原图清单和沿用成果；输入修订需要新项目');
      if (children.length && (!prior || !sameSourceInventory(prior.sources, inventory))) throw Error('已有子任务后不能更换原图清单；输入修订需要新项目运行');
      for (const child of children) {
        const source = inventory.find(item => item.sourceId === child.subtask_spec?.sourceId);
        if (!source || source.disposition !== 'process') throw Error('已派发原图不能改为排除或参考材料');
      }
      if (prior && prior.inputDirectory===inputDirectory&&permissionDigest(prior.sources) === permissionDigest(inventory)) return { manifest: prior, coordinationId: current.coordination_id };
      const manifest: ProjectSourceManifest = { schemaVersion: 'zelos.project-sources.v1', revision: (prior?.revision || 0) + 1, sources: inventory,...(inputDirectory?{inputDirectory}:{}) };
      const coordinationId = current.coordination_id || randomUUID();
      await tx.query('UPDATE tasks SET project_sources=$2,coordination_id=$3,updated=now() WHERE id=$1', [task.id,JSON.stringify(manifest),coordinationId]);
      await retainTaskFiles(tx,task.id,manifestFileIds(manifest),'source');
      await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'project_sources',$2)", [task.id,JSON.stringify(manifest)]);
      return { manifest, coordinationId };
    });
    task.coordination_id = result.coordinationId;
    task.project_sources = result.manifest;
    return result.manifest;
  }
}

/** Called under the same owner lock as task creation/recovery. A unique index
 * is the second line of defense against different calls claiming one original. */
export async function sourceForDispatch(tx: Sql, parent: any, spec: any): Promise<ProjectSource | undefined> {
  if(parent.project_run?.reused?.some((entry:any)=>entry.sourceId===spec.sourceId))throw Error('该原图已经沿用验证成果，本次不能重复派发');
  const manifest = parent.project_sources as ProjectSourceManifest | null;
  if (!manifest) {
    if (spec.sourceId) throw Error('请先用 register_project_sources 登记原图清单');
    if (!parent.parent_task_id && isDrawingScene(parent.scene_context)) {
      // Existing projects predate the inventory contract. Let recovery retain
      // their original child; new dispatches still require a source inventory.
      const prior = spec.retryOf && (await tx.query('SELECT subtask_spec FROM tasks WHERE id=$1 AND parent_task_id=$2 AND owner_id=$3 AND coordination_id=$4',
        [spec.retryOf,parent.id,parent.owner_id,parent.coordination_id])).rows[0];
      if (!prior || prior.subtask_spec?.sourceId || prior.subtask_spec?.source)
        throw Error('图纸项目必须先登记全部原件及参考材料，再按 sourceId 派发');
    }
    return;
  }
  if (!spec.sourceId && spec.retryOf) spec.sourceId = (await tx.query('SELECT subtask_spec FROM tasks WHERE id=$1 AND parent_task_id=$2', [spec.retryOf,parent.id])).rows[0]?.subtask_spec?.sourceId;
  const source = manifest.sources.find(item => item.sourceId === spec.sourceId);
  if (!source || source.disposition !== 'process') throw Error('子任务必须关联清单中待处理的完整原图 sourceId');
  const references = source.references.some(ref => ref.path ? (spec.inputFiles || []).map((path:string)=>path.replaceAll('\\','/')).includes(ref.path) : (spec.inputFileIds || []).includes(ref.fileId));
  if (!references) throw Error('子任务输入必须包含关联原图的完整原件，不能只派发拆分页');
  const unregisteredPaths=(spec.inputFiles||[]).filter((path:string)=>!manifest.sources.some(item=>item.references.some(ref=>ref.path===path.replaceAll('\\','/'))));
  const unregisteredIds=(spec.inputFileIds||[]).filter((id:string)=>!manifest.sources.some(item=>item.references.some(ref=>ref.fileId===id)));
  if(unregisteredPaths.length || unregisteredIds.length)
    throw Error('子任务的原件、索引和参考材料必须全部登记在项目清单中；未登记引用：'+
      JSON.stringify({inputFiles:unregisteredPaths.slice(0,6),inputFileIds:unregisteredIds.slice(0,6)})+
      '。按清单 references 选择参数：fileId 对应 inputFileIds，path 对应 inputFiles；附件物化后的 input/ 路径仅供工具读取。Skill 和连接器沿父任务固定资源快照自动加载，直接从子任务资源目录使用。');
  for (const other of manifest.sources) {
    if (other.sourceId !== source.sourceId && other.disposition !== 'reference' && other.references.some(ref =>
      ref.path ? (spec.inputFiles || []).map((path:string)=>path.replaceAll('\\','/')).includes(ref.path) : (spec.inputFileIds || []).includes(ref.fileId)))
      throw Error('一项子任务只能处理一份原图；其他原图需单独派发，参考资料需先登记为 reference');
  }
  const existing = (await tx.query("SELECT id FROM tasks WHERE parent_task_id=$1 AND subtask_spec->>'sourceId'=$2 AND coordination_id=$3", [parent.id,source.sourceId,parent.coordination_id])).rows[0];
  if (existing && existing.id !== spec.retryOf) throw Error(`该原图已有子任务 ${existing.id}；请等待或用 retryOf 恢复原任务`);
  if (spec.retryOf && !existing) throw Error('恢复任务与原图 sourceId 不匹配');
  return source;
}
import {retainTaskFiles,manifestFileIds} from './task-file-references.js';
