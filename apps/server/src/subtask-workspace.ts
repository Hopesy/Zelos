import { createHash } from 'node:crypto';
import { lstat, readFile, open, createReadStream, unlink } from './guarded-fs.mjs';
import { join } from 'node:path';
import { workspacePath } from './workspace.js';
import type { ProjectSource } from './project-sources.js';
import { preparationLock } from './resource-preparation.mjs';
import { writeImmutableStorageFile } from './storage-writes.mjs';
import { safeStorageDirectory } from './storage-ledger.mjs';
import { reserveWorkspaceWrite } from './storage-workspace.mjs';
import { storageWriteError } from './storage-errors.mjs';

type InputBudget = { dataDir: string; ownerId: string; workspaceId: string } | {
  reserve: (request:{bytes:number;files:number;signal?:AbortSignal;taskRoot:string})=>ReturnType<typeof reserveWorkspaceWrite>;
};
type InputFile = { source: string; path: string; bytes: number; sha256: string };
async function hashInput(path: string, expectedBytes?: number, signal?: AbortSignal) {
  const file = await open(path, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1) throw Error('子任务输入文件类型无效');
    const hash = createHash('sha256'), buffer = Buffer.alloc(256 * 1024); let size = 0;
    for (;;) {
      signal?.throwIfAborted(); const part = await file.read(buffer, 0, buffer.length, null); if (!part.bytesRead) break;
      size += part.bytesRead;
      if (expectedBytes !== undefined && size > expectedBytes) throw Error('子任务输入在准备期间发生变化');
      hash.update(buffer.subarray(0, part.bytesRead));
    }
    if (expectedBytes !== undefined && size !== expectedBytes) throw Error('子任务输入在准备期间发生变化');
    return { bytes: size, sha256: hash.digest('hex') };
  } finally { await file.close(); }
}

function validateReceipt(value: any, taskId: string, inputFiles: string[]) {
  if (value?.version !== 1 || value.taskId !== taskId || !Array.isArray(value.files) ||
      value.files.some((file: any) => !file || typeof file.source !== 'string' || file.path !== `input/${file.source}` ||
        !Number.isSafeInteger(file.bytes) || file.bytes < 0 || !/^[a-f0-9]{64}$/.test(file.sha256))) throw Error('子任务输入快照身份或文件清单无效');
  if (JSON.stringify(value.files.map((file: InputFile) => file.source)) !== JSON.stringify(inputFiles)) throw Error('子任务输入快照与派发参数冲突');
}

export type SubtaskScope = { parent_task_id?: string | null; subtask_spec?: { workspace?: string; inputFiles?: string[]; retryOf?: string; workspaceLayout?: number; source?:ProjectSource } | null };
export function isolatedSubtask(task: SubtaskScope) {
  return !!task.parent_task_id && task.subtask_spec?.workspace === 'isolated';
}
export function subtaskDirectory(id: string, spec?: {workspaceLayout?:number}|null) {
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw Error('子任务标识无效');
  return (spec?.workspaceLayout||0)>=2 ? `.zelos/runtime/tasks/${id}` : `.zelos-tasks/${id}`;
}
/** Copy only explicit regular files. Never share writable originals or copy a project recursively. */
export async function prepareSubtaskWorkspace(parentRoot: string, id: string, inputFiles: string[], signal?: AbortSignal, retryOf?: string, projectSource?: ProjectSource, workspaceLayout?:number, destinationRoot?:string, previousRoot?:string, sourcePath?:(path:string)=>Promise<string>, budget?:InputBudget) {
  subtaskDirectory(id,{workspaceLayout});
  const root = destinationRoot || await workspacePath(parentRoot, subtaskDirectory(id,{workspaceLayout}));
  signal?.throwIfAborted(); await safeStorageDirectory(root, { create: true });
  const release = await preparationLock(root, join(root, '.inputs.prepare.lock'), signal);
  try {
  const receipt = await workspacePath(root, 'subtask-inputs.json');
  const previous = await readFile(receipt, 'utf8').then(JSON.parse).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; });
  if (previous) {
    validateReceipt(previous, id, inputFiles);
    if (projectSource && (previous.source?.sourceId !== projectSource.sourceId || previous.source?.sha256 !== projectSource.sha256)) throw Error('原图身份与子任务输入快照不一致');
    if (previous.retryOf !== retryOf) throw Error('子任务输入快照与补跑来源冲突');
    for (const file of previous.files) {
      signal?.throwIfAborted();
      const path = await workspacePath(root,file.path);
      try {
        if (!(await lstat(path)).isFile() || (await hashInput(path, file.bytes, signal)).sha256 !== file.sha256) throw Error('快照摘要发生变化');
      } catch (error) {
        signal?.throwIfAborted();
        throw new Error(`子任务输入快照缺失或已变更：${file.source}；请核对后新建尝试`, { cause: error });
      }
      if (projectSource?.references.some(ref => ref.path === file.source.replaceAll('\\','/')) && (file.sha256 !== projectSource.sha256 || file.bytes !== projectSource.bytes))
        throw Error('原图快照与项目清单哈希不一致');
    }
    return root;
  }
  // A retry reads the previous attempt's verified snapshot, never a possibly
  // changed original. A missing snapshot needs a new explicitly chosen input.
  const priorRoot = retryOf ? previousRoot || await workspacePath(parentRoot, subtaskDirectory(retryOf,{workspaceLayout})) : undefined;
  const prior = priorRoot && inputFiles.length ? JSON.parse(await readFile(await workspacePath(priorRoot, 'subtask-inputs.json'), 'utf8')) : undefined;
  if (prior) validateReceipt(prior, retryOf!, inputFiles);
  const plans: { source: string; path: string; target: string; bytes: number; existing: boolean; old?: InputFile }[] = [];
  const targets = new Set<string>();
  for (const source of inputFiles) {
    signal?.throwIfAborted();
    const old = prior?.files.find((file: any) => file.source === source);
    const path = priorRoot ? await workspacePath(priorRoot,old?.path || source) : sourcePath ? await sourcePath(source) : await workspacePath(parentRoot,source);
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) throw Error(`子任务输入必须是文件：${source}`);
    const target = await workspacePath(root, `input/${source}`);
    const key = process.platform === 'win32' ? target.toLowerCase() : target;
    if (targets.has(key)) throw Error('子任务输入路径重复'); targets.add(key);
    const existing = !!await lstat(target).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; });
    plans.push({ source, path, target, bytes: info.size, existing, old });
  }
  const encode = (files: InputFile[]) => Buffer.from(JSON.stringify({ version: 1, taskId: id, retryOf, files, ...(projectSource ? { source: projectSource } : {}) }, null, 2));
  const estimated = encode(plans.map(plan => ({ source: plan.source, path: `input/${plan.source}`, bytes: plan.bytes, sha256: '0'.repeat(64) })));
  const bytes = plans.reduce((sum, plan) => sum + (plan.existing ? 0 : plan.bytes), estimated.length);
  if (!Number.isSafeInteger(bytes)) throw Error('子任务输入总量超过计量范围');
  let reservedBytes = bytes, reservedFiles = plans.filter(plan => !plan.existing).length + 1;
  const request={bytes,files:reservedFiles,signal,taskRoot:root};
  const reservation = budget ? await ('reserve' in budget ? budget.reserve(request) : reserveWorkspaceWrite(budget.dataDir, { ownerId: budget.ownerId, workspaceId: budget.workspaceId, taskId: id },request)) : undefined;
  const activeSignal = reservation?.signal || signal, created: { path: string; size: number; hash: string }[] = [];
  let completed = false, cleanupFailed = false;
  try {
    const files: InputFile[] = [];
    for (const plan of plans) {
      const actual = await hashInput(plan.path, plan.bytes, activeSignal);
      if (projectSource?.references.some(ref => ref.path === plan.source.replaceAll('\\','/')) && (actual.sha256 !== projectSource.sha256 || actual.bytes !== projectSource.bytes))
        throw Error(`原图已变化：${plan.source}；请重新建立项目来源后重试`);
      if (plan.old && (actual.sha256 !== plan.old.sha256 || actual.bytes !== plan.old.bytes)) throw Error(`原任务输入快照已变更：${plan.source}，请核对补跑来源`);
      await reservation?.check();
      const value = await writeImmutableStorageFile(root, plan.target, () => createReadStream(plan.path, { highWaterMark: 256 * 1024, signal: activeSignal }),
        { expectedHash: actual.sha256, sourceBytes: actual.bytes, signal: activeSignal, admit: async () => {
          // A prior partial file is counted in the measured baseline. If it disappears,
          // reserve its replacement before the publisher opens a new temporary file.
          if (plan.existing) { reservedBytes += plan.bytes; reservedFiles++; await reservation?.ensure(reservedBytes, reservedFiles); }
        } });
      if (value.created) created.push(value);
      files.push({ source: plan.source, path: `input/${plan.source}`, ...actual });
    }
    const encoded = encode(files); await reservation?.ensure(reservedBytes + Math.max(0, encoded.length - estimated.length), reservedFiles);
    await reservation?.check(); activeSignal?.throwIfAborted();
    const value = await writeImmutableStorageFile(root, receipt, encoded, { signal: activeSignal });
    if (value.created) created.push(value);
    completed = true; return root;
  } catch (error: any) {
    cleanupFailed = !!error.storageCleanupRequired;
    for (const file of created.reverse()) {
      try {
        const current = await hashInput(file.path, file.size);
        if (current.sha256 !== file.hash) throw Error('清理前输入文件已变化');
        await unlink(file.path);
      } catch (failure: any) { if (failure.code !== 'ENOENT') cleanupFailed = true; }
    }
    throw storageWriteError(error);
  } finally {
    if (reservation) {
      if (cleanupFailed) await reservation.abandon();
      else await reservation.finish({ actualBytes: completed ? created.reduce((sum, file) => sum + file.size, 0) : 0,
        actualFiles: completed ? created.length : 0, outcome: completed ? 'completed' : activeSignal?.aborted ? 'cancelled' : 'failed' });
    }
  }
  } finally { await release(); }
}
