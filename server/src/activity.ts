import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Database, type Sql } from "./database.js";
import { resourceAccess, projectAccess } from "./access.js";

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
    },
  ) {
    await tx.query(
      "INSERT INTO notifications(id,owner_id,event_key,title,status,task_id,job_id,schedule_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(owner_id,event_key) DO NOTHING",
      [
        randomUUID(),
        value.owner,
        value.key,
        value.title.slice(0, 160),
        value.status,
        value.taskId || null,
        value.jobId || null,
        value.scheduleId || null,
      ],
    );
  }
  private visible = `n.owner_id=$1 AND (n.task_id IS NULL OR EXISTS(SELECT 1 FROM tasks t WHERE t.id=n.task_id AND ${resourceAccess("t", "$1")})) AND (n.schedule_id IS NULL OR EXISTS(SELECT 1 FROM schedules s WHERE s.id=n.schedule_id AND s.owner_id=$1))`;
  async notifications(owner: string, unreadOnly = false, offset = 0) {
    const [items, count] = await Promise.all([
      this.db.rows(
        `SELECT n.id,n.title,n.status,n.task_id,n.job_id,n.schedule_id,n.read_at,n.created FROM notifications n WHERE ${this.visible} AND ($2=false OR n.read_at IS NULL) ORDER BY n.created DESC,n.id DESC LIMIT 21 OFFSET $3`,
        [owner, unreadOnly, offset],
      ),
      this.db.one(
        `SELECT count(*) AS n FROM notifications n WHERE ${this.visible} AND n.read_at IS NULL`,
        [owner],
      ),
    ]);
    return {
      items: items.slice(0, 20),
      hasMore: items.length > 20,
      unread: Number(count.n),
    };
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
    const indexing = await this.db.one(`SELECT count(*) AS n FROM files f WHERE ${resourceAccess("f", "$1")} AND search_status='pending'`, [owner]);
    return { items: rows.slice(0, 20), hasMore: rows.length > 20, indexing: Number(indexing.n) };
  }
}
