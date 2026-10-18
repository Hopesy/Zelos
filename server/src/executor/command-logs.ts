import { createHash, randomUUID } from 'node:crypto';
import { fsyncSync, writeSync } from 'node:fs';
import { lstat, mkdir, open, readFile, realpath, rename } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { BashOperations } from '@earendil-works/pi-coding-agent';
import type { DeviceCall } from '../device-execution.js';
import {executionIdentity} from '../execution-identity.js';
import {processEnvironment} from '../workspace-execution-settings.js';

const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const identity = executionIdentity;
type Manifest = { taskId: string; runId: string; workspaceId: string; root: string; digest: string; status: 'running' | 'completed' | 'interrupted'; bytes: number; hash?: string; exitCode?: number | null; mtimeMs?: number };
const normalized = (root: string) => process.platform === 'win32' ? root.toLowerCase() : root;

/** Original shell output stays beside the local execution receipts. A reader
 * supplies an execution identity, never an arbitrary path or a new command. */
export class LocalCommandLogs {
  private active = new Set<string>();
  constructor(private stateDir: string) {}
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
  private async save(path: string, manifest: Manifest) {
    const temporary = path + '.' + randomUUID() + '.tmp', file = await open(temporary, 'wx', 0o600);
    try { await file.writeFile(JSON.stringify(manifest)); await file.sync(); } finally { await file.close(); }
    await rename(temporary, path);
  }
  operations(base: BashOperations, call: DeviceCall, root: string, markEffect: () => void,env:Record<string,string>={}): BashOperations {
    return { exec: async (command, cwd, options) => {
      const paths = await this.paths(call.taskId, call.id);
      const file = await open(paths.output, 'wx', 0o600), controller = new AbortController();
      const manifest: Manifest = { taskId: call.taskId, runId: call.runId, workspaceId: call.workspaceId, root: normalized(root), digest: identity(call), status: 'running', bytes: 0 };
      const hash = createHash('sha256'); let failure: unknown;
      this.active.add(call.id);
      try {
        await this.save(paths.manifest, manifest);
        const temporary=join(this.stateDir,'logs',call.taskId);await mkdir(temporary,{recursive:true});
        options.signal?.throwIfAborted();
        markEffect();
        const result = await base.exec(command, cwd, { ...options, env:processEnvironment(options.env||process.env,{...env,TMPDIR:temporary,TEMP:temporary,TMP:temporary}), signal: AbortSignal.any([controller.signal, ...(options.signal ? [options.signal] : [])]),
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
        } finally { await file.close(); this.active.delete(call.id); }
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
