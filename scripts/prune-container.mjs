import { createHash, randomUUID } from 'node:crypto';
import { lstat, readdir, readFile, link, rename, unlink } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import {runtimePruningReason} from './runtime-pruning-policy.mjs';

/** Keep resolution paths/peer contexts intact; share only byte-identical files. */
export async function pruneContainer(target) {
  target = resolve(target);
  const manifest = JSON.parse(await readFile(join(target, 'package.json'), 'utf8'));
  if (!manifest.name?.startsWith('@zelos/')) throw Error('Expected a staged Zelos package');
  const stats = { removedFiles: 0, removedBytes: 0, linkedFiles: 0, sharedBytes: 0, retainedBytes: 0, retainedFiles: 0 };
  const candidates = new Map();
  async function visit(directory,owner) {
    if(/(?:^|[\\/])node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+$/.test(directory)){
      const pkg=await readFile(join(directory,'package.json'),'utf8').then(JSON.parse).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
      owner=pkg?{pkg,directory}:undefined;
    }
    for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = join(directory, entry.name), path = relative(target, file).replaceAll('\\', '/');
      if (entry.isSymbolicLink()) throw Error(`Unexpected link in staged dependency: ${path}`);
      if (entry.isDirectory()) { await visit(file,owner); continue; }
      if (!entry.isFile()) throw Error(`Unexpected staged file: ${path}`);
      const info = await lstat(file);
      // .ts sources are intentionally retained: Pi extensions use jiti/tsx.
      // Preserve licenses and SDK docs that can be referenced at runtime.
      const remove = runtimePruningReason(owner?.pkg,owner?relative(owner.directory,file):entry.name) ||
        /(^|\/)node_modules\/pi-web-access\/pi-web-fetch-demo\.mp4$/.test(path);
      if (remove) { await unlink(file); stats.removedFiles++; stats.removedBytes += info.size; continue; }
      stats.retainedBytes += info.size; stats.retainedFiles++;
      if (!info.size) continue;
      const hash = createHash('sha256').update(await readFile(file)).digest('hex');
      // Executable permissions must match. Module realpaths stay distinct, so
      // separate peer graphs and module identity retain Node's normal semantics.
      const key = `${info.mode & 0o777}:${info.size}:${hash}`, first = candidates.get(key);
      if (!first) { candidates.set(key, { file, ino: info.ino, dev: info.dev }); continue; }
      if (first.ino === info.ino && first.dev === info.dev) { stats.sharedBytes += info.size; continue; }
      const temporary = file + '.dedup-' + randomUUID();
      try {
        await link(first.file, temporary);
        await rename(temporary, file);
      } finally { await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
      stats.linkedFiles++; stats.sharedBytes += info.size;
    }
  }
  await visit(target);
  return { ...stats, uniqueFileBytes: stats.retainedBytes - stats.sharedBytes };
}
