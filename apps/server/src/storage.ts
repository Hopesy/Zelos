import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile, rename, link, rm, lstat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
const paths = createRequire(import.meta.url)('../storage-layout.cjs');
export { paths as storage };

/** Immutable, account-scoped content. Publish only after the bytes reach disk. */
export async function putObject(root: string, owner: string, bytes: Uint8Array) {
  const hash = createHash('sha256').update(bytes).digest('hex');
  const path = objectPath(root, owner, hash);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600, flush: true });
    try { await link(temporary, path); }
    catch (error: any) {
      if (error.code !== 'EEXIST') throw error;
      const existing = await readFile(path);
      if (existing.length !== bytes.length || createHash('sha256').update(existing).digest('hex') !== hash) throw Error('对象存储校验失败');
    }
  } finally { await rm(temporary, { force: true }); }
  return { hash, size: bytes.length, path };
}
export function objectPath(root: string, owner: string, hash: string) {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw Error('对象摘要无效');
  // Local history can retain several account identities; keep their objects isolated too.
  return join(paths.account(root, owner), 'objects', ...(paths.readLayout(root)?.scope === 'accounts' ? [] : [paths.segment(owner)]), 'sha256', hash.slice(0, 2), hash);
}
export async function readObject(root: string, owner: string, hash: string) {
  const path = objectPath(root, owner, hash);
  if ((await lstat(path)).isSymbolicLink()) throw Error('对象文件类型无效');
  const bytes = await readFile(path);
  if (createHash('sha256').update(bytes).digest('hex') !== hash) throw Error('对象内容已损坏');
  return bytes;
}
export async function atomicFile(path: string, value: unknown) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true });
    for(let attempt=0;;attempt++){
      try{await rename(temporary,path);break;}
      catch(error:any){if(process.platform!=='win32'||!['EPERM','EACCES','EBUSY'].includes(error.code)||attempt>=20)throw error;await delay(25+attempt*10);}
    }
  }
  finally { await rm(temporary, { force: true }); }
}
