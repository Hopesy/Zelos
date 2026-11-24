import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, type OnApplicationBootstrap } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import {executionIdentity,type RuntimeShell} from './execution-identity.js';
import {activeSettingsVersion,executionContext} from './workspace-execution-settings.js';
import { Database } from './database.js';
import { logRedactor } from './log-redactor.js';
import { Config } from './config.js';
import { DeviceExecution, DeviceExecutionError } from './device-execution.js';
import { isolatedSubtask, type SubtaskScope } from './subtask-workspace.js';

export type CommandOutput = { channel: 'stdout' | 'stderr' | 'combined'; data: string };
export type CommandOutputSink = (output: CommandOutput) => Promise<void>;
const key = (taskId: string, runId: string, callId: string) => createHash('sha256').update(JSON.stringify([taskId, runId, callId])).digest('hex');
export class CommandLogPersistenceError extends Error {
  readonly code = 'EXECUTION_UNCERTAIN';
  constructor() { super('命令日志保存失败，请核对已执行的操作，不能自动重试'); }
}
@Injectable()
export class CommandLogs implements OnApplicationBootstrap {
  private imports = new Map<string, Promise<void>>();
  constructor(@Inject(Database) private db: Database, @Inject(Config) private config: Config, @Inject(DeviceExecution) private devices: DeviceExecution) {}
  async onApplicationBootstrap() {
    await this.db.query("UPDATE command_logs SET status=CASE WHEN source='desktop' THEN 'local' ELSE 'interrupted' END,error='服务重启，保留已收到的命令输出',updated=now() WHERE status='running'");
  }
  async capture<T>(taskId: string, runId: string, callId: string, secrets: string[], operation: (sink: CommandOutputSink) => Promise<T>): Promise<T> {
    const id = key(taskId, runId, callId);
    const created = await this.db.one("INSERT INTO command_logs(id,task_id,run_id,call_id,status) VALUES($1,$2,$3,$4,'running') ON CONFLICT(id) DO NOTHING RETURNING id", [id, taskId, runId, callId]);
    if (!created) throw new ConflictException('这次命令已有执行记录，请核对已有结果，不能重复执行');
    return this.record(id, secrets, operation);
  }
  private async record<T>(id: string, secrets: string[], operation: (sink: CommandOutputSink) => Promise<T>, interrupted = false): Promise<T> {
    const states = { stdout: { redactor: logRedactor(secrets), characters: 0, bytes: 0 }, stderr: { redactor: logRedactor(secrets), characters: 0, bytes: 0 }, combined: { redactor: logRedactor(secrets), characters: 0, bytes: 0 } };
    let sequence = 0, seen = false, accepting = true, chain = Promise.resolve(), failure: unknown;
    const append = async (channel: CommandOutput['channel'], value: string) => {
      for (let start = 0; start < value.length;) {
        let end = Math.min(start + 32000, value.length);
        if (end < value.length && /[\uD800-\uDBFF]/.test(value[end - 1]!)) end--;
        const text = value.slice(start, end), state = states[channel];
        await this.db.query('INSERT INTO command_log_chunks(log_id,sequence,channel,position,content) VALUES($1,$2,$3,$4,$5)', [id, sequence++, channel, state.characters, text]);
        state.characters += text.length; start = end;
      }
    };
    const sink: CommandOutputSink = output => {
      if (!accepting) return Promise.resolve();
      seen = true;
      chain = chain.then(async () => {
        if (failure) return;
        const state = states[output.channel], bytes = Buffer.from(output.data, 'base64'); state.bytes += bytes.length;
        await append(output.channel, state.redactor.push(bytes));
      }).catch(error => { failure ||= error; });
      return chain.then(() => { if (failure) throw new CommandLogPersistenceError(); });
    };
    let completed = false;
    try { const result = await operation(sink); completed = true; return result; }
    finally {
      accepting = false; await chain;
      if (!failure) try {
        for (const channel of ['stdout', 'stderr', 'combined'] as const) await append(channel, states[channel].redactor.finish());
      } catch (error) { failure = error; }
      const status = failure || !completed || interrupted ? 'interrupted' : seen ? 'completed' : 'unavailable';
      try { await this.db.query('UPDATE command_logs SET status=$2,streams=$3,error=$4,updated=now() WHERE id=$1', [id, status,
        JSON.stringify(Object.fromEntries(Object.entries(states).map(([channel, state]) => [channel, { bytes: state.bytes, characters: state.characters }]))),
        failure ? '日志保存失败，已保留收到的部分输出' : !completed || interrupted ? '执行中断，已保留收到的部分输出' : !seen ? '执行环境尚未支持完整日志，请更新后端执行镜像' : null]);
      } catch { throw new CommandLogPersistenceError(); }
      if (failure) throw new CommandLogPersistenceError();
    }
  }
  async reference(taskId: string, runId: string, callId: string) {
    const id = key(taskId, runId, callId), row = await this.db.one('SELECT id,status,source FROM command_logs WHERE id=$1 AND task_id=$2', [id, taskId]);
    return row ? { url: `/tasks/${taskId}/command-logs/${id}`, status: row.status, source: row.source } : null;
  }
  async attachLocal(task: SubtaskScope & { id: string; owner_id: string; workspace_id: string }, runId: string, callId: string, tool: string, args: unknown, secrets: string[],runtimeShell?:RuntimeShell) {
    const target = await this.devices.target(task.owner_id, task.workspace_id), id = key(task.id, runId, callId);
    const context = { owner: task.owner_id, workspace: task.workspace_id, device: target.device_id,
      digest: executionIdentity({taskId:task.id,runId,workspaceId:task.workspace_id,tool,args,runtimeShell,settingsVersion:activeSettingsVersion(),...(['bash','powershell'].includes(tool)?{shellSandbox:executionContext.getStore()?.settings.shellSandbox}:{}),...(isolatedSubtask(task)?{subtaskInputs:task.subtask_spec?.inputFiles||[],subtaskRetryOf:task.subtask_spec?.retryOf,subtaskSource:task.subtask_spec?.source,subtaskLayout:task.subtask_spec?.workspaceLayout}:{})}), secrets };
    await this.db.query("INSERT INTO command_logs(id,task_id,run_id,call_id,status,source,local_context) VALUES($1,$2,$3,$4,'local','desktop',$5) ON CONFLICT(id) DO NOTHING",
      [id, task.id, runId, callId, this.config.encrypt(JSON.stringify(context))]);
  }
  private async local(row: any) {
    const context = JSON.parse(this.config.decrypt(row.local_context));
    const target = await this.devices.target(context.owner, context.workspace);
    if (target.device_id !== context.device) throw new DeviceExecutionError('命令日志仍在原执行设备，请连接原来的本机空间');
    const original = await this.db.one('SELECT digest FROM execution_calls WHERE id=$1 AND task_id=$2 AND owner_id=$3 AND device_id=$4 AND workspace_id=$5', [row.id, row.task_id, context.owner, context.device, context.workspace]);
    if (!original || original.digest !== context.digest) throw new NotFoundException('该命令没有可核对的本机执行记录');
    const request = (args: Record<string, unknown>) => this.devices.call(context.owner, { id: randomUUID(), taskId: row.task_id, runId: row.run_id, workspaceId: context.workspace,
      tool: 'command_log', authorized: true, deadline: Date.now() + 30000, args: { executionId: row.id, digest: context.digest, ...args } });
    const manifest = await request({ action: 'stat' });
    if (manifest.status === 'running') return { ...row, status: 'running', error: null };
    if (!['completed', 'interrupted'].includes(manifest.status) || !Number.isSafeInteger(manifest.bytes) || manifest.bytes < 0 || !/^[a-f0-9]{64}$/.test(manifest.hash)) throw new BadRequestException('本机命令日志版本无效');
    const existing = this.imports.get(row.id);
    if (existing) await existing;
    else {
      const current = await this.db.one('SELECT streams FROM command_logs WHERE id=$1 AND task_id=$2', [row.id, row.task_id]);
      if (!current) throw new NotFoundException('命令日志不存在');
      if (current.streams?.combined?.hash === manifest.hash) return this.db.one('SELECT * FROM command_logs WHERE id=$1 AND task_id=$2', [row.id, row.task_id]);
      // Recheck after the database await: concurrent viewers share one import.
      const raced = this.imports.get(row.id);
      if (raced) { await raced; return this.db.one('SELECT * FROM command_logs WHERE id=$1 AND task_id=$2', [row.id, row.task_id]); }
      const importing = (async () => {
        await this.db.transaction(async tx => {
          await tx.query('DELETE FROM command_log_chunks WHERE log_id=$1', [row.id]);
          await tx.query("UPDATE command_logs SET status='running',streams='{}',error=NULL,updated=now() WHERE id=$1", [row.id]);
        });
        await this.record(row.id, context.secrets, async sink => {
          let offset = 0; const hash = createHash('sha256');
          await sink({ channel: 'combined', data: '' });
          while (offset < manifest.bytes) {
            const part = await request({ action: 'read', offset, hash: manifest.hash, bytes: manifest.bytes });
            if (typeof part.data !== 'string' || part.data.length > 90000 || part.data.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(part.data)) throw Error('本机日志分段无效');
            const data = Buffer.from(part.data, 'base64');
            if (!data.length || part.offset !== offset || part.nextOffset !== offset + data.length || part.nextOffset > manifest.bytes) throw Error('本机日志分段不连续');
            hash.update(data); await sink({ channel: 'combined', data: part.data }); offset = part.nextOffset;
          }
          if (hash.digest('hex') !== manifest.hash) throw Error('本机日志内容校验失败，请重试读取');
        }, manifest.status === 'interrupted');
        await this.db.query("UPDATE command_logs SET streams=jsonb_set(streams,'{combined,hash}',to_jsonb($2::text)) WHERE id=$1", [row.id, manifest.hash]);
      })();
      this.imports.set(row.id, importing);
      try { await importing; }
      catch (error) {
        await this.db.query("UPDATE command_logs SET status='local',error='本机日志读取尚未完成，可重试读取',updated=now() WHERE id=$1", [row.id]).catch(() => {});
        throw error;
      } finally { this.imports.delete(row.id); }
    }
    return this.db.one('SELECT * FROM command_logs WHERE id=$1 AND task_id=$2', [row.id, row.task_id]);
  }
  async require(taskId: string, id: string) {
    let row = await this.db.one('SELECT * FROM command_logs WHERE id=$1 AND task_id=$2', [id, taskId]);
    if (!row) throw new NotFoundException('命令日志不存在');
    if (row.source === 'desktop') try { row = await this.local(row); }
    catch (error) {
      if (error instanceof DeviceExecutionError || error instanceof NotFoundException || error instanceof BadRequestException) throw error;
      throw new DeviceExecutionError('本机命令日志读取未完成，请重试读取', 'TOOL_ERROR');
    }
    if (!row) throw new NotFoundException('命令日志不存在');
    const tails = await this.db.rows('SELECT DISTINCT ON(channel) channel,position,content FROM command_log_chunks WHERE log_id=$1 ORDER BY channel,position DESC', [id]);
    for (const channel of ['stdout', 'stderr', 'combined']) {
      const tail = tails.find(value => value.channel === channel);
      row.streams[channel] = { ...row.streams[channel], characters: tail ? Number(tail.position) + tail.content.length : 0 };
    }
    return { id: row.id, status: row.status, source: row.source, streams: row.streams, error: row.error };
  }
  private channel(source: string, requested?: string) {
    const channels = source === 'desktop' ? ['combined'] : ['stdout', 'stderr'];
    const channel = requested || channels[0]!;
    if (!channels.includes(channel)) throw new BadRequestException('日志类型无效');
    return channel;
  }
  async page(taskId: string, id: string, channel: string | undefined, position: string) {
    const metadata = await this.require(taskId, id), offset = Number(position || 0);
    channel = this.channel(metadata.source, channel);
    if (!Number.isSafeInteger(offset) || offset < 0) throw new BadRequestException('日志分页参数无效');
    const preceding = await this.db.one('SELECT position FROM command_log_chunks WHERE log_id=$1 AND channel=$2 AND position<=$3 ORDER BY position DESC LIMIT 1', [id, channel, offset]);
    const start = Number(preceding?.position ?? offset);
    const rows = await this.db.rows('SELECT position,content FROM command_log_chunks WHERE log_id=$1 AND channel=$2 AND position>=$3 ORDER BY position LIMIT 8', [id, channel, start]);
    const available = rows.map(row => row.content).join('').slice(offset - start);
    let end = Math.min(32000, available.length);
    if (end < available.length && /[\uD800-\uDBFF]/.test(available[end - 1]!)) end--;
    const text = available.slice(0, end), nextOffset = offset + text.length;
    return { ...metadata, channel, offset, text, nextOffset: nextOffset < metadata.streams[channel].characters ? nextOffset : null };
  }
  async download(taskId: string, id: string, requested?: string) {
    const metadata = await this.require(taskId, id), channel = this.channel(metadata.source, requested);
    // Resolve access and channel before sending HTTP headers. Opening the
    // stream must not trigger a second desktop transfer or a late auth error.
    return { channel, contents: this.chunks(id, channel) };
  }
  private async *chunks(id: string, channel: string) {
    let sequence = -1;
    while (true) {
      const rows = await this.db.rows('SELECT sequence,content FROM command_log_chunks WHERE log_id=$1 AND channel=$2 AND sequence>$3 ORDER BY sequence LIMIT 16', [id, channel, sequence]);
      if (!rows.length) return;
      for (const row of rows) { sequence = Number(row.sequence); yield row.content; }
    }
  }
}
