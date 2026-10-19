import { SessionManager } from '@earendil-works/pi-coding-agent';
import { lstat } from './guarded-fs.mjs';
import { readSessionJsonl } from './session-jsonl.js';
import type { Sql } from './database.js';
import { agentPolicy } from './agent-policy.js';

export class ModelRequestFailure extends Error {
  readonly transient: boolean;
  constructor(message: string) {
    super(message);
    this.transient = transientModelFailure(message);
  }
}
export const transientModelFailure = (message: string) =>
  !/\b(?:400|401|403|404)\b|invalid.{0,20}(?:key|token|request)|context.{0,20}(?:length|limit)|insufficient.{0,10}(?:quota|balance)|billing|余额不足/i.test(message) &&
  /timed?\s*out|timeout|ECONNRESET|ETIMEDOUT|ECONNREFUSED|fetch failed|socket hang up|network error|connection error|\b(?:408|429|500|502|503|504|529)\b|overloaded|rate.limit|temporarily unavailable/i.test(message);

export type ProjectRecoveryState = { attempt: number; maxAttempts: number; status: 'waiting' | 'running' | 'exhausted' | 'blocked'; retryAt?: number; error: string };

/** A model-only failure can continue its existing session; uncertain tool effects cannot. */
export async function projectResumeBlock(tx: Sql, task: any): Promise<string | undefined> {
  if (task.stop_requested_at) return '任务已停止';
  if (task.agent_state?.question) return '仍有待处理的问题';
  if ((await tx.query("SELECT id FROM (SELECT DISTINCT ON(data->>'key') id,data FROM events WHERE task_id=$1 AND type='tool_receipt' ORDER BY data->>'key',id DESC) receipts WHERE data->>'status'='started' LIMIT 1", [task.id])).rows.length)
    return '有工具操作尚未确认结果，请先核对已有成果';
  if (!task.session_path) return '缺少可继续的原会话';
  try {
    const stat = await lstat(task.session_path);
    if (!stat.isFile() || stat.isSymbolicLink()) return '原会话文件不可用';
    await readSessionJsonl(task.session_path);
    const pending = new Set<string>();
    for (const entry of SessionManager.open(task.session_path).getBranch()) if (entry.type === 'message') {
      const message = entry.message;
      if (message.role === 'assistant') for (const part of message.content) if (part.type === 'toolCall') pending.add(part.id);
      if (message.role === 'toolResult') pending.delete(message.toolCallId);
    }
    if (pending.size) return '原会话中有工具调用尚未返回结果';
  } catch { return '原会话记录缺失或损坏'; }
}

export async function scheduleProjectRecovery(tx: Sql, task: any, failure: ModelRequestFailure, now = Date.now()) {
  if (!task.coordination_id || !failure.transient || task.stop_requested_at) return false;
  const owner = (await tx.query('SELECT settings FROM users WHERE id=$1', [task.owner_id])).rows[0];
  const policy = agentPolicy(owner?.settings?.agent);
  if (!policy.retries || !policy.projectRecoveries) return false;
  const attempt = Number(task.agent_state?.projectRecovery?.attempt || 0);
  const blocked = await projectResumeBlock(tx, task);
  const state: ProjectRecoveryState = { attempt, maxAttempts: policy.projectRecoveries,
    status: blocked ? 'blocked' : attempt >= policy.projectRecoveries ? 'exhausted' : 'waiting', error: blocked || failure.message };
  if (state.status === 'waiting') {
    state.attempt++;
    state.retryAt = now + Math.min(300000, 30000 * 4 ** attempt);
  }
  const patch = { projectRecovery: state, ...(state.status === 'waiting' ? { resume: true, phase: 'retrying' } : {}) };
  await tx.query('UPDATE tasks SET agent_state=agent_state||$2::jsonb WHERE id=$1', [task.id, JSON.stringify(patch)]);
  await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'project_recovery',$2)", [task.id, JSON.stringify(state)]);
  if (state.status === 'waiting') await tx.query("INSERT INTO events(task_id,type,data) SELECT id,'execution',agent_state FROM tasks WHERE id=$1", [task.id]);
  return state.status === 'waiting';
}
