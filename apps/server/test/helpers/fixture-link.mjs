import { symlink, lstat, readdir, rmdir, realpath } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

/** Fresh, test-owned junction only. Windows can leave an empty directory when
 * its reparse-point installation returns EBUSY. Never touch an existing target,
 * a nonempty remainder, a changed link, or any error other than EBUSY. */
export async function fixtureLink(target, path, { create = symlink, onRetry } = {}) {
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  const existing = await lstat(path).catch(error => { if(error.code==='ENOENT')return null;throw error; });
  if(existing)throw Object.assign(Error('Fixture link destination already exists'),{code:'EEXIST'});
  for(let attempt=0;;attempt++) {
    try { await create(target,path,type); return; }
    catch(error) {
      if(type!=='junction'||error.code!=='EBUSY'||attempt>=4)throw error;
      await delay(20*(attempt+1));
      const remainder=await lstat(path).catch(failure=>{if(failure.code==='ENOENT')return null;throw failure;});
      if(remainder?.isSymbolicLink()) {
        if((await realpath(path)).toLowerCase()===(await realpath(target)).toLowerCase())return;
        throw error;
      }
      if(remainder) {
        if(!remainder.isDirectory()||(await readdir(path)).length)throw error;
        await rmdir(path); // Empty directory created by this attempt; no recursive deletion.
      }
      onRetry?.({attempt:attempt+1,code:error.code});
    }
  }
}
