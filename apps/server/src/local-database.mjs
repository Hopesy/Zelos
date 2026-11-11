import { createConnection } from 'node:net';
import { spawn } from 'node:child_process';
import { mkdir, readFile, stat, rename } from 'node:fs/promises';
import { openSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import lockfile from 'proper-lockfile';
import { send, receive } from './local-database-wire.mjs';
import {createRequire} from 'node:module';
import {prepareBuiltinCapability} from './builtin-capabilities.mjs';
import {capabilityCache} from './capability-artifacts.mjs';
import { storageErrorFromWire } from './storage-errors.mjs';
const storage=createRequire(import.meta.url)('../storage-layout.cjs');

async function connect(record, scope, recordPath) {
  const socket = createConnection(record.address);
  await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('error', reject); });
  let sequence = 0, chain = Promise.resolve(); const pending = new Map();
  receive(socket, message => {
    const callback = pending.get(message.id); if (!callback) return; pending.delete(message.id);
    if (message.error) callback.reject(storageErrorFromWire(message.error)); else callback.resolve(message.value);
  });
  const rejectAll = error => { for (const item of pending.values()) item.reject(error); pending.clear(); };
  socket.on('error', rejectAll); socket.on('close', () => rejectAll(Error('本地存储连接已断开，操作状态将在恢复时核对')));
  const call = message => new Promise((resolve, reject) => {
    if (socket.destroyed) { reject(Error('本地存储已关闭')); return; }
    const id = ++sequence; pending.set(id, { resolve, reject });
    try { send(socket, { ...message, id }); } catch (error) { pending.delete(id); reject(error); }
  });
  try { await call({ token: record.token, scope }); } catch (error) { socket.destroy(); throw error; }
  const serial = callback => { const result = chain.then(callback); chain = result.catch(() => {}); return result; };
  return {
    query: (sql, params = []) => serial(() => call({ op: 'query', sql, params })),
    exec: sql => serial(() => call({ op: 'exec', sql })),
    transaction: callback => serial(async () => {
      await call({ op: 'begin' });
      try { const value = await callback({ query: (sql, params = []) => call({ op: 'query', sql, params }), exec: sql => call({ op: 'exec', sql }) }); await call({ op: 'commit' }); return value; }
      catch (error) { await call({ op: 'rollback' }).catch(() => {}); throw error; }
    }),
    close: () => serial(async () => {
      let result;try { result=await call({ op: 'close' }); } finally { socket.destroy(); }
      if(result?.idle)for(let i=0;i<100;i++){
        const value=await readFile(recordPath,'utf8').then(JSON.parse).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
        if(!value||value.pid!==record.pid)break;await delay(50);
      }
    }),
  };
}
export async function localDatabase(root, scope = 'public') {
  storage.assertHomeAvailable(root);
  if (!/^(public|cli_[a-f0-9]{32})$/.test(scope)) throw Error('本地数据库范围无效');
  const state = join(root, 'state'); await mkdir(state, { recursive: true, mode: 0o700 });
  if(await stat(join(state,'migration-active.json')).catch(e=>{if(e.code==='ENOENT')return null;throw e;}))throw Error('存储迁移正在执行，请等待完成后连接');
  const recordPath = join(state, 'database-broker.json');
  const existing = async () => {
    let record;
    try { record = JSON.parse(await readFile(recordPath, 'utf8')); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
    if (record.protocol !== 1) throw Error('本地存储协议版本不匹配');
    try { return await connect(record, scope, recordPath); } catch (error) { if (!['ENOENT', 'ECONNREFUSED', 'ECONNRESET'].includes(error.code)) throw error; }
  };
  const ready = await existing(); if (ready) return ready;
  // Prepare before starting the broker's bounded readiness wait. A first-time
  // legacy download can take longer than database startup itself.
  if((storage.readLayout(root)?.version||0)<3)await prepareBuiltinCapability('legacy-storage',{cache:capabilityCache(root)});
  const unlock = await lockfile.lock(state, { lockfilePath: join(state, '.database-start.lock'), stale: 30000, retries: { retries: 100, minTimeout: 100, maxTimeout: 300, randomize: true } });
  try {
    const ready = await existing(); if (ready) return ready;
    // An idle broker retains the home lock until checkpoint/maintenance finish.
    for(let i=0;i<150;i++){
      const old=await readFile(recordPath,'utf8').then(JSON.parse).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
      if(!old)break;try{process.kill(old.pid,0);}catch(e){if(e.code==='ESRCH')break;throw e;}
      await delay(200);const connected=await existing();if(connected)return connected;
      if(i===149)throw Error('本地存储正在收尾，请稍后重试');
    }
    await mkdir(join(root,'logs'),{recursive:true});const logfile=join(root,'logs','database-worker.log');
    const info=await stat(logfile).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
    if(info?.size>16*1024*1024)await rename(logfile,join(root,'logs','database-worker-'+Date.now()+'.log'));
    const log=openSync(logfile,'a',0o600);
    let child;try{child = spawn(process.execPath, [fileURLToPath(new URL('./local-database-worker.mjs', import.meta.url)), root], {
      detached: true, windowsHide: true, stdio: ['ignore','ignore',log], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    });}finally{closeSync(log);}
    let failure; child.once('error', error => { failure = error; }); child.unref();
    for (let attempt = 0; attempt < 150; attempt++) { if (failure) throw failure; await delay(200); const ready = await existing(); if (ready) return ready; }
    throw Error('本地存储启动超时，请检查 state 目录锁和磁盘空间');
  } finally { await unlock(); }
}
