import { ConflictException } from '@nestjs/common';
import type { Sql } from './database.js';

export const contextBusySql = "COALESCE(agent_state->'contextOperation'->>'status','') IN ('running','cancelling','prepared')";
export function contextBusy(operation: any) { return ['running','cancelling','prepared'].includes(operation?.status); }
/** Caller holds the owner lock; serialize every session writer with compaction. */
export async function requireContextIdle(sql: Sql, id: string) {
  if ((await sql.query(`SELECT id FROM tasks WHERE id=$1 AND ${contextBusySql}`, [id])).rows.length)
    throw new ConflictException('正在整理对话上下文，请等待完成或取消压缩后再操作');
}
