import { createHash } from 'node:crypto';
import { copyFile, lstat, mkdir, readFile, writeFile } from './guarded-fs.mjs';
import { dirname } from 'node:path';
import { workspacePath } from './workspace.js';
import type { ProjectSource } from './project-sources.js';

export type SubtaskScope = { parent_task_id?: string | null; subtask_spec?: { workspace?: string; inputFiles?: string[]; retryOf?: string; workspaceLayout?: number; source?:ProjectSource } | null };
export function isolatedSubtask(task: SubtaskScope) {
  return !!task.parent_task_id && task.subtask_spec?.workspace === 'isolated';
}
export function subtaskDirectory(id: string, spec?: {workspaceLayout?:number}|null) {
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw Error('子任务标识无效');
  return (spec?.workspaceLayout||0)>=2 ? `.zelos/runtime/tasks/${id}` : `.zelos-tasks/${id}`;
}
/** Copy only explicit regular files. Never share writable originals or copy a project recursively. */
export async function prepareSubtaskWorkspace(parentRoot: string, id: string, inputFiles: string[], signal?: AbortSignal, retryOf?: string, projectSource?: ProjectSource, workspaceLayout?:number, destinationRoot?:string, previousRoot?:string, sourcePath?:(path:string)=>Promise<string>) {
  subtaskDirectory(id,{workspaceLayout});
  const root = destinationRoot || await workspacePath(parentRoot, subtaskDirectory(id,{workspaceLayout}));
  await mkdir(root, { recursive: true });
  const receipt = await workspacePath(root, 'subtask-inputs.json');
  const previous = await readFile(receipt, 'utf8').then(JSON.parse).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; });
  if (previous) {
    if (projectSource && (previous.source?.sourceId !== projectSource.sourceId || previous.source?.sha256 !== projectSource.sha256)) throw Error('原图身份与子任务输入快照不一致');
    if (previous.retryOf !== retryOf) throw Error('子任务输入快照与补跑来源冲突');
    if (JSON.stringify(previous.files.map((file: any) => file.source)) !== JSON.stringify(inputFiles)) throw Error('子任务输入快照与派发参数冲突');
    for (const file of previous.files) {
      signal?.throwIfAborted();
      const path = await workspacePath(root,file.path);
      if (!(await lstat(path)).isFile() || createHash('sha256').update(await readFile(path)).digest('hex')!==file.sha256)
        throw Error(`子任务输入快照缺失或已变更：${file.source}；请核对后新建尝试`);
      if (projectSource?.references.some(ref => ref.path === file.source.replaceAll('\\','/')) && (file.sha256 !== projectSource.sha256 || file.bytes !== projectSource.bytes))
        throw Error('原图快照与项目清单哈希不一致');
    }
    return root;
  }
  // A retry reads the previous attempt's verified snapshot, never a possibly
  // changed original. A missing snapshot needs a new explicitly chosen input.
  const priorRoot = retryOf ? previousRoot || await workspacePath(parentRoot, subtaskDirectory(retryOf,{workspaceLayout})) : undefined;
  const prior = priorRoot && inputFiles.length ? JSON.parse(await readFile(await workspacePath(priorRoot, 'subtask-inputs.json'), 'utf8')) : undefined;
  if (prior && JSON.stringify(prior.files.map((file: any) => file.source)) !== JSON.stringify(inputFiles)) throw Error('补跑输入与原任务快照不一致');
  const files = [];
  for (const source of inputFiles) {
    signal?.throwIfAborted();
    const old = prior?.files.find((file: any) => file.source === source);
    const path = priorRoot ? await workspacePath(priorRoot,old?.path || source) : sourcePath ? await sourcePath(source) : await workspacePath(parentRoot,source);
    if (!(await lstat(path)).isFile()) throw Error(`子任务输入必须是文件：${source}`);
    const target = await workspacePath(root, `input/${source}`);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(path, target);
    const bytes = await readFile(target);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (projectSource?.references.some(ref => ref.path === source.replaceAll('\\','/')) && (sha256 !== projectSource.sha256 || bytes.length !== projectSource.bytes))
      throw Error(`原图已变化：${source}；请重新建立项目来源，不能沿用旧身份`);
    if (old && sha256 !== old.sha256) throw Error(`原任务输入快照已变更：${source}，不能作为同一原图补跑`);
    files.push({ source, path: `input/${source}`, bytes: bytes.length, sha256 });
  }
  signal?.throwIfAborted();
  await writeFile(receipt, JSON.stringify({ version: 1, taskId: id, retryOf, files, ...(projectSource ? { source: projectSource } : {}) }, null, 2));
  return root;
}
