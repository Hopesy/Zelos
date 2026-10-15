import { ConflictException } from '@nestjs/common';
import type { Sql } from './database.js';

export const contextBusySql = "COALESCE(agent_state->'contextOperation'->>'status','') IN ('running','cancelling','prepared')";
export function contextBusy(operation: any) { return ['running','cancelling','prepared'].includes(operation?.status); }
/** Caller holds the owner lock; serialize every session writer with compaction. */
export async function requireContextIdle(sql: Sql, id: string, answering = false, coordinationScope?: string) {
  if(!answering&&(await sql.query("SELECT id FROM tasks WHERE id=$1 AND extension_operation->>'status'='running'",[id])).rows.length)
    throw new ConflictException('插件正在切换会话，请等待完成后再操作');
  if(!answering && (await sql.query("SELECT parent.id FROM tasks child JOIN tasks parent ON parent.id=child.parent_task_id WHERE child.id=$1 AND parent.status='running'",[id])).rows.length)
    throw new ConflictException('子任务正在由父任务管理，请先停止父任务；需要答复的问题可直接在消息流处理');
  if(!answering && (await sql.query("SELECT id FROM tasks WHERE parent_task_id=$1 AND status IN ('queued','running','waiting') AND ($2::text IS NULL OR coordination_id IS DISTINCT FROM $2) LIMIT 1",[id,coordinationScope || null])).rows.length)
    throw new ConflictException('仍有未结束的子任务，请先停止子任务后再操作');
  if((await sql.query("SELECT active.id FROM tasks current JOIN tasks active ON active.id=current.id OR active.workspace_id=current.workspace_id WHERE current.id=$1 AND active.file_checkpoint_operation->>'status'='running' LIMIT 1",[id])).rows.length)
    throw new ConflictException('正在操作文件检查点，请等待完成后再操作');
  if ((await sql.query("SELECT id FROM tasks WHERE id=$1 AND resource_refresh->>'status' IN ('running','cancelling')", [id])).rows.length)
    throw new ConflictException('正在刷新会话资源，请等待刷新完成或取消后再操作');
  if ((await sql.query(`SELECT id FROM tasks WHERE id=$1 AND ${contextBusySql}`, [id])).rows.length)
    throw new ConflictException('正在整理对话上下文，请等待完成或取消压缩后再操作');
}
