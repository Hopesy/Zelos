import { createHash, randomUUID } from 'node:crypto';
import { fsyncSync, writeSync } from 'node:fs';
import { lstat, mkdir, open, readFile, realpath, rename } from 'node:fs/promises';
import { dirname,join, resolve } from 'node:path';
import type { BashOperations } from '@earendil-works/pi-coding-agent';
import type { DeviceCall } from '../device-execution.js';
import {executionIdentity} from '../execution-identity.js';
import {processEnvironment} from '../workspace-execution-settings.js';
import {createOwnedShellSession} from './owned-shell.js';
import {ShellStorage} from './shell-storage.js';
import type {RunAuthority} from './run-authority.js';
import {LegacyReleaseMarkers} from './release-markers.js';
import {sandboxEnvironment,shellSandboxFilesystem,verifySandboxFiles} from '../native-sandbox-policy.js';

const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const identity = executionIdentity;
type Manifest = { taskId: string; runId: string; workspaceId: string; root: string; digest: string; status: 'running' | 'completed' | 'interrupted'; bytes: number; hash?: string; exitCode?: number | null; mtimeMs?: number };
const normalized = (root: string) => process.platform === 'win32' ? root.toLowerCase() : root;
type ShellGroup={taskId:string;runId:string;workspaceId:string;controller:AbortController;session:Promise<Awaited<ReturnType<typeof createOwnedShellSession>>>;storage?:Awaited<ReturnType<ShellStorage['prepare']>>;calls:Set<string>;drain:Set<()=>void>;lastUsed:number;idle?:NodeJS.Timeout;stopping?:Promise<void>};

/** Original shell output stays beside the local execution receipts. A reader
 * supplies an execution identity, never an arbitrary path or a new command. */
export class LocalCommandLogs {
  private active = new Set<string>();
  private groups=new Map<string,ShellGroup>();
  private callGroups=new Map<string,ShellGroup>();
  private released=new Set<string>();
  private storage:ShellStorage;
  private authority?:RunAuthority;
  private markers?:LegacyReleaseMarkers;
  setRunAuthority(authority:RunAuthority){
    this.authority=authority;
    this.markers??=new LegacyReleaseMarkers(this.stateDir,(scope,signal)=>this.authority!.retire(scope,signal));
    this.markers.start();
  }
  async close(){await this.markers?.close();}
  constructor(private stateDir: string,identity={home:stateDir,ownerId:'executor-'+sha(resolve(stateDir))}) {this.storage=new ShellStorage(stateDir,identity);}
  async recover(){await this.storage.recover();}
  private stop(group:ShellGroup){
    return group.stopping ??= (async()=>{
      group.controller.abort();clearInterval(group.idle);
      const session=await group.session.catch(error=>{if(error.name!=='AbortError')throw error;});
      await session?.stop();
      if(group.calls.size)await new Promise<void>(resolve=>group.drain.add(resolve));
      await group.storage?.stop(async()=>{});
    })().then(()=>{
      for(const [key,value] of this.groups)if(value===group)this.groups.delete(key);
      for(const [key,value] of this.callGroups)if(value===group)this.callGroups.delete(key);
    },error=>{
      // Retain the owner for a later release attempt until OS exit is proven.
      group.stopping=undefined;throw error;
    });
  }
  async stopAll(){const results=await Promise.allSettled([...this.groups.values()].map(group=>this.stop(group)));const failures=results.filter((result):result is PromiseRejectedResult=>result.status==='rejected');if(failures.length)throw new AggregateError(failures.map(result=>result.reason),'命令进程树停止状态待核对');await this.storage.retryPending();}
  async cancel(id:string){const group=this.callGroups.get(id);if(group)await this.stop(group);}
  async release(taskId:string,runId:string,workspaceId:string){
    if(this.authority){
      try{await this.authority.retire({taskId,runId,workspaceId});}
      finally{await Promise.all([...this.groups.values()].filter(group=>group.taskId===taskId&&group.runId===runId&&group.workspaceId===workspaceId).map(group=>this.stop(group)));}
      return;
    }
    const key=JSON.stringify([taskId,runId,workspaceId]);
    if(this.released.size>=1024)this.released.clear();this.released.add(key);
    // Disk pressure can prevent the marker write. Stop the owned process tree
    // regardless, while returning the persistence error for durable retry.
    try{
      const path=await this.releasePath(taskId,runId,workspaceId);
      await this.save(path,{taskId,runId,workspaceId,released:true});
    }finally{
      await Promise.all([...this.groups.values()].filter(group=>group.taskId===taskId&&group.runId===runId&&group.workspaceId===workspaceId).map(group=>this.stop(group)));
    }
  }
  private async releasePath(taskId:string,runId:string,workspaceId:string){
    if(typeof runId!=='string'||!runId||runId.length>160||typeof workspaceId!=='string'||!workspaceId||workspaceId.length>160)throw Error('执行释放身份无效');
    const hash=sha(JSON.stringify([taskId,runId,workspaceId])),paths=await this.paths(taskId,hash);
    return join(dirname(paths.manifest),'.released-'+hash+'.json');
  }
  private async hasReleaseRecord(scope:{taskId:string;runId:string;workspaceId:string}){
    const marker=await this.releasePath(scope.taskId,scope.runId,scope.workspaceId);
    const info=await lstat(marker).catch(error=>{if(error.code!=='ENOENT')throw error;return null;});
    if(!info)return false;
    if(!info.isFile()||info.isSymbolicLink()||info.size>8192)throw Error('执行释放记录无效');
    const record=JSON.parse(await readFile(marker,'utf8'));
    if(record.taskId!==scope.taskId||record.runId!==scope.runId||record.workspaceId!==scope.workspaceId||record.released!==true)throw Error('执行释放记录身份不一致');
    return true;
  }
  private async shell(call:DeviceCall,root:string,env:NodeJS.ProcessEnv):Promise<{base:BashOperations;done:()=>void}>{
    const releasedKey=JSON.stringify([call.taskId,call.runId,call.workspaceId]);
    if(await this.hasReleaseRecord(call))this.released.add(releasedKey);
    if(this.released.has(releasedKey))throw Object.assign(Error('此轮执行环境已释放，请开启新的运行轮次'),{code:'EXECUTION_RUN_RELEASED'});
    for(const prior of [...this.groups.values()])if(prior.taskId===call.taskId&&prior.workspaceId===call.workspaceId&&prior.runId!==call.runId)
      await this.release(prior.taskId,prior.runId,prior.workspaceId);
    if(this.released.has(releasedKey))throw Object.assign(Error('此轮执行环境已释放，请开启新的运行轮次'),{code:'EXECUTION_RUN_RELEASED'});
    const key=JSON.stringify([call.taskId,call.runId,call.workspaceId,normalized(root),call.settingsVersion,call.shellSandbox,call.runtimeShell]);
    let group=this.groups.get(key);
    if(!group){
      const controller=new AbortController();
      const session=Promise.resolve().then(async()=>{
        const storage=await this.storage.prepare(call,root,env);current.storage=storage;
        try{
          const filesystem=call.shellSandbox?await shellSandboxFilesystem(root,this.stateDir,env.TEMP!,call.runtimeShell?.shellPath):undefined;
          const value=await createOwnedShellSession(root,env,AbortSignal.any([controller.signal,storage.signal]),storage.name,filesystem,{cache:storage.cache,resources:storage.resources});
          storage.start(async()=>{await this.stop(current);});return value;
        }catch(error){await storage.stop(storage.recover);throw error;}
      });
      group={taskId:call.taskId,runId:call.runId,workspaceId:call.workspaceId,controller,session,calls:new Set(),drain:new Set(),lastUsed:Date.now()};
      this.groups.set(key,group);const current=group;
      void session.then(value=>{
        // Keep idle transport briefly for the next tool call. Background
        // descendants retain their generation until explicit task cleanup.
        current.idle=setInterval(()=>{if(!current.calls.size&&Date.now()-current.lastUsed>=30000&&value.owner.activeProcesses===value.idleProcesses)void this.stop(current).catch(()=>{});},5000);current.idle.unref();
        void value.owner.exited.then(()=>this.stop(current),()=>this.stop(current)).catch(()=>{});
      },()=>{if(this.groups.get(key)===current)this.groups.delete(key);});
    }
    if(group.stopping){await group.stopping;return this.shell(call,root,env);}
    group.calls.add(call.id);this.callGroups.set(call.id,group);
    const done=()=>{group.calls.delete(call.id);group.lastUsed=Date.now();if(!group.calls.size){for(const resolve of group.drain)resolve();group.drain.clear();}};
    try{return {base:(await group.session).operations(call.tool as 'bash'|'powershell',call.runtimeShell?.shellPath),done};}
    catch(error){done();this.callGroups.delete(call.id);throw error;}
  }
  private async paths(taskId: string, id: string) {
    if (!/^[a-f0-9-]{16,80}$/i.test(taskId) || !/^[a-f0-9-]{16,80}$/i.test(id)) throw Error('命令日志标识无效');
    await mkdir(this.stateDir, { recursive: true });
    const state = await realpath(this.stateDir);
    if (normalized(state) !== normalized(resolve(this.stateDir))) throw Error('本机状态目录位置已变化');
    let directory = state;
    for (const part of ['command-logs', taskId]) {
      directory = join(directory, part); await mkdir(directory, { recursive: true });
      const info = await lstat(directory);
      if (!info.isDirectory() || info.isSymbolicLink()) throw Error('本机日志目录无效');
    }
    return { manifest: join(directory, id + '.json'), output: join(directory, id + '.log') };
  }
  private async save(path: string, manifest: Manifest|{taskId:string;runId:string;workspaceId:string;released:true}) {
    const temporary = path + '.' + randomUUID() + '.tmp', file = await open(temporary, 'wx', 0o600);
    try { await file.writeFile(JSON.stringify(manifest)); await file.sync(); } finally { await file.close(); }
    await rename(temporary, path);
  }
  operations(base: BashOperations, call: DeviceCall, root: string, markEffect: () => void,env:Record<string,string>={}): BashOperations {
    return { exec: async (command, cwd, options) => {
      if(this.authority){
        // Every admission has a fresh nonce; a cached answer never opens a new
        // command. Old files remain a conservative seal until migrated.
        if(await this.hasReleaseRecord(call)){
          await this.authority.retire({taskId:call.taskId,runId:call.runId,workspaceId:call.workspaceId},options.signal);
          throw Object.assign(Error('此轮执行环境已释放，请开启新的运行轮次'),{code:'EXECUTION_RUN_RELEASED'});
        }
        await this.authority.authorize(call,options.signal||new AbortController().signal);
        options.signal?.throwIfAborted();
      }
      if(call.shellSandbox&&call.tool!=='powershell')throw Object.assign(Error('当前 MXC 版本的 Bash 适配待完成，请使用 PowerShell 工具'),{code:'EXECUTION_SANDBOX_SHELL_UNAVAILABLE'});
      const paths = await this.paths(call.taskId, call.id);
      const file = await open(paths.output, 'wx', 0o600), controller = new AbortController();
      const manifest: Manifest = { taskId: call.taskId, runId: call.runId, workspaceId: call.workspaceId, root: normalized(root), digest: identity(call), status: 'running', bytes: 0 };
      const hash = createHash('sha256'); let failure: unknown,owned:Awaited<ReturnType<LocalCommandLogs['shell']>>|undefined;
      this.active.add(call.id);
      try {
        await this.save(paths.manifest, manifest);
        const temporary=join(this.stateDir,'logs',call.taskId);await mkdir(temporary,{recursive:true});
        options.signal?.throwIfAborted();
        if(call.shellSandbox)await verifySandboxFiles(root,options.signal);
        const environment=call.shellSandbox?sandboxEnvironment(options.env||process.env,env,temporary):processEnvironment(options.env||process.env,{...env,TMPDIR:temporary,TEMP:temporary,TMP:temporary});
        if(call.shellSandbox&&process.platform!=='win32')throw Object.assign(Error('当前平台尚未配置所请求的原生沙箱'),{code:'EXECUTION_SANDBOX_PLATFORM'});
        if(process.platform==='win32'&&(call.tool==='bash'||call.tool==='powershell'))owned=await this.shell(call,root,environment);
        options.signal?.throwIfAborted();
        markEffect();
        const result = await (owned?.base||base).exec(command, cwd, { ...options, env:environment, signal: AbortSignal.any([controller.signal, ...(options.signal ? [options.signal] : [])]),
          onData: data => {
            if (failure) return;
            try {
              let written = 0;
              while (written < data.length) { const count = writeSync(file.fd, data, written, data.length - written); if (!count) throw Error('无法写入本机日志'); written += count; }
              hash.update(data); manifest.bytes += data.length;
              options.onData(data);
            } catch (error) { failure = error; controller.abort(); }
          },
        });
        if (failure) throw failure;
        manifest.status = 'completed'; manifest.exitCode = result.exitCode;
        return result;
      } finally {
        try {
          fsyncSync(file.fd); manifest.hash = hash.digest('hex');
          if (manifest.status === 'running') manifest.status = 'interrupted';
          manifest.mtimeMs = (await file.stat()).mtimeMs;
          if (failure) manifest.status = 'running';
          await this.save(paths.manifest, manifest);
        } finally { await file.close(); this.active.delete(call.id);owned?.done(); }
      }
    } };
  }
  async request(call: DeviceCall, root: string, valid: () => Promise<void>) {
    if (call.authorized !== true || !['stat', 'read'].includes(call.args?.action) || !/^[a-f0-9]{64}$/.test(call.args?.digest || '')) throw Error('命令日志读取尚未授权');
    const paths = await this.paths(call.taskId, call.args.executionId);
    await valid();
    const info = await lstat(paths.manifest).catch(() => { throw Error('该命令没有可读取的本机日志，可能尚未执行或来自旧版执行器'); });
    if (!info.isFile() || info.isSymbolicLink() || info.size > 8192) throw Error('命令日志索引无效');
    const manifest = JSON.parse(await readFile(paths.manifest, 'utf8')) as Manifest;
    if (manifest.taskId !== call.taskId || manifest.runId !== call.runId || manifest.workspaceId !== call.workspaceId || manifest.root !== normalized(root) || manifest.digest !== call.args.digest) throw Error('命令日志不属于当前会话或授权目录');
    if (this.active.has(call.args.executionId)) return { status: 'running', bytes: 0 };
    const before = await lstat(paths.output);
    if (!before.isFile() || before.isSymbolicLink()) throw Error('命令日志不是普通文件');
    const file = await open(paths.output, 'r');
    try {
      const opened = await file.stat();
      if (opened.dev !== before.dev || opened.ino !== before.ino) throw Error('本机日志在读取时发生变化');
      const stable = async () => {
        const after = await file.stat(), pathAfter = await lstat(paths.output);
        await valid();
        if (after.size !== opened.size || after.mtimeMs !== opened.mtimeMs || after.ctimeMs !== opened.ctimeMs || pathAfter.isSymbolicLink() || pathAfter.dev !== opened.dev || pathAfter.ino !== opened.ino) throw Error('本机日志在读取时发生变化');
      };
      // A process exit may leave only a started index. Recover the bytes that
      // actually reached disk; this never resumes or repeats the command.
      if (manifest.status === 'running') {
        const hash = createHash('sha256'), buffer = Buffer.alloc(65536); let offset = 0;
        while (offset < opened.size) { await valid(); const { bytesRead } = await file.read(buffer, 0, Math.min(buffer.length, opened.size - offset), offset); if (!bytesRead) throw Error('本机日志读取不完整'); hash.update(buffer.subarray(0, bytesRead)); offset += bytesRead; }
        await stable();
        manifest.status = 'interrupted'; manifest.bytes = opened.size; manifest.hash = hash.digest('hex'); manifest.mtimeMs = opened.mtimeMs;
        await this.save(paths.manifest, manifest);
      }
      if (manifest.bytes !== opened.size || manifest.mtimeMs !== opened.mtimeMs || !/^[a-f0-9]{64}$/.test(manifest.hash || '')) throw Error('本机日志大小或版本已变化');
      if (call.args.action === 'stat') { await stable(); return { status: manifest.status, bytes: manifest.bytes, hash: manifest.hash, exitCode: manifest.exitCode }; }
      const offset = call.args.offset;
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > manifest.bytes || call.args.hash !== manifest.hash || call.args.bytes !== manifest.bytes) throw Error('本机日志分页或版本无效');
      const buffer = Buffer.alloc(Math.min(65536, manifest.bytes - offset));
      const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
      await stable();
      return { data: buffer.subarray(0, bytesRead).toString('base64'), offset, nextOffset: offset + bytesRead };
    } finally { await file.close(); }
  }
}
