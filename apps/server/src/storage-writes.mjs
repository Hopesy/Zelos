import { createHash, randomUUID } from 'node:crypto';
import { lstat, open, link, rm } from './guarded-fs.mjs';
import { dirname, relative, resolve, isAbsolute } from 'node:path';
import { safeStorageDirectory } from './storage-ledger.mjs';
import { preparationLock } from './resource-preparation.mjs';
import { storageWriteError } from './storage-errors.mjs';
import {publishPrepared} from './resource-preparation.mjs';

export const writeImmutableStorageFile=(root,path,bytes,options={})=>publishStorageFile(root,path,bytes,options,false);
export const replaceStorageFile=(root,path,bytes,options={})=>publishStorageFile(root,path,bytes,options,true);

/** Shared publisher for immutable objects and atomic replacements. Admission covers the temporary copy.
 * @param {string} root
 * @param {string} path
 * @param {Uint8Array|(()=>AsyncIterable<Uint8Array>)} bytes
 * @param {{admit?:()=>Promise<any>,signal?:AbortSignal,expectedHash?:string,sourceBytes?:number,beforePublish?:()=>Promise<void>,mode?:number}} options
 * @param {boolean} replace
 */
async function publishStorageFile(root, path, bytes, { admit, signal, expectedHash = '', sourceBytes,beforePublish,mode=0o600 } = {},replace=false) {
  const streamed = typeof bytes === 'function', sizeBytes = streamed ? (typeof sourceBytes === 'number' ? sourceBytes : NaN) : bytes.length;
  if(!Number.isInteger(mode)||mode<0||mode>0o777)throw Object.assign(Error('文件权限无效'),{code:'STORAGE_INVALID_REQUEST'});
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0 || streamed && !expectedHash) throw Object.assign(Error('流式文件需声明大小和摘要'), { code: 'STORAGE_WRITE_SIZE' });
  const hash = expectedHash || createHash('sha256').update(bytes).digest('hex');
  if (!/^[a-f0-9]{64}$/.test(hash)) throw Object.assign(Error('对象摘要无效'), { code: 'STORAGE_CONTENT_CHANGED' });
  root = resolve(root); path = resolve(path);
  const rel = relative(root, path);
  if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith('../') || rel.startsWith('..\\')) throw Object.assign(Error('文件位置超出存储根'), { code: 'STORAGE_UNSAFE_PATH' });
  signal?.throwIfAborted();
  await safeStorageDirectory(dirname(path), { create: true });
  const release = await preparationLock(root, path + '.write-lock', signal);
  let reservation, published = false, temporaryCreated = false, previous=null;
  const temporary = path + '.' + randomUUID() + '.tmp';
  const matches = async () => {
    const info = await lstat(path).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    previous=info;
    if (!info) return false;
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1)
      throw Object.assign(Error('对象存储校验失败'), { code: 'STORAGE_CONTENT_CHANGED' });
    if(replace&&(process.platform==='win32'?(info.mode&0o200)!==(mode&0o200):(info.mode&0o777)!==mode))return false;
    if(info.size!==sizeBytes){if(replace)return false;throw Object.assign(Error('对象存储校验失败'),{code:'STORAGE_CONTENT_CHANGED'});}
    const file = await open(path, 'r');
    try {
      const actual = createHash('sha256'), buffer = Buffer.alloc(256 * 1024); let size = 0;
      const opened = await file.stat();
      if (!opened.isFile() || opened.nlink !== 1 || opened.size !== sizeBytes) throw Object.assign(Error('对象存储校验失败'), { code: 'STORAGE_CONTENT_CHANGED' });
      for (;;) {
        signal?.throwIfAborted();
        const part = await file.read(buffer, 0, buffer.length, null); if (!part.bytesRead) break;
        size += part.bytesRead;
        if (size > sizeBytes) throw Object.assign(Error('对象存储校验失败'), { code: 'STORAGE_CONTENT_CHANGED' });
        actual.update(buffer.subarray(0, part.bytesRead));
      }
      if (size !== sizeBytes || actual.digest('hex') !== hash){if(replace)return false;throw Object.assign(Error('对象存储校验失败'), { code: 'STORAGE_CONTENT_CHANGED' });}
    } finally { await file.close(); }
    return true;
  };
  const unchanged=async()=>{
    const current=await lstat(path).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
    if(Boolean(current)!==Boolean(previous)||current&&['dev','ino','size','mtimeMs','ctimeMs','nlink'].some(key=>current[key]!==previous[key]))throw Object.assign(Error('发布前目标文件已变化'),{code:'STORAGE_CONTENT_CHANGED'});
  };
  try {
    if (await matches()) {await beforePublish?.();signal?.throwIfAborted();await safeStorageDirectory(dirname(path));await unchanged();return { hash, size: sizeBytes, path, created: false };}
    reservation = await admit?.();
    const activeSignal = reservation?.signal&&signal?AbortSignal.any([reservation.signal,signal]):reservation?.signal||signal;
    activeSignal?.throwIfAborted();
    // Ownership is established by exclusive open, including partial failed writes.
    const file = await open(temporary, 'wx+', mode); temporaryCreated = true;
    try {
      if (streamed) {
        let written = 0;
        for await (const chunk of bytes()) {
          if (!(chunk instanceof Uint8Array)) throw Object.assign(Error('文件流包含无效数据块'), { code: 'STORAGE_WRITE_SIZE' });
          activeSignal?.throwIfAborted(); written += chunk.length;
          if (!Number.isSafeInteger(written) || written > sizeBytes) throw Object.assign(Error('文件写入超过已声明的大小'), { code: 'STORAGE_WRITE_LIMIT' });
          await file.writeFile(chunk);
        }
      } else await file.writeFile(bytes, { signal: activeSignal });
      await file.sync();
      const actual = createHash('sha256'); let size = 0;
      for await (const chunk of file.createReadStream({ start: 0, autoClose: false })) {
        activeSignal?.throwIfAborted(); size += chunk.length; actual.update(chunk);
      }
      if (size !== sizeBytes || actual.digest('hex') !== hash) throw Object.assign(Error('暂存文件内容校验失败'), { code: 'STORAGE_CONTENT_CHANGED' });
      if(replace)await file.chmod(mode);
    }
    finally { await file.close(); }
    await reservation?.check(); activeSignal?.throwIfAborted();
    await safeStorageDirectory(dirname(path));
    await beforePublish?.();
    activeSignal?.throwIfAborted();
    await safeStorageDirectory(dirname(path));
    if(replace){
      await unchanged();
      await publishPrepared(temporary,path,activeSignal);published=true;temporaryCreated=false;
    }else{
      try { await link(temporary, path); published = true; }
      catch (error) { if (error.code !== 'EEXIST' || !await matches()) throw error; }
    }
    return { hash, size: sizeBytes, path, created: published };
  } catch (error) { throw storageWriteError(error); }
  finally {
    try {
      let cleaned = false;
      try { if (temporaryCreated) await rm(temporary, { force: true }); cleaned = true; }
      catch (error) { throw Object.assign(error, { storageCleanupRequired: true }); }
      finally {
        if (reservation) {
          if (cleaned) await reservation.finish({ actualBytes: published ? Math.max(0,sizeBytes-(replace?previous?.size||0:0)) : 0, actualFiles: published && (!replace||!previous) ? 1 : 0,
            outcome: published ? 'completed' : reservation.signal.aborted ? 'cancelled' : 'failed' });
          else await reservation.abandon();
        }
      }
    } catch (error) {
      throw Object.assign(error, published ? { storageCleanupRequired: true } : {});
    } finally {
      try { await release(); }
      catch (error) { throw Object.assign(error, published ? { storageCleanupRequired: true } : {}); }
    }
  }
}
