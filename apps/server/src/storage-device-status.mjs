import { statfs } from 'node:fs/promises';
import { safeStorageDirectory } from './storage-ledger.mjs';
import { accountStorageStatus } from './storage-account-status.mjs';
import { storageFailure } from './storage-errors.mjs';

const number = value => value === null ? null : Number.isSafeInteger(value) && value >= 0 ? value : (() => { throw Error('Invalid device storage amount'); })();
const timestamp = value => value === null ? null : typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : (() => { throw Error('Invalid device storage time'); })();

/** Rebuild the transport projection from fixed fields; discard paths, identity,
 * arbitrary labels and oversized lists reported by remote executors. */
export function normalizeDeviceStorageStatus(value) {
  if(value?.version!==1||value.source!=='executor-read-only'||!['ready','stale','unmeasured','uninitialized','unavailable'].includes(value.account?.status))throw Error('Invalid device storage report');
  const account=value.account,volume=value.workspaceVolume;
  if(!volume)throw Error('Missing device volume');
  const pressure=(Array.isArray(account.pressure)?account.pressure:[]).slice(0,16).map(item=>{
    if(!['normal','warning','blocked','unknown'].includes(item.state)||!['eligible','refuse'].includes(item.admission)||!item.volume?.thresholds)throw Error('Invalid device pressure');
    const v=item.volume,failure=storageFailure({code:'STORAGE_BUDGET_EXCEEDED',details:{reasons:item.reasons,pressure:item}});
    return {state:item.state,admission:item.admission,mode:'snapshot-not-reservation',reasons:failure.reasons,
      volume:{state:['normal','warning','blocked','unknown'].includes(v.state)?v.state:'unknown',availableBytes:number(v.availableBytes),reservedBytes:number(v.reservedBytes),measuredAt:timestamp(v.measuredAt),source:'filesystem-statfs-bavail',
        thresholds:{reserveBytes:number(v.thresholds.reserveBytes),warningBytes:number(v.thresholds.warningBytes),resumeBytes:number(v.thresholds.resumeBytes)}},
      recovery:{automaticRetry:false,recheckBeforeWrite:true,conditions:failure.conditions}};
  });
  const usage=account.usage;
  return {version:1,source:'executor-read-only',measuredAt:timestamp(value.measuredAt),
    account:{status:account.status,budget:account.budget?{bytes:number(account.budget.bytes),files:number(account.budget.files)}:null,
      usage:usage?{bytes:number(usage.bytes),files:number(usage.files),reservedBytes:number(usage.reservedBytes),reservedFiles:number(usage.reservedFiles),measuredAt:timestamp(usage.measuredAt)}:null,
      pressure,volumeCount:Number.isSafeInteger(account.volumeCount)&&account.volumeCount>=pressure.length&&account.volumeCount<=1024?account.volumeCount:Array.isArray(account.pressure)?Math.min(1024,account.pressure.length):0},
    workspaceVolume:{availableBytes:number(volume.availableBytes),totalBytes:number(volume.totalBytes),source:'filesystem-statfs-bavail',scope:'authorized-workspace-volume',measurement:'shared-volume-observation',physicalReclaimedBytes:null}};
}

/** Authorized host query. It deliberately avoids executor binding, directory
 * enrollment, receipt publication and recovery so full storage remains readable. */
export async function executorStorageStatus(home, ownerId, projectRoot) {
  await safeStorageDirectory(projectRoot);
  const disk = await statfs(projectRoot, { bigint: true });
  const availableBytes = Number(disk.bavail * disk.bsize), totalBytes = Number(disk.blocks * disk.bsize);
  if (![availableBytes, totalBytes].every(value => Number.isSafeInteger(value) && value >= 0)) throw Error('Invalid device volume measurement');
  const account = await accountStorageStatus(home, ownerId, { includeRecovery: false }).catch(error => {
    if (error.code === 'ENOENT') return { status: 'uninitialized', usage: null, pressure: [] };
    throw error;
  });
  return normalizeDeviceStorageStatus({ version: 1, source: 'executor-read-only', measuredAt: new Date().toISOString(), account,
    workspaceVolume: { availableBytes, totalBytes } });
}
