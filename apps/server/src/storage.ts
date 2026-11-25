import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile, rename, rm, lstat } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { writeImmutableStorageFile } from './storage-writes.mjs';
import { reserveStorageWrite, storageLocation } from './storage-governance.mjs';
import { storageWriteError } from './storage-errors.mjs';
import {accountStorageMeasurements,storageAccountOwner} from './storage-account-index.mjs';
const paths = createRequire(import.meta.url)('../storage-layout.cjs');
export { paths as storage };

/** Immutable, account-scoped content. Publish only after the bytes reach disk. */
export async function putObject(root: string, owner: string, bytes: Uint8Array) {
  const hash = createHash('sha256').update(bytes).digest('hex');
  const path = objectPath(root, owner, hash);
  return writeImmutableStorageFile(root, path, bytes, { expectedHash: hash });
}
/** Application uploads/results use admission; migration retains the low-level CAS publisher above. */
export async function putStoredFile(root: string, owner: string, bytes: Uint8Array, options: { legacyId?: string; signal?: AbortSignal } = {}) {
  paths.segment(owner);
  const hash = createHash('sha256').update(bytes).digest('hex');
  const path = paths.unified(root) ? objectPath(root, owner, hash)
    : join(root, 'uploads', owner, paths.segment(options.legacyId || randomUUID()));
  const container = join(root, paths.unified(root) ? 'objects' : 'uploads', owner);
  return writeImmutableStorageFile(root, path, bytes, { expectedHash: hash, signal: options.signal, admit: async () => {
    const location = await storageLocation(root), budgetOwner = storageAccountOwner(root, owner), scope = { ownerId: budgetOwner };
    const account=await accountStorageMeasurements(root,budgetOwner);
    if (budgetOwner !== owner) await mkdir(container, { recursive: true, mode: 0o700 });
    return reserveStorageWrite(root, { bytes: bytes.length, files: 1, scope, signal: options.signal, location,
      measurements: [{ scope: {}, relativePath: '' }, ...account, ...(budgetOwner !== owner ? [{ scope, relativePath: relative(location.root, container) }] : [])] });
  } }).catch(error => { throw storageWriteError(error); });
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
