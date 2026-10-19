import { lstat, open, readdir } from './guarded-fs.mjs';
import { basename } from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';

const path = z.string().min(1).max(240).refine(value => !value.split(/[\\/]/).some(part => !part || part === '.' || part === '..' || /[:\x00-\x1f]/.test(part)), '文件路径无效');
export const contextRequest = z.discriminatedUnion('action', [
  z.object({ action: z.literal('search'), query: z.string().max(200) }).strict(),
  z.object({ action: z.literal('attach'), path }).strict(),
]);
const excluded = new Set(['.git', 'node_modules', '.venv', '__pycache__', '.cache', '.zelos', '.zelos-input', '.zelos-review', '.zelos-preview']);

/** Metadata-only filename discovery. Never follow links or execute a shell. */
export async function searchWorkspaceContext(guard: (path: string) => Promise<string>, query: string, signal: AbortSignal) {
  const needle = query.trim().replaceAll('\\', '/').toLocaleLowerCase(), directories = [''];
  const entries: { path: string; name: string; size: number }[] = [];
  let visited = 0, truncated = false;
  while (directories.length && !truncated) {
    signal.throwIfAborted(); const prefix = directories.shift()!;
    let children;
    try { children = await readdir(await guard(prefix || '.'), { withFileTypes: true }); }
    catch (error: any) { if (error.code === 'ENOENT') continue; throw error; }
    children.sort((a, b) => a.name.localeCompare(b.name));
    for (const child of children) {
      signal.throwIfAborted();
      if (++visited > 50000) { truncated = true; break; }
      if (child.isSymbolicLink() || excluded.has(child.name)) continue;
      const candidate = prefix ? `${prefix}/${child.name}` : child.name;
      if (candidate.length > 240) continue;
      if (child.isDirectory()) { directories.push(candidate); continue; }
      if (!child.isFile() || !candidate.toLocaleLowerCase().includes(needle)) continue;
      try {
        const target = await guard(candidate), info = await lstat(target);
        if (!info.isFile() || info.isSymbolicLink()) continue;
        if (entries.length >= 40) { truncated = true; break; }
        entries.push({ path: candidate, name: child.name, size: info.size });
      } catch (error: any) { if (error.code !== 'ENOENT') throw error; }
    }
  }
  signal.throwIfAborted();
  entries.sort((a, b) => Number(!a.name.toLocaleLowerCase().startsWith(needle)) - Number(!b.name.toLocaleLowerCase().startsWith(needle)) || a.path.localeCompare(b.path));
  return { entries, truncated };
}

/** Freeze an explicitly selected file; metadata lookup alone never reads bytes. */
export async function readWorkspaceContext(guard: (path: string) => Promise<string>, path: string, signal: AbortSignal,limit=20*1024*1024) {
  const target = await guard(path), before = await lstat(target, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink()) throw Error('只能选择普通文件');
  if (before.size > limit) throw Error(`文件不能超过 ${Math.floor(limit/1024/1024)} MB`);
  const handle = await open(target, 'r');
  try {
    const opened = await handle.stat({ bigint: true });
    if (opened.ino !== before.ino || opened.dev !== before.dev || opened.ctimeNs !== before.ctimeNs) throw Error('文件已变化，请重新选择');
    const buffer = Buffer.alloc(Number(before.size) + 1); let used = 0;
    while (used < buffer.length) { signal.throwIfAborted(); const value = await handle.read(buffer, used, buffer.length - used, used); if (!value.bytesRead) break; used += value.bytesRead; }
    await guard(path); signal.throwIfAborted();
    const after = await lstat(target, { bigint: true }), final = await handle.stat({ bigint: true });
    if (BigInt(used) !== before.size || after.ino !== before.ino || after.dev !== before.dev || after.ctimeNs !== before.ctimeNs || final.ctimeNs !== before.ctimeNs) throw Error('文件已变化，请重新选择');
    const bytes = buffer.subarray(0, used);
    return { bytes, info: { path, name: basename(path), size: used, hash: createHash('sha256').update(bytes).digest('hex') } };
  } finally { await handle.close(); }
}
