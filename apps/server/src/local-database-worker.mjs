import { createServer } from 'node:net';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { mkdir, writeFile, rename, rm, chmod } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import lockfile from 'proper-lockfile';
import { send, receive } from './local-database-wire.mjs';
import {importBuiltinDependency} from './builtin-capabilities.mjs';
import {capabilityCache} from './capability-artifacts.mjs';
import { StorageWriteError, storageWriteError } from './storage-errors.mjs';
const storage = createRequire(import.meta.url)('../storage-layout.cjs');
const root = resolve(process.argv[2]), state = join(root, 'state');
await mkdir(state, { recursive: true, mode: 0o700 });
const release = await lockfile.lock(root, { lockfilePath: storage.servicePath(root, 'lock'), stale: 30000, update: 5000, retries: 0 });
const sqlite = storage.readLayout(root)?.version >= 3;
const database = sqlite ? new (await import('./sqlite-database.mjs')).SqliteDatabase(join(state,'state.sqlite'))
  : new (await importBuiltinDependency('legacy-storage','@electric-sql/pglite',{cache:capabilityCache(root)})).PGlite(storage.servicePath(root, 'postgres'));
await database.waitReady;
const digest = createHash('sha256').update(root).digest('hex').slice(0, 24);
const socketPath = join(state, 'database.sock');
// Linux sockaddr_un has a bounded byte path. Long AgentHome paths use a
// random abstract endpoint; the private 0600 record and token still authorize
// every client before any scope or SQL access. The kernel reclaims it on exit.
const abstract = process.platform === 'linux' && Buffer.byteLength(socketPath) > 100;
const address = process.platform === 'win32' ? '\\\\.\\pipe\\zelos-db-' + digest
  : abstract ? '\0zelos-db-' + randomBytes(24).toString('hex') : socketPath;
const filesystemSocket = process.platform !== 'win32' && !abstract;
const token = randomBytes(32).toString('hex'), scopes = new Map(), connections = new Set();
let closing = false, idle;
const record = join(state, 'database-broker.json');
const server = createServer(socket => {
  clearTimeout(idle); connections.add(socket);
  let scope, tx, finish, abort, transaction, failedTransaction, chain = Promise.resolve();
  const finishTransaction = async error => {
    if (!transaction) return;
    if (error) abort(error); else finish();
    try { await transaction; } finally { transaction = undefined; tx = undefined; finish = undefined; abort = undefined; }
  };
  receive(socket, message => {
    chain = chain.then(async () => {
      if (socket.destroyed) return;
      try {
        if (!scope) {
          const supplied = Buffer.from(typeof message.token === 'string' ? message.token : '');
          if (closing || supplied.length !== token.length || !timingSafeEqual(supplied, Buffer.from(token)) || !/^(public|cli_[a-f0-9]{32})$/.test(message.scope || '')) throw Error('本地数据库连接验证失败');
          if (scopes.has(message.scope)) throw Object.assign(Error('该本地存储范围正在使用，请关闭对应服务后重试'), { code: 'SCOPE_IN_USE' });
          scope = message.scope; scopes.set(scope, socket);
          await database.exec(`CREATE SCHEMA IF NOT EXISTS "${scope}"`);
          send(socket, { id: message.id, value: { protocol: 1 } }); return;
        }
        let value;
        if (failedTransaction && message.op !== 'rollback' && message.op !== 'close') throw failedTransaction;
        if (message.op === 'begin') {
          if (transaction) throw Error('事务已开始');
          let ready, failed; const started = new Promise((yes, no) => { ready = yes; failed = no; });
          const completion = new Promise((yes, no) => { finish = yes; abort = no; });
          completion.catch(() => {});
          transaction = database.transaction(async current => {
            if (socket.destroyed) throw Error('客户端已断开');
            await current.exec(`SET LOCAL search_path TO "${scope}"`);
            tx = current; ready(); await completion;
          });
          transaction.catch(failed); await started; value = {};
        } else if (message.op === 'commit' || message.op === 'rollback') {
          if (message.op === 'rollback' && failedTransaction) { failedTransaction = undefined; send(socket, {id:message.id,value:{}}); return; }
          if (!transaction) throw Error('事务尚未开始');
          if (message.op === 'rollback') await finishTransaction(Error('rollback')).catch(error => { if (error.message !== 'rollback') throw error; });
          else await finishTransaction();
          value = {};
        } else if (message.op === 'query' || message.op === 'exec') {
          if (typeof message.sql !== 'string' || !Array.isArray(message.params || [])) throw Error('数据库请求格式无效');
          const run = async current => message.op === 'exec' ? current.exec(message.sql) : current.query(message.sql, message.params || []);
          value = tx ? await run(tx) : await database.transaction(async current => { await current.exec(`SET LOCAL search_path TO "${scope}"`); return run(current); });
        } else if (message.op === 'close') { if(scopes.get(scope)===socket)scopes.delete(scope);send(socket, { id: message.id, value: {idle:sqlite&&scopes.size===0} }); socket.end(); return; }
        else throw Error('数据库操作无效');
        send(socket, { id: message.id, value });
      } catch (error) {
        // A statement error ends an explicit transaction immediately. SQLite
        // FULL may already have rolled it back; later commands must start anew.
        if (transaction) { failedTransaction = error; await finishTransaction(error).catch(() => {}); }
        error = storageWriteError(error);
        if (!socket.destroyed) send(socket, { id: message.id, error: { message: error.message, code: error.code, detail: error.detail, constraint: error.constraint,
          ...(error instanceof StorageWriteError ? {storageWrite:true,details:error.details} : {}) } });
      }
    }).catch(() => socket.destroy());
  });
  socket.on('error', () => {});
  socket.on('close', () => {
    if (scope && scopes.get(scope) === socket) scopes.delete(scope);
    connections.delete(socket);
    // A lost client never commits a partially submitted transaction.
    void finishTransaction(Error('客户端断开，事务回滚')).catch(() => {});
    if (!connections.size) idle = setTimeout(() => void shutdown(), sqlite?50:2000);
  });
});
async function shutdown() {
  if (closing || connections.size) return; closing = true;
  await new Promise(resolve => server.close(resolve));
  await database.close();
  try{if(sqlite){const {cleanupStorageLocked}=await import('./storage-cleanup.mjs');await cleanupStorageLocked(root,{automatic:true});}}
  catch(error){process.stderr.write('Storage cleanup: '+error.message+'\n');}
  await rm(record, { force: true }); await release();
  if (filesystemSocket) await rm(address, { force: true });
}
if (filesystemSocket) await rm(address, { force: true });
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(address, resolve); });
if (filesystemSocket) await chmod(address, 0o600);
const temporary = record + '.' + process.pid + '.tmp';
await writeFile(temporary, JSON.stringify({ protocol: 1, address, token, pid: process.pid }), { flag: 'wx', mode: 0o600 });
await rename(temporary, record);
idle = setTimeout(() => void shutdown(), 30000);
for (const event of ['SIGINT', 'SIGTERM']) process.on(event, () => { for (const socket of connections) socket.destroy(); void shutdown(); });
