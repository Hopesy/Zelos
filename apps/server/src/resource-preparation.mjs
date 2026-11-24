import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {rename} from 'node:fs/promises';
import {resolve,relative,isAbsolute} from 'node:path';
import lockfile from 'proper-lockfile';

const jobs = new Map();
// Windows scanners may briefly hold freshly written files. Retain the verified
// stage while retrying its atomic publication; the caller owns locks and cleanup.
export async function publishPrepared(source,target,signal,move=rename){
  for(let attempt=0;;attempt++){
    signal?.throwIfAborted();
    try{await move(source,target);return;}
    catch(error){
      if(process.platform!=='win32'||!['EPERM','EACCES','EBUSY'].includes(error.code)||attempt>=20)throw error;
      await delay(25+attempt*10,undefined,{signal});
    }
  }
}
// Pi tool updates use the same content/details envelope as tool results.
export function preparationUpdate(state){
  const name=state.name||'工具';
  const text=state.phase==='ready'?`${name}运行环境已就绪`:state.phase==='extracting'?`正在展开${name}运行环境`:`正在准备运行环境：${Math.round((state.bytes||0)/1048576)} / ${Math.round((state.total||0)/1048576)} MiB`;
  return {content:[{type:'text',text}],details:{runtimePreparation:state}};
}
// Each subscriber owns its cancellation. A shared preparation stops only after
// its last subscriber leaves; a later request starts a fresh attempt.
export function sharePreparation(key, signal, progress, run) {
  signal?.throwIfAborted();
  let job = jobs.get(key);
  if (!job || job.controller.signal.aborted) {
    job = {controller:new AbortController(), listeners:new Map()};
    jobs.set(key, job);
    const current = job;
    job.promise = Promise.resolve().then(() => run(current.controller.signal, value => {
      current.latest = value;
      for (const callback of current.listeners.values()) try { callback?.(value); } catch {}
    })).finally(() => { if (jobs.get(key) === current) jobs.delete(key); });
    void job.promise.catch(() => {});
  }
  const id = randomUUID(), current = job;
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (error, value) => {
      if (done) return;
      done = true; signal?.removeEventListener('abort', abort); current.listeners.delete(id);
      if (!current.listeners.size) current.controller.abort();
      error ? reject(error) : resolve(value);
    };
    const abort = () => finish(signal.reason || Error('运行环境准备已取消'));
    current.listeners.set(id, progress);
    if (current.latest) try { progress?.(current.latest); } catch {}
    signal?.addEventListener('abort', abort, {once:true});
    current.promise.then(value => finish(null, value), error => finish(error));
    if (signal?.aborted) abort();
  });
}

export async function preparationLock(root, path, signal) {
  path=resolve(path);
  const location=relative(resolve(root),path);
  if(!location||isAbsolute(location)||location==='..'||location.startsWith('..\\')||location.startsWith('../'))throw Error('运行环境锁超出缓存目录');
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    // proper-lockfile keys ownership by its first argument, even with lockfilePath.
    // Give every resource a distinct canonical key; the directory lock may be absent before acquisition.
    try { return await lockfile.lock(path, {realpath:false,lockfilePath:path, retries:0, stale:120000}); }
    catch (error) {
      if (error.code !== 'ELOCKED' || attempt >= 1800) throw error;
      await delay(500, undefined, {signal});
    }
  }
}
