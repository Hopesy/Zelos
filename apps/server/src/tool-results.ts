import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { Database, type Sql } from './database.js';
import { CommandLogs } from './command-logs.js';
import { storage, putStoredFile, readObject } from './storage.js';
import { StorageWriteError } from './storage-errors.mjs';

import { redactDiagnosticText } from './agent-observation.js';

type Part = { type: 'text'; text: string; storageFailure?: { code: string; retryable: boolean } } | { type: 'image' | 'file'; asset: string; mime: string; name: string; size: number }
  | { type: 'link'; uri: string; name: string };
type Asset = { id: string; mime: string; name: string; data: string };
const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const link = (value: unknown) => { try { const uri = new URL(String(value)); return ['https:', 'http:'].includes(uri.protocol) ? uri.href : null; } catch { return null; } };

/** Public archive, independent of the bounded event diagnostics and native Pi
 * transcript. Binary blocks are served separately; neither SSE nor JSON logs
 * contain Base64 payloads. Never open a path supplied in a tool result. */
export function prepareToolResult(result: unknown, secrets: string[] = []) {
  const assets: Asset[] = [], seen = new WeakSet<object>(), hashes = new Map<string, Asset>();
  // PostgreSQL text/JSONB cannot contain NUL or unpaired UTF-16 surrogates.
  // Keep control bytes visibly escaped rather than failing an already-run tool.
  const clean = (value: string) => redactDiagnosticText(value, secrets).replace(/[\uD800-\uDFFF]/gu, '\uFFFD').replaceAll('\0', '\\u0000');
  const binary = (data: string, mime: string): Part => {
    const bytes = Buffer.from(data, 'base64'), hash = createHash('sha256').update(bytes).update(mime).digest('hex');
    let asset = hashes.get(hash);
    if (!asset) {
      const extension = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' } as Record<string, string>)[mime] || 'bin';
      asset = { id: randomUUID(), mime, name: `result-${assets.length + 1}.${extension}`, data: bytes.toString('base64') };
      hashes.set(hash, asset); assets.push(asset);
    }
    return { type: imageTypes.has(mime) ? 'image' : 'file', asset: asset.id, mime, name: asset.name, size: bytes.length };
  };
  const visit = (value: any): any => {
    if (typeof value === 'string') return clean(value);
    if (!value || typeof value !== 'object') return value;
    if (seen.has(value)) return '[循环引用]';
    seen.add(value);
    try {
      if (typeof value.data === 'string' && ['image', 'audio'].includes(value.type)) return binary(value.data, String(value.mimeType || 'application/octet-stream'));
      if (typeof value.blob === 'string' && typeof value.uri === 'string') return { ...binary(value.blob, String(value.mimeType || 'application/octet-stream')), uri: clean(value.uri) };
      if (Array.isArray(value)) return value.map(visit);
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [clean(key),
        /^(?:api[_-]?key|password|authorization|secret|access[_-]?token|cookie)$/i.test(key) ? '[REDACTED]' : visit(item)]));
    } finally { seen.delete(value); }
  };
  const safe = visit(result), parts: Part[] = [];
  for (const item of Array.isArray(safe?.content) ? safe.content : []) {
    if (item.type === 'text' && typeof item.text === 'string') parts.push({ type: 'text', text: item.text });
    else if (['image', 'file'].includes(item.type) && item.asset) parts.push(item);
    else if (item.type === 'resource_link') {
      const uri = link(item.uri); parts.push(uri ? { type: 'link', uri, name: String(item.title || item.name || uri) } : { type: 'text', text: String(item.uri || '') });
    } else if (item.type === 'resource' && item.resource) {
      if (item.resource.asset) parts.push(item.resource);
      else if (typeof item.resource.text === 'string') parts.push({ type: 'text', text: item.resource.text });
    }
  }
  const raw = JSON.stringify(safe ?? null, null, 2) ?? 'null';
  if (!parts.length) parts.push({ type: 'text', text: raw });
  const text = parts.filter((part): part is Extract<Part, { type: 'text' }> => part.type === 'text').map(part => part.text).join('\n\n');
  return { parts, assets, raw, text, structured: safe?.structuredContent === undefined ? null : JSON.stringify(safe.structuredContent, null, 2) };
}

/** Preserve the small diagnostic receipt when host admission refuses an optional binary asset. */
function reportUnavailableAssets(prepared: ReturnType<typeof prepareToolResult>, failures: Map<string, StorageWriteError>) {
  const visit = (value: any): any => {
    if (!value || typeof value !== 'object') return value;
    const failure = typeof value.asset === 'string' ? failures.get(value.asset) : undefined;
    if (failure && ['image', 'file'].includes(value.type)) return { type: 'text',
      text: `工具附件暂未保存（${failure.code}）。${failure.message}。释放空间或调整预算后可重新生成附件。`,
      storageFailure: { code: failure.code, retryable: failure.retryable } };
    return Array.isArray(value) ? value.map(visit) : Object.fromEntries(Object.entries(value).map(([key, item]) => [key, visit(item)]));
  };
  const parts = visit(prepared.parts) as Part[];
  return { ...prepared, parts, assets: prepared.assets.filter(asset => !failures.has(asset.id)),
    raw: JSON.stringify(visit(JSON.parse(prepared.raw)), null, 2),
    structured: prepared.structured === null ? null : JSON.stringify(visit(JSON.parse(prepared.structured)), null, 2),
    text: parts.filter((part): part is Extract<Part, { type: 'text' }> => part.type === 'text').map(part => part.text).join('\n\n') };
}

@Injectable()
export class ToolResults {
  constructor(@Inject(Database) private db: Database, @Inject(CommandLogs) private logs: CommandLogs) {}
  async save(taskId: string, runId: string, callId: string, name: string, result: unknown, secrets: string[], sql?: Sql) {
    let prepared = prepareToolResult(result, secrets);
    const id = randomUUID(), unavailable = new Map<string, StorageWriteError>();
    const save = async (tx: Sql) => {
      const previous = (await tx.query('SELECT id,parts,output,structured FROM tool_results WHERE task_id=$1 AND run_id=$2 AND call_id=$3', [taskId, runId, callId])).rows[0];
      if (previous) {
        prepared = { ...prepared, parts: previous.parts, text: previous.output, structured: previous.structured };
        return previous.id;
      }
      await tx.query('INSERT INTO tool_results(id,task_id,run_id,call_id,name,parts,output,raw,structured) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [id, taskId, runId, callId, name, JSON.stringify(prepared.parts), prepared.text, prepared.raw, prepared.structured]);
      const owner=prepared.assets.length&&storage.unified(this.db.config.dataDir)?(await tx.query('SELECT owner_id FROM tasks WHERE id=$1',[taskId])).rows[0]?.owner_id:undefined;
      for (const asset of prepared.assets) {
        let object;
        try { object=owner?await putStoredFile(this.db.config.dataDir,owner,Buffer.from(asset.data,'base64')):undefined; }
        catch (error) { if (!(error instanceof StorageWriteError)) throw error; unavailable.set(asset.id, error); continue; }
        await tx.query('INSERT INTO tool_result_assets(id,result_id,mime,name,data,object_hash) VALUES($1,$2,$3,$4,$5,$6)', [asset.id, id, asset.mime, asset.name, object?'':asset.data,object?.hash||null]);
      }
      if (unavailable.size) {
        prepared = reportUnavailableAssets(prepared, unavailable);
        await tx.query('UPDATE tool_results SET parts=$2,output=$3,raw=$4,structured=$5 WHERE id=$1',
          [id, JSON.stringify(prepared.parts), prepared.text, prepared.raw, prepared.structured]);
      }
      return id;
    };
    const stored = sql ? await save(sql) : await this.db.transaction(save);
    const storageWarnings = [...new Set(prepared.parts.flatMap(part => part.type === 'text' && part.storageFailure ? [part.storageFailure.code] : []))];
    return { url: `/tasks/${taskId}/tool-results/${stored}`, parts: prepared.parts.length,
      images: prepared.parts.filter(part => part.type === 'image').length, characters: prepared.text.length, hasStructured: prepared.structured !== null,
      ...(storageWarnings.length ? { storageWarnings } : {}) };
  }
  async row(taskId: string, id: string) {
    const row = await this.db.one('SELECT * FROM tool_results WHERE id=$1 AND task_id=$2', [id, taskId]);
    if (!row) throw new NotFoundException('工具结果不存在，旧记录可能仅保留了日志摘要');
    return row;
  }
  async page(taskId: string, id: string, query: Record<string, string>) {
    const row = await this.row(taskId, id), offset = Number(query.offset || 0);
    if (!Number.isSafeInteger(offset) || offset < 0) throw new BadRequestException('结果分页位置无效');
    if (query.view && ['text', 'json', 'structured'].includes(query.view)) {
      const value: string = query.view === 'json' ? row.raw : query.view === 'structured' ? row.structured ?? '' : row.output;
      const end = Math.min(offset + 32000, value.length);
      return { text: value.slice(offset, end), offset, totalCharacters: value.length, nextOffset: end < value.length ? end : null };
    }
    const parts = row.parts as Part[], end = Math.min(offset + 20, parts.length);
    const details = JSON.parse(row.raw)?.details;
    return { parts: parts.slice(offset, end).map((part, index) => part.type === 'text' ? { ...part, index: offset + index,
      text: part.text.length > 8000 ? part.text.slice(0, 2000) + '\n…\n' + part.text.slice(-6000) : part.text,
      truncated: part.text.length > 8000, totalCharacters: part.text.length } : { ...part, index: offset + index,
      ...('asset' in part ? { url: `/api/tasks/${taskId}/tool-results/${id}/assets/${part.asset}` } : {}) }),
      nextOffset: end < parts.length ? end : null, totalParts: parts.length, hasStructured: row.structured !== null, characters: row.output.length,
      sourceTruncated: details?.truncation?.truncated === true,
      commandLog: await this.logs.reference(row.task_id, row.run_id, row.call_id) };
  }
  async asset(taskId: string, id: string, assetId: string) {
    const asset = await this.db.one('SELECT a.*,t.owner_id FROM tool_result_assets a JOIN tool_results r ON r.id=a.result_id JOIN tasks t ON t.id=r.task_id WHERE a.id=$1 AND r.id=$2 AND r.task_id=$3', [assetId, id, taskId]);
    if (!asset) throw new NotFoundException('工具附件不存在');
    return { ...asset, inline: imageTypes.has(asset.mime), bytes: asset.object_hash ? await readObject(this.db.config.dataDir,asset.owner_id,asset.object_hash) : Buffer.from(asset.data, 'base64') };
  }
}
