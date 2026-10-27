import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Database, type Sql } from "./database.js";
import { resourceAccess, projectAccess } from "./access.js";
import {
  notificationPolicy,
  type NoticeQuestion,
} from "./notification-policy.js";

@Injectable()
export class ActivityService {
  constructor(@Inject(Database) private db: Database) {}
  async notify(
    tx: Sql,
    value: {
      owner: string;
      key: string;
      title: string;
      status: string;
      taskId?: string;
      jobId?: string;
      scheduleId?: string;
      question?: NoticeQuestion;
      unchanged?: boolean;
    },
  ) {
    const task = value.taskId
      ? (
          await tx.query(
            "SELECT kind,parent_task_id,agent_state,title,status FROM tasks WHERE id=$1 AND owner_id=$2",
            [value.taskId, value.owner],
          )
        ).rows[0]
      : undefined;
    const question =
      value.question ||
      (value.status === "waiting" ? task?.agent_state?.question : undefined);
    if (
      question &&
      (!task ||
        task.agent_state?.question?.id !== question.id ||
        !["running", "waiting", "interrupted"].includes(task.status) ||
        (question.expiresAt !== undefined && question.expiresAt <= Date.now()))
    )
      return;
    const policy = notificationPolicy({
      ...value,
      question,
      title: task?.kind === "assistant_main" ? "云端助理" : value.title,
      taskKind: task?.kind,
      child: !!task?.parent_task_id,
      taskJob: !!value.taskId && !!value.jobId,
      recovering:
        value.status === "interrupted" && !!task?.agent_state?.restartPending,
      schedule: !!value.scheduleId,
    });
    if (!policy) return;
    if (policy.kind === "failure")
      await tx.query(
        `UPDATE notifications SET resolved_at=now(),read_at=COALESCE(read_at,now())
      WHERE owner_id=$1 AND kind='failure' AND resolved_at IS NULL AND event_key<>$2
        AND NOT EXISTS(SELECT 1 FROM notifications prior WHERE prior.owner_id=$1 AND prior.event_key=$2)
        AND (CASE WHEN $4::text IS NOT NULL THEN job_id=$4 WHEN $5::text IS NOT NULL THEN schedule_id=$5 ELSE task_id=$3 AND job_id IS NULL END)`,
        [
          value.owner,
          value.key,
          value.taskId || null,
          value.jobId || null,
          value.scheduleId || null,
        ],
      );
    await tx.query(
      `INSERT INTO notifications(id,owner_id,event_key,title,status,task_id,job_id,schedule_id,kind,summary,question_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(owner_id,event_key) DO NOTHING`,
      [
        randomUUID(),
        value.owner,
        question ? `question:${value.taskId}:${question.id}` : value.key,
        policy.title.slice(0, 160),
        value.status,
        value.taskId || null,
        value.jobId || null,
        value.scheduleId || null,
        policy.kind,
        policy.summary,
        policy.questionId,
      ],
    );
  }
  private visible = `n.owner_id=$1 AND (n.task_id IS NULL OR EXISTS(SELECT 1 FROM tasks t WHERE t.id=n.task_id AND ${resourceAccess("t", "$1")})) AND (n.schedule_id IS NULL OR EXISTS(SELECT 1 FROM schedules s WHERE s.id=n.schedule_id AND s.owner_id=$1))`;
  private fields = `n.*,CASE WHEN t.kind='assistant_main' THEN '云端助理' ELSE n.title END AS title,t.kind AS task_kind,
    to_char(n.created AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_created`;
  async reconcile(owner: string) {
    await this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      await this.reconcileIn(tx, owner);
    });
  }
  private async reconcileIn(tx: Sql, owner: string) {
    // Recovery and expired plugin prompts may change state without a live renderer.
    await tx.query(
      `UPDATE notifications n SET resolved_at=now(),read_at=COALESCE(read_at,now())
      WHERE n.owner_id=$1 AND n.kind<>'result' AND n.resolved_at IS NULL AND (
        (n.task_id IS NOT NULL AND EXISTS(SELECT 1 FROM tasks t WHERE t.id=n.task_id AND (
          (n.question_id IS NOT NULL AND (COALESCE(t.agent_state->'question'->>'id','')<>n.question_id
            OR t.status NOT IN ('running','waiting','interrupted')
            OR COALESCE((t.agent_state->'question'->>'expiresAt')::double precision,1e30)<extract(epoch from clock_timestamp())*1000))
          OR (n.question_id IS NULL AND n.job_id IS NULL AND (t.status NOT IN ('failed','blocked','interrupted') OR t.agent_state->>'restartPending'='true')))))
        OR (n.job_id IS NOT NULL AND EXISTS(SELECT 1 FROM integration_jobs j WHERE j.id=n.job_id AND j.status NOT IN ('failed','interrupted')))
        OR (n.schedule_id IS NOT NULL AND EXISTS(SELECT 1 FROM schedules s WHERE s.id=n.schedule_id AND (s.enabled OR s.last_error IS NULL))))`,
      [owner],
    );
    const waiting = (
      await tx.query(
        `SELECT id,title,agent_state->'question' AS question FROM tasks t
      WHERE owner_id=$1 AND status IN ('running','waiting','interrupted') AND agent_state->'question'->>'id' IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM notifications n WHERE n.owner_id=$1 AND n.task_id=t.id AND n.question_id=t.agent_state->'question'->>'id')
      AND COALESCE((agent_state->'question'->>'expiresAt')::double precision,1e30)>extract(epoch from clock_timestamp())*1000`,
        [owner],
      )
    ).rows;
    for (const task of waiting)
      await this.notify(tx, {
        owner,
        key: "",
        title: task.title,
        status: "waiting",
        taskId: task.id,
        question: task.question,
      });
  }
  async resolveQuestion(
    tx: Sql,
    owner: string,
    taskId: string,
    questionId: string,
  ) {
    await tx.query(
      "UPDATE notifications SET resolved_at=COALESCE(resolved_at,now()),read_at=COALESCE(read_at,now()) WHERE owner_id=$1 AND task_id=$2 AND question_id=$3",
      [owner, taskId, questionId],
    );
  }
  async sync(owner: string) {
    await this.reconcile(owner);
    const [recent, pending] = await Promise.all([
      this.notifications(owner),
      this.db.rows(
        `SELECT ${this.fields} FROM notifications n LEFT JOIN tasks t ON t.id=n.task_id
        WHERE ${this.visible} AND n.kind<>'result' AND n.resolved_at IS NULL ORDER BY n.created DESC,n.id DESC`,
        [owner],
      ),
    ]);
    return { ...recent, pending };
  }
  async claim(owner: string, ids: string[]) {
    return this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      await this.reconcileIn(tx, owner);
      const { rows } = await tx.query(
        `UPDATE notifications n SET alerted_at=now() WHERE ${this.visible}
        AND n.id=ANY($2::text[]) AND n.kind<>'result' AND n.resolved_at IS NULL AND n.read_at IS NULL AND n.alerted_at IS NULL RETURNING n.id`,
        [owner, ids],
      );
      return { ids: rows.map((row) => row.id) };
    });
  }
  async notifications(
    owner: string,
    unreadOnly = false,
    offset = 0,
    before?: { created: string; id: string },
  ) {
    const [items, count] = await Promise.all([
      this.db.rows(
        `SELECT ${this.fields} FROM notifications n LEFT JOIN tasks t ON t.id=n.task_id WHERE ${this.visible} AND ($2=false OR n.read_at IS NULL)
          AND ($4::timestamptz IS NULL OR (n.created,n.id)<($4::timestamptz,$5::text)) ORDER BY n.created DESC,n.id DESC LIMIT 21 OFFSET $3`,
        [
          owner,
          unreadOnly,
          offset,
          before?.created || null,
          before?.id || null,
        ],
      ),
      this.db.one(
        `SELECT count(*) AS n FROM notifications n WHERE ${this.visible} AND n.read_at IS NULL`,
        [owner],
      ),
    ]);
    return {
      items: items.slice(0, 20),
      hasMore: items.length > 20,
      next:
        items.length > 20
          ? { created: items[19].cursor_created, id: items[19].id }
          : null,
      unread: Number(count.n),
    };
  }
  async readMany(owner: string, ids: string[]) {
    await this.db.query(
      `UPDATE notifications n SET read_at=COALESCE(read_at,now()) WHERE ${this.visible} AND n.id=ANY($2::text[])`,
      [owner, ids],
    );
    return { ok: true };
  }
  async markRead(owner: string, id?: string) {
    const changed = await this.db.rows(
      `UPDATE notifications n SET read_at=COALESCE(read_at,now()) WHERE ${this.visible} ${id ? "AND n.id=$2" : ""} RETURNING n.id`,
      id ? [owner, id] : [owner],
    );
    if (id && !changed.length) throw new NotFoundException("通知不存在");
    return { ok: true };
  }
  async search(owner: string, query: string, type: string, offset: number) {
    const pattern = "%" + query.replace(/[\\%_]/g, "\\$&") + "%";
    // Only literal substring matching; SQL identifiers and result types are fixed.
    const tasks = `SELECT t.id,t.title,'任务' AS type,'/task/'||t.id AS path,t.updated AS created,CASE WHEN t.title ILIKE $2 THEN t.title WHEN t.prompt ILIKE $2 THEN t.prompt ELSE m.content END AS content FROM tasks t LEFT JOIN LATERAL (SELECT content FROM messages WHERE task_id=t.id AND content ILIKE $2 ORDER BY created DESC,id DESC LIMIT 1) m ON true WHERE ${resourceAccess("t", "$1")} AND (t.title ILIKE $2 OR t.prompt ILIKE $2 OR m.content IS NOT NULL)`;
    const projects = `SELECT p.id,p.title,'空间' AS type,'/projects/'||p.id AS path,p.created,CASE WHEN p.title ILIKE $2 THEN p.title WHEN p.description ILIKE $2 THEN p.description ELSE p.instructions END AS content FROM projects p WHERE ${projectAccess("p", "$1")} AND (p.title ILIKE $2 OR p.description ILIKE $2 OR p.instructions ILIKE $2)`;
    const files = `SELECT f.id,f.name AS title,'产物' AS type,CASE WHEN EXISTS(SELECT 1 FROM tasks t WHERE t.id=f.task_id AND ${resourceAccess("t", "$1")}) THEN '/task/'||f.task_id||'?file='||f.id ELSE '/api/files/'||f.id||'/download' END AS path,f.created,CASE WHEN f.name ILIKE $2 THEN f.name ELSE f.search_text END AS content FROM files f WHERE ${resourceAccess("f", "$1")} AND (f.name ILIKE $2 OR f.search_text ILIKE $2)`;
    const source =
      type === "任务"
        ? tasks
        : type === "空间"
          ? projects
          : type === "产物"
            ? files
            : [tasks, projects, files].join(" UNION ALL ");
    const rows = await this.db.rows(
      `SELECT id,title,type,path,created,substring(content from GREATEST(strpos(lower(content),lower($3))-60,1) for 240) AS snippet FROM (${source}) matches ORDER BY created DESC,id DESC,type LIMIT 21 OFFSET $4`,
      [owner, pattern, query, offset],
    );
    const indexing = await this.db.one(
      `SELECT count(*) AS n FROM files f WHERE ${resourceAccess("f", "$1")} AND search_status='pending'`,
      [owner],
    );
    return {
      items: rows.slice(0, 20),
      hasMore: rows.length > 20,
      indexing: Number(indexing.n),
    };
  }
}
