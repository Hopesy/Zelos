import { ConflictException, NotFoundException } from "@nestjs/common";
import type { Sql } from "./database.js";

// Call inside the same owner-locked transaction that queues work or changes state.
export async function requireActiveWorkspace(sql: Sql, owner: string, id?: string | null) {
  if (!id) return;
  const row = (await sql.query("SELECT id,execution_target,device_id,archived_at,deleted_at FROM workspace_catalog WHERE id=$1 AND owner_id=$2", [id, owner])).rows[0];
  if (!row) throw new NotFoundException("工作空间不存在");
  if (row.deleted_at) throw new ConflictException("工作空间已在回收站，请先恢复后再执行");
  if (row.archived_at) throw new ConflictException("工作空间已归档，请先恢复使用后再执行");
  return row;
}
