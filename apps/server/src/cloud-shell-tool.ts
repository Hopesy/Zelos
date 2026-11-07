import { Worker } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { mkdir, realpath } from './guarded-fs.mjs';
import { resolve, sep } from 'node:path';
import { createBashToolDefinition, type ToolDefinition } from '@earendil-works/pi-coding-agent';
import { workspacePath } from './workspace.js';
import type { CommandLogs } from './command-logs.js';
import type { WorkspacesService } from './workspaces.js';
import { executionTimeoutMs } from './execution-timing.js';
import type {RuntimeShell} from './execution-identity.js';

export function cloudShellTool(task: any, runId: string, logRoot: string, logs: CommandLogs, workspaces: WorkspacesService, secrets: string[],shell?:RuntimeShell): ToolDefinition<any, any> {
  const cwd = workspaces.shellWorkingDirectory(task).replaceAll('\\', '/');
  const definition: ToolDefinition<any, any> = createBashToolDefinition(cwd, { exposeSessionEnvironment: false });
  return { ...definition, label: '运行 Bash', description: definition.description + ` Runs inside the persistent execution workspace ${JSON.stringify(cwd)}, the same root as read/write/edit. Input files are read-only. Use publish_file to register created artifacts.`,
    execute: async (id, raw: any, signal, update) => {
      signal?.throwIfAborted();
      if (typeof raw?.command !== 'string' || !raw.command.trim() || raw.command.length > 32000 || raw.timeout !== undefined && (!Number.isFinite(raw.timeout) || raw.timeout <= 0)) throw Error('Bash 命令或超时参数无效');
      executionTimeoutMs(raw.timeout);
      const timeout = raw.timeout, key = createHash('sha256').update(JSON.stringify([task.id, runId, id])).digest('hex');
      await mkdir(logRoot, { recursive: true });
      const normalize = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path;
      if (normalize(await realpath(logRoot)) !== normalize(resolve(logRoot))) throw Error('命令日志目录位置已变化');
      const directory = await workspacePath(logRoot, key); await mkdir(directory);
      const mapped = (value: any): any => typeof value === 'string' ? value.replaceAll(directory + sep, `/logs/${key}/`)
        : Array.isArray(value) ? value.map(mapped) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([name, item]) => [name, mapped(item)])) : value;
      const controller = new AbortController(), combined = AbortSignal.any([controller.signal, ...(signal ? [signal] : [])]);
      const worker = new Worker(new URL('./cloud-shell-worker.mjs', import.meta.url), { workerData: { command: raw.command, timeout }, env: { ...process.env, TMPDIR: directory, TEMP: directory, TMP: directory } });
      let started = false, settled = false, sequence = 0, operationError: unknown;
      const pending = new Map<number, { resolve: () => void; reject: (error: Error) => void }>();
      let readyResolve!: () => void, readyReject!: (error: Error) => void, resultResolve!: (value: any) => void, resultReject!: (error: Error) => void;
      const ready = new Promise<void>((ok, fail) => { readyResolve = ok; readyReject = fail; });
      const result = new Promise<any>((ok, fail) => { resultResolve = ok; resultReject = fail; });
      void ready.catch(() => {}); void result.catch(() => {});
      const fail = (error: Error) => {
        if (settled) return;
        settled = true; controller.abort(); readyReject(error); resultReject(error);
        for (const callback of pending.values()) callback.reject(error); pending.clear();
      };
      worker.on('message', message => {
        if (message.type === 'ready') readyResolve();
        else if (message.type === 'ack') { pending.get(message.id)?.resolve(); pending.delete(message.id); }
        else if (message.type === 'update') { try { update?.(mapped(message.value)); } catch (error) { fail(Object.assign(error instanceof Error ? error : Error(String(error)), started ? { code: 'EXECUTION_UNCERTAIN' } : {})); } }
        else if (message.type === 'result') { settled = true; resultResolve(mapped(message.value)); }
        else if (message.type === 'failure') fail(Object.assign(Error(mapped(message.message)), { code: message.code || (started && !operationError ? 'EXECUTION_UNCERTAIN' : undefined) }));
      });
      worker.on('error', error => fail(Object.assign(error instanceof Error ? error : Error(String(error)), started ? { code: 'EXECUTION_UNCERTAIN' } : {})));
      worker.on('exit', () => { if (!settled) fail(Object.assign(Error('命令输出处理意外退出，请核对已执行的操作'), started ? { code: 'EXECUTION_UNCERTAIN' } : {})); });
      let timer: NodeJS.Timeout | undefined = setTimeout(() => fail(Error('命令输出处理未能启动')), 30000);
      const cancelStartup = () => { if (!started) fail(Error('Command aborted before execution')); };
      signal?.addEventListener('abort', cancelStartup, { once: true });
      try {
        if (signal?.aborted) cancelStartup();
        await ready; clearTimeout(timer); timer = undefined;
        let originalError: unknown;
        try {
          const value = await logs.capture(task.id, runId, id, secrets, sink => { combined.throwIfAborted(); started = true; return workspaces.run(task,
            { kind: 'code', language: 'bash', code: shell?.commandPrefix?`${shell.commandPrefix}\n${raw.command}`:raw.command, shellPath:shell?.shellPath,timeoutSeconds: timeout, nativeBash: true, outputs: [] }, combined, undefined,
            async output => {
              started = true;
              await sink(output);
              if (settled) throw Error('命令输出处理已结束');
              const index = sequence++;
              await new Promise<void>((ok, fail) => { pending.set(index, { resolve: ok, reject: fail }); worker.postMessage({ type: 'data', id: index, data: output.data }); });
            }); });
          worker.postMessage({ type: 'exit', exitCode: value.result.exitCode });
        } catch (error: any) {
          originalError = operationError = error;
          worker.postMessage({ type: 'error', message: error.code === 'EXECUTION_UNCERTAIN' ? error.message : signal?.aborted ? 'aborted' : error.code === 'COMMAND_TIMEOUT' ? `timeout:${timeout}` : error.message, code: error.code });
        }
        timer = setTimeout(() => fail(Object.assign(Error('命令输出保存未完成，请核对已执行的操作'), { code: 'EXECUTION_UNCERTAIN' })), 30000);
        try { return await result; }
        catch (error) { if ((originalError as any)?.code === 'EXECUTION_UNCERTAIN') throw originalError; throw error; }
      } finally {
        clearTimeout(timer); signal?.removeEventListener('abort', cancelStartup); controller.abort();
        for (const callback of pending.values()) callback.reject(Error('命令输出读取已结束'));
        pending.clear(); await worker.terminate();
      }
    },
  };
}
