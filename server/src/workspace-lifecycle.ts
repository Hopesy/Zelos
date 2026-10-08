import { ConflictException, NotFoundException } from "@nestjs/common";
import type { Sql } from "./database.js";
import { randomUUID } from "node:crypto";

// The caller holds the owner row lock. Existing task directories stay untouched;
// only newly created tasks without an explicit workspace use this shared root.
export async function ensureDefaultWorkspace(sql: Sql, owner: string) {
  const existing = (await sql.query("SELECT id FROM workspace_catalog WHERE owner_id=$1 AND is_default=true", [owner])).rows[0];
  if (existing) return existing;
  return (await sql.query(
    "INSERT INTO workspace_catalog(id,owner_id,name,is_default) VALUES($1,$2,'默认工作空间',true) RETURNING id",
    [randomUUID(), owner],
  )).rows[0];
}

// Call inside the same owner-locked transaction that queues work or changes state.
export async function requireActiveWorkspace(sql: Sql, owner: string, id?: string | null) {
  if (!id) return;
  const row = (await sql.query("SELECT id,execution_target,device_id,archived_at,deleted_at,plugin_operation,instructions FROM workspace_catalog WHERE id=$1 AND owner_id=$2", [id, owner])).rows[0];
  if (!row) throw new NotFoundException("工作空间不存在");
  if((await sql.query("SELECT owner_id FROM pi_package_state WHERE owner_id=$1 AND operation->>'status'='running'",[owner])).rows.length)throw new ConflictException('正在更新扩展包，请等待完成后再执行');
  if(row.plugin_operation?.status==='running')throw new ConflictException('正在更新工作空间插件，请等待完成后再执行');
  if((await sql.query("SELECT id FROM workspace_catalog WHERE owner_id=$1 AND plugin_operation->>'status'='running' AND plugin_operation->>'scope'='personal' LIMIT 1",[owner])).rows.length)throw new ConflictException('正在更新个人插件，请等待完成后再执行');
  if (row.deleted_at) throw new ConflictException("工作空间已在回收站，请先恢复后再执行");
  if (row.archived_at) throw new ConflictException("工作空间已归档，请先恢复使用后再执行");
  return row;
}
