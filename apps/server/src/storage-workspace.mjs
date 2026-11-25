import { createRequire } from 'node:module';
import { resolve, relative, isAbsolute } from 'node:path';
import { storageLocation, reserveStorageWrite } from './storage-governance.mjs';
import { safeStorageDirectory } from './storage-ledger.mjs';
import {accountStorageMeasurements,storageAccountOwner} from './storage-account-index.mjs';

const layout = createRequire(import.meta.url)('../storage-layout.cjs');
const inside = (root, path) => { const part = relative(root, path); return !isAbsolute(part) && part !== '..' && !part.startsWith('../') && !part.startsWith('..\\'); };

/** Trusted host scope; identifiers come from the authenticated workspace/task record.
 * @param {string} dataDir
 * @param {{ownerId:string,workspaceId:string,taskId?:string}} scope
 * @param {{bytes:number,files?:number,signal?:AbortSignal,taskRoot?:string,operationId?:string,writer?:'host'|'external',external?:object,resume?:boolean,window?:boolean}} options
 */
export async function reserveWorkspaceWrite(dataDir, scope, { bytes, files = 0, signal, taskRoot, operationId, writer = 'host', external, resume, window } = {}) {
  for (const value of Object.values(scope)) layout.segment(value);
  const budgetOwner = storageAccountOwner(dataDir, scope.ownerId), budgetScope = { ...scope, ownerId: budgetOwner };
  const workspace = resolve(layout.workspace(dataDir, scope.ownerId, scope.workspaceId));
  const task = taskRoot ? resolve(taskRoot) : workspace;
  if (!inside(workspace, task)) throw Object.assign(Error('任务写入范围超出所属工作空间'), { code: 'STORAGE_INVALID_SCOPE' });
  await safeStorageDirectory(task, { create: true });
  const location = await storageLocation(dataDir);
  if (!inside(location.root, workspace)) throw Object.assign(Error('工作空间位置超出服务存储范围'), { code: 'STORAGE_INVALID_SCOPE' });
  const measurements = [
    { scope: {}, relativePath: '' },
    ...await accountStorageMeasurements(dataDir,budgetOwner,{workspaceId:scope.workspaceId}),
    { scope: { ownerId: budgetOwner, workspaceId: scope.workspaceId }, relativePath: relative(location.root, workspace) },
    ...(scope.taskId ? [{ scope: budgetScope, relativePath: relative(location.root, task) }] : []),
  ];
  return reserveStorageWrite(dataDir, { bytes, files, scope: budgetScope, signal, operationId, writer, location, measurements, external, resume, window });
}
