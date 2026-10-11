import { createHash } from 'node:crypto';
import { findPackageJSON } from 'node:module';
import { copyFile, open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { readSessionJsonl, sessionFileHash } from './session-jsonl.js';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildSessionProjection, CURRENT_SESSION_VERSION, parseSessionEntries, type SessionEntry, type CompactionResult } from '@earendil-works/pi-coding-agent';
import { redactModelSecrets } from './model-headers.js';
import { contextBreakdown } from './context-breakdown.js';
import { contextSettings } from './agent-policy.js';
import {savedContextWindow,type CapacityIdentity} from './provider-capacity.js';

// Pin preparation and estimates to the installed Pi implementation.
const sdkDist = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
const { prepareCompaction, estimateProjectedContextTokens } = await import(pathToFileURL(join(sdkDist, 'core/compaction/compaction.js')).href);
const sdkAiRoot = dirname(findPackageJSON('@earendil-works/pi-ai', import.meta.resolve('@earendil-works/pi-coding-agent'))!);
const { getCurrentSystemMessage } = await import(pathToFileURL(join(sdkAiRoot, 'dist/utils/transcript.js')).href);
export function projectedToolNames(projection: ReturnType<typeof buildSessionProjection>): string[] {
  return (getCurrentSystemMessage(projection.messages)?.toolsAdded || []).map((tool: {name:string}) => tool.name);
}
export function projectedContext(projection: ReturnType<typeof buildSessionProjection>, branch: SessionEntry[], window: number) {
  const estimate = estimateProjectedContextTokens(projection, branch);
  const compact=branch.findLastIndex(entry=>entry.type==='compaction');
  const used=new Set(projection.entries.filter(entry=>entry.messages.some(message=>message.role==='assistant'&&!['error','aborted'].includes(message.stopReason)&&message.usage.input+message.usage.cacheRead+message.usage.cacheWrite>0)).map(entry=>entry.sourceEntry.id));
  const unknown=compact>=0&&!branch.slice(compact+1).some(entry=>used.has(entry.id));
  return { tokens: unknown ? null : estimate.tokens, estimatedTokens: estimate.tokens, status:unknown?'pending':'ready',
    contextWindow: window, percent: unknown?null:estimate.tokens / window * 100,
    estimated: estimate.usageTokens === 0 || estimate.trailingTokens > 0,
    breakdown: unknown?undefined:contextBreakdown(projection.messages, getCurrentSystemMessage(projection.messages), estimate.tokens) };
}
export const contextHash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
export { contextSettings } from './agent-policy.js';
export async function readNativeContext(path: string, window: number,settings=contextSettings(window),identity?:CapacityIdentity) {
  const snapshot = await readSessionJsonl(path), raw = snapshot.entries as ReturnType<typeof parseSessionEntries>;
  if (raw[0]?.type !== 'session' || raw[0].version !== CURRENT_SESSION_VERSION) throw Error('原生会话格式需要更新，请先继续该任务后再操作');
  const entries = raw.filter((entry): entry is SessionEntry => entry.type !== 'session');
  const byId = new Map(entries.map(entry => [entry.id, entry])), seen = new Set<string>(), branch: SessionEntry[] = [];
  if (byId.size !== entries.length) throw Error('原生会话包含重复条目，请先核对记录');
  // Validate every branch before handing entries to Pi's tolerant in-memory
  // loader: it can otherwise normalize a damaged off-branch parent silently.
  const checked=new Set<string>();
  for(const entry of entries){const chain=new Set<string>();let node:SessionEntry|undefined=entry;
    while(node&&!checked.has(node.id)){if(!node.id||chain.has(node.id))throw Error('原生会话条目关系无效');chain.add(node.id);if(node.parentId&&!byId.has(node.parentId))throw Error('原生会话缺少祖先条目');node=node.parentId?byId.get(node.parentId):undefined;}
    for(const id of chain)checked.add(id);
  }
  let current = entries.at(-1);
  while (current) {
    if (!current.id || seen.has(current.id)) throw Error('原生会话条目关系无效');
    seen.add(current.id); branch.push(current);
    if (current.parentId && !byId.has(current.parentId)) throw Error('原生会话缺少祖先条目');
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  branch.reverse();
  const effectiveWindow=savedContextWindow(branch,identity,window);
  if(effectiveWindow<window){window=effectiveWindow;settings={...settings,reserveTokens:Math.min(settings.reserveTokens,Math.floor(window/3)),keepRecentTokens:Math.min(settings.keepRecentTokens,Math.floor(window/3))};}
  const projection = buildSessionProjection(branch), estimate = estimateProjectedContextTokens(projection, branch);
  return { entries:raw, version:snapshot.version, size:snapshot.size, branch, projection, estimate,
    copyTo:async(target:string)=>{await copyFile(path,target,constants.COPYFILE_EXCL);const file=await open(target,'r+');try{await file.chmod(0o600);await file.sync();}finally{await file.close();}if(await sessionFileHash(target)!==snapshot.version)throw Error('原生会话正在变化，未提交维护操作');},
    context:projectedContext(projection, branch, window),
    canCompact: !!prepareCompaction(branch, settings),
  };
}
export function publicCompaction(result: CompactionResult | undefined, secrets: string[]) {
  if (!result) return undefined;
  const summary = redactModelSecrets(result.summary, secrets);
  return { summary:summary.slice(0, 64000), summaryTruncated:summary.length > 64000, firstKeptEntryId:result.firstKeptEntryId,
    tokensBefore:result.tokensBefore, estimatedTokensAfter:result.estimatedTokensAfter,
    usage:result.usage ? { input:result.usage.input, output:result.usage.output, cacheRead:result.usage.cacheRead, cacheWrite:result.usage.cacheWrite,zelosBillingId:(result.usage as any).zelosBillingId } : undefined };
}
