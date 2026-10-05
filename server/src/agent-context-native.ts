import { createHash } from 'node:crypto';
import { findPackageJSON } from 'node:module';
import { open } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildSessionProjection, CURRENT_SESSION_VERSION, parseSessionEntries, type SessionEntry, type CompactionResult } from '@earendil-works/pi-coding-agent';
import { redactModelSecrets } from './model-headers.js';
import { contextBreakdown } from './context-breakdown.js';

// Pin preparation and estimates to the installed Pi implementation.
const sdkDist = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
const { prepareCompaction, estimateProjectedContextTokens } = await import(pathToFileURL(join(sdkDist, 'core/compaction/compaction.js')).href);
const sdkAiRoot = dirname(findPackageJSON('@earendil-works/pi-ai', import.meta.resolve('@earendil-works/pi-coding-agent'))!);
const { getCurrentSystemMessage } = await import(pathToFileURL(join(sdkAiRoot, 'dist/utils/transcript.js')).href);
export function projectedContext(projection: ReturnType<typeof buildSessionProjection>, branch: SessionEntry[], window: number) {
  const estimate = estimateProjectedContextTokens(projection, branch);
  return { tokens: estimate.usageTokens > 0 ? estimate.tokens : null, estimatedTokens: estimate.tokens,
    contextWindow: window, percent: estimate.tokens / window * 100,
    estimated: estimate.usageTokens === 0 || estimate.trailingTokens > 0,
    breakdown: contextBreakdown(projection.messages, getCurrentSystemMessage(projection.messages), estimate.tokens) };
}
export const contextHash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
export const contextSettings = (window: number) => ({ enabled: true, reserveTokens: Math.min(8192, Math.floor(window / 4)), keepRecentTokens: Math.min(12000, Math.floor(window / 3)) });
export async function readNativeContext(path: string, window: number) {
  const handle = await open(path, 'r');
  let bytes: Buffer;
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.size > 64 * 1024 * 1024) throw Error('原生会话超过 64 MiB 或不是普通文件，请先检查会话记录');
    bytes = Buffer.alloc(before.size + 1);
    let used = 0;
    while (used < bytes.length) { const part = await handle.read(bytes, used, bytes.length - used, used); if (!part.bytesRead) break; used += part.bytesRead; }
    const after = await handle.stat();
    if (used !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw Error('原生会话正在变化，请稍后刷新');
    bytes = bytes.subarray(0, used);
  } finally { await handle.close(); }
  const text = new TextDecoder('utf-8', { fatal:true }).decode(bytes);
  try { for (const line of text.split('\n')) if (line.trim()) JSON.parse(line); }
  catch { throw Error('原生会话包含损坏的 JSONL 记录，请先检查记录'); }
  const raw = parseSessionEntries(text);
  if (raw[0]?.type !== 'session' || raw[0].version !== CURRENT_SESSION_VERSION) throw Error('原生会话格式需要更新，请先继续该任务后再压缩');
  const entries = raw.filter((entry): entry is SessionEntry => entry.type !== 'session');
  const byId = new Map(entries.map(entry => [entry.id, entry])), seen = new Set<string>(), branch: SessionEntry[] = [];
  if (byId.size !== entries.length) throw Error('原生会话包含重复条目，请先核对记录');
  let current = entries.at(-1);
  while (current) {
    if (!current.id || seen.has(current.id)) throw Error('原生会话条目关系无效');
    seen.add(current.id); branch.unshift(current);
    if (current.parentId && !byId.has(current.parentId)) throw Error('原生会话缺少祖先条目');
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  const projection = buildSessionProjection(branch), estimate = estimateProjectedContextTokens(projection, branch);
  return { bytes, version:contextHash(bytes), branch, projection, estimate,
    context:projectedContext(projection, branch, window),
    canCompact: !!prepareCompaction(branch, contextSettings(window)),
  };
}
export function publicCompaction(result: CompactionResult | undefined, secrets: string[]) {
  if (!result) return undefined;
  const summary = redactModelSecrets(result.summary, secrets);
  return { summary:summary.slice(0, 64000), summaryTruncated:summary.length > 64000, firstKeptEntryId:result.firstKeptEntryId,
    tokensBefore:result.tokensBefore, estimatedTokensAfter:result.estimatedTokensAfter,
    usage:result.usage ? { input:result.usage.input, output:result.usage.output, cacheRead:result.usage.cacheRead, cacheWrite:result.usage.cacheWrite } : undefined };
}
