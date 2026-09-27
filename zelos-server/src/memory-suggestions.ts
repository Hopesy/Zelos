import {
  Inject,
  Injectable,
  BadRequestException,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID, createHash } from "node:crypto";
import { Database } from "./database.js";
import { ProjectsService } from "./projects.js";
const normalize = (s: string) => s.replace(/\s+/g, "").toLowerCase();
@Injectable()
export class MemorySuggestionsService {
  constructor(
    @Inject(Database) private db: Database,
    @Inject(ProjectsService) private projects: ProjectsService,
  ) {}
  async task(owner: string, id: string) {
    const task = await this.db.one(
      "SELECT * FROM tasks WHERE id=$1 AND owner_id=$2",
      [id, owner],
    );
    if (!task) throw new NotFoundException("任务不存在");
    if (task.project_id) await this.projects.get(owner, task.project_id);
    return task;
  }
  async list(owner: string, taskId?: string) {
    if (taskId) await this.task(owner, taskId);
    return this.db.rows(
      "SELECT id,task_id,project_id,content,evidence,reason,status,created FROM memory_suggestions WHERE owner_id=$1 AND status='pending' AND ($2::text IS NULL OR task_id=$2) ORDER BY created DESC LIMIT 20",
      [owner, taskId || null],
    );
  }
  async propose(
    owner: string,
    taskId: string,
    value: {
      content: string;
      evidence: string;
      reason?: string;
      scope?: string;
    },
  ) {
    const task = await this.task(owner, taskId),
      user = await this.db.one("SELECT settings FROM users WHERE id=$1", [
        owner,
      ]);
    if (
      user?.settings?.memory === false ||
      user?.settings?.memorySuggestions === false
    )
      return { status: "disabled" };
    const content = value.content.trim(),
      evidence = value.evidence.trim();
    if (
      !content ||
      content.length > 500 ||
      evidence.length < 8 ||
      evidence.length > 500
    )
      throw new BadRequestException(
        "记忆内容最多 500 字，证据需为 8–500 字的用户原话",
      );
    if (
      /(?:sk-[\w-]{12,}|(?:password|api.?key|密码|密钥|验证码)\s*[:：=])/i.test(
        content + " " + evidence,
      )
    )
      throw new BadRequestException("不要将凭据和敏感口令保存为记忆");
    const messages = await this.db.rows(
      "SELECT content FROM messages WHERE task_id=$1 AND role='user'",
      [taskId],
    );
    if (
      !messages.some((m) => normalize(m.content).includes(normalize(evidence)))
    )
      throw new BadRequestException("记忆依据必须来自当前任务的用户原话");
    const project = value.scope === "project" ? task.project_id : null;
    if (value.scope === "project" && !project)
      throw new BadRequestException("此任务没有所属项目");
    const fingerprint = createHash("sha256")
      .update(normalize(content) + "|" + (project || ""))
      .digest("hex");
    return this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      const existing = (
        await tx.query(
          "SELECT id,status FROM memory_suggestions WHERE owner_id=$1 AND fingerprint=$2",
          [owner, fingerprint],
        )
      ).rows[0];
      if (existing) return existing;
      const saved = (
        await tx.query(
          "SELECT content FROM memories WHERE owner_id=$1 AND project_id IS NOT DISTINCT FROM $2",
          [owner, project],
        )
      ).rows;
      if (saved.some((m) => normalize(m.content) === normalize(content)))
        return { status: "already_saved" };
      const counts = (
        await tx.query(
          "SELECT count(*) AS n,count(*) FILTER(WHERE task_id=$2) AS task_count FROM memory_suggestions WHERE owner_id=$1 AND status='pending'",
          [owner, taskId],
        )
      ).rows[0];
      if (Number(counts.n) >= 20 || Number(counts.task_count) >= 3)
        return { status: "limit" };
      return (
        await tx.query(
          "INSERT INTO memory_suggestions(id,owner_id,task_id,project_id,content,evidence,reason,fingerprint) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,status",
          [
            randomUUID(),
            owner,
            taskId,
            project,
            content,
            evidence,
            (value.reason || "").slice(0, 200),
            fingerprint,
          ],
        )
      ).rows[0];
    });
  }
  async accept(
    owner: string,
    id: string,
    value: { content: string; projectId?: string | null },
  ) {
    if (value.projectId) await this.projects.get(owner, value.projectId);
    return this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      const item = (
        await tx.query(
          "SELECT * FROM memory_suggestions WHERE id=$1 AND owner_id=$2 FOR UPDATE",
          [id, owner],
        )
      ).rows[0];
      if (!item) throw new NotFoundException("建议不存在");
      if (item.status === "accepted")
        return { memoryId: item.memory_id, status: "accepted" };
      if (item.status !== "pending")
        throw new BadRequestException("建议已经忽略");
      const memories = (
        await tx.query(
          "SELECT id,content,project_id FROM memories WHERE owner_id=$1",
          [owner],
        )
      ).rows;
      let memoryId = memories.find(
        (m) =>
          normalize(m.content) === normalize(value.content) &&
          m.project_id === (value.projectId || null),
      )?.id;
      if (!memoryId) {
        if (memories.length >= 50)
          throw new BadRequestException("最多保存 50 条记忆，请先整理");
        memoryId = randomUUID();
        await tx.query(
          "INSERT INTO memories(id,owner_id,content,project_id) VALUES($1,$2,$3,$4)",
          [memoryId, owner, value.content.trim(), value.projectId || null],
        );
      }
      await tx.query(
        "UPDATE memory_suggestions SET status='accepted',memory_id=$2,updated=now() WHERE id=$1",
        [id, memoryId],
      );
      return { memoryId, status: "accepted" };
    });
  }
  async dismiss(owner: string, id: string) {
    const row = await this.db.one(
      "UPDATE memory_suggestions SET status='dismissed',updated=now() WHERE id=$1 AND owner_id=$2 AND status='pending' RETURNING id",
      [id, owner],
    );
    if (!row) throw new NotFoundException("建议不存在或已处理");
    return { ok: true };
  }
}
