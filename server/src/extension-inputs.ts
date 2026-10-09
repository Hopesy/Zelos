import { randomUUID } from 'node:crypto';
import type { Database } from './database.js';
import { requireActiveWorkspace } from './workspace-lifecycle.js';
import { requireContextIdle } from './agent-context-state.js';

export type ExtensionInput = { kind: 'user' | 'custom'; content: any; options?: any };
/** A background callback is an input producer, never the owner of a model run.
 * Commit to the same outbox used by the foreground queue before acknowledging. */
export async function enqueueExtensionInput(db: Database, owner: string, taskId: string, input: ExtensionInput) {
  const key = randomUUID();
  await db.transaction(async tx => {
    await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [owner]);
    const task = (await tx.query('SELECT * FROM tasks WHERE id=$1 AND owner_id=$2 FOR UPDATE', [taskId, owner])).rows[0];
    if(task?.assistant_id) {
      if(!(await tx.query("SELECT id FROM assistants WHERE id=$1 AND owner_id=$2 AND state='active' AND authorization_version=$3",[task.assistant_id,owner,task.assistant_version])).rows.length)throw Error('云端助手已暂停或授权已撤销');
    } else if(!(await tx.query('SELECT token_hash FROM sessions WHERE user_id=$1 AND expires>now() LIMIT 1',[owner])).rows.length)throw Error('账号已退出或登录已过期，请重新打开会话后恢复插件');
    if (!task || task.stop_requested_at || task.archived_at || ['cancelled', 'interrupted', 'failed', 'waiting','blocked'].includes(task.status))
      throw Error('会话已停止、归档或等待用户处理，后台插件不能自动重新启动');
    await requireActiveWorkspace(tx, owner, task.workspace_id);
    await requireContextIdle(tx, taskId);
    const content = input.kind === 'custom' ? input.content?.content : input.content;
    const prompt = typeof content === 'string' ? content : (content || []).filter((part: any) => part.type === 'text').map((part: any) => part.text).join('\n');
    await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'agent_input',$2)", [taskId,
      JSON.stringify({ key, prompt, mode: 'followUp', version: 1, source: 'extension', native: input })]);
    if (!['running', 'queued'].includes(task.status) && !(input.kind==='custom'&&input.options?.deliverAs==='nextTurn')) {
      await tx.query("UPDATE tasks SET status='queued',error=NULL,agent_state=(agent_state-'question') || '{\"resume\":true,\"backgroundInput\":true}'::jsonb,updated=now() WHERE id=$1", [taskId]);
      await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'state',$2)", [taskId, JSON.stringify({ status: 'queued', source: 'extension' })]);
    }
  });
  return { key, queued: true };
}
