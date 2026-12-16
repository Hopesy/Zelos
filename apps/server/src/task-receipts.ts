import { BadRequestException, Body, ConflictException, Controller, Get, Inject, Injectable, Param, Post, Query, Req } from "@nestjs/common";
import { z } from "zod";
import { Database } from "./database.js";
import { TasksService } from "./tasks.js";
import { ProjectsService } from "./projects.js";
import { taskTreeSql } from "./task-tree.js";

const resolutionSchema = z.object({
  receiptId: z.string().refine(value => /^[1-9][0-9]{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n),
  outcome: z.enum(["applied", "partially_applied", "not_applied"]),
  note: z.string().trim().min(1).max(1200),
  idempotencyKey: z.uuid(),
}).strict();
type Resolution = z.infer<typeof resolutionSchema>;
const latest = "SELECT DISTINCT ON(data->>'key') id,task_id,data,created FROM events WHERE task_id=$1 AND type='tool_receipt' ORDER BY data->>'key',id DESC";
const receiptItem = (row:any) => ({ eventId: String(row.id), key: row.data.key, name: row.data.name, runId: row.data.runId, status: row.data.status, resolution: row.data.resolution, created: row.created, input: row.input, target: row.target || "cloud" });
const receiptDetails = (source:string) => `SELECT r.id,r.task_id,r.data-'result' AS data,r.created,s.data->'input' AS input,s.data->>'executionTarget' AS target
  FROM (${source}) r LEFT JOIN LATERAL (SELECT data FROM events WHERE task_id=r.task_id AND type='tool_start' AND data->>'name'=r.data->>'name'
    AND (data->>'name') || ':' || (data->>'id')=r.data->>'key' AND data->>'runId'=r.data->>'runId' ORDER BY id DESC LIMIT 1) s ON true`;

/** Human reconciliation never executes a tool or invents an executor result. */
@Injectable()
export class TaskReceipts {
  constructor(@Inject(Database) private db: Database, @Inject(TasksService) private tasks: TasksService, @Inject(ProjectsService) private projects: ProjectsService) {}

  async pendingTree(owner:string,root:string) {
    const source=`SELECT DISTINCT ON(task_id,data->>'key') id,task_id,data,created FROM events
      WHERE task_id IN (SELECT id FROM scope) AND type='tool_receipt' ORDER BY task_id,data->>'key',id DESC`;
    const rows=await this.db.rows(`${taskTreeSql} ${receiptDetails(source)} WHERE r.data->>'status'='started' ORDER BY r.id DESC`,[owner,root]);
    return rows.map(row=>({...receiptItem(row),task_id:row.task_id}));
  }

  async list(owner: string, taskId: string, offset = 0) {
    const task = await this.tasks.get(owner, taskId);
    const [rows, counts] = await Promise.all([
      this.db.rows(`${receiptDetails(latest)} WHERE r.data->>'status' IN ('started','resolved') ORDER BY CASE WHEN r.data->>'status'='started' THEN 0 ELSE 1 END,r.id DESC LIMIT 20 OFFSET $2`, [taskId, offset]),
      this.db.one(`SELECT count(*) FILTER(WHERE data->>'status'='started') AS pending,count(*) FILTER(WHERE data->>'status' IN ('started','resolved')) AS total FROM (${latest}) r`, [taskId]),
    ]);
    return {
      items: rows.map(receiptItem),
      pending: Number(counts?.pending || 0), total: Number(counts?.total || 0),
      nextOffset: offset + rows.length < Number(counts?.total || 0) ? offset + rows.length : null,
      readOnly: task.readOnly,
    };
  }

  async resolve(owner: string, taskId: string, value: Resolution) {
    const task = await this.tasks.get(owner, taskId, true);
    if (task.project_id) await this.projects.get(owner, task.project_id, "write");
    return this.db.transaction(async tx => {
      // Serialize with resume, follow-up and other receipt decisions.
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      const duplicate = (await tx.query("SELECT data FROM events WHERE task_id=$1 AND type='receipt_resolution' AND data->>'idempotencyKey'=$2", [taskId, value.idempotencyKey])).rows[0];
      if (duplicate) {
        if (duplicate.data.receiptId !== value.receiptId || duplicate.data.outcome !== value.outcome || duplicate.data.note !== value.note)
          throw new ConflictException("这次核对请求已保存，不能用相同标识提交不同结论");
        return { ok: true, duplicate: true };
      }
      const current = (await tx.query("SELECT status FROM tasks WHERE id=$1 FOR UPDATE", [taskId])).rows[0];
      if (!current || ["queued", "running"].includes(current.status)) throw new ConflictException("请先停止任务，待本轮结束后再核对操作结果");
      const receipt = (await tx.query(`SELECT id,data FROM (${latest}) r WHERE id=$2`, [taskId, value.receiptId])).rows[0];
      if (!receipt || receipt.data.status !== "started") throw new ConflictException("回执已更新或已核对，请刷新后查看最新记录");
      const resolution = { outcome: value.outcome, note: value.note, by: owner, at: new Date().toISOString(), receiptId: value.receiptId };
      const { result: _ignored, ...data } = receipt.data;
      await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'tool_receipt',$2),($1,'receipt_resolution',$3)", [taskId, JSON.stringify({ ...data, status: "resolved", resolution }), JSON.stringify({ ...value, key: data.key, by: owner, at: resolution.at })]);
      // Acknowledging an effect is not a new completion verdict or a retry grant.
      const pending = Number((await tx.query(`SELECT count(*) AS n FROM (${latest}) r WHERE data->>'status'='started'`, [taskId])).rows[0].n);
      const waiting = current.status === "waiting";
      const summary = pending ? `还有 ${pending} 项操作需要核对，请先检查已有结果` : "操作核对已保存，请继续任务并重新核验成果";
      const saved = (await tx.query("UPDATE tasks SET agent_state=(CASE WHEN $2 THEN agent_state ELSE agent_state-'outcome' END)-'checks'-'verifiedFiles' || $3::jsonb,status=CASE WHEN $2 THEN status ELSE 'blocked' END,error=CASE WHEN $2 THEN error ELSE $4 END,updated=now() WHERE id=$1 RETURNING agent_state,status,error", [taskId, waiting, JSON.stringify(waiting ? {} : { phase: "halted", summary }), summary])).rows[0];
      await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'execution',$2),($1,'state',$3)", [taskId, JSON.stringify(saved.agent_state), JSON.stringify({ status: saved.status, error: saved.error })]);
      return { ok: true, duplicate: false };
    });
  }
}

@Controller("api/tasks/:taskId/receipts")
export class TaskReceiptsController {
  constructor(@Inject(TaskReceipts) private receipts: TaskReceipts) {}
  @Get() list(@Req() req: any, @Param("taskId") taskId: string, @Query("offset") raw?: string) {
    const offset = raw === undefined ? 0 : Number(raw);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) throw new BadRequestException("无效的回执分页位置");
    return this.receipts.list(req.user.id, taskId, offset);
  }
  @Post("resolve") resolve(@Req() req: any, @Param("taskId") taskId: string, @Body() body: unknown) {
    const parsed = resolutionSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException("请选择核对结论并填写依据（最多 1200 字），然后重新提交");
    return this.receipts.resolve(req.user.id, taskId, parsed.data);
  }
}
