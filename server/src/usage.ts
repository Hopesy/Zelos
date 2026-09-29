import { Inject, Injectable, HttpException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Database, type Sql } from "./database.js";
export const taskLimit = () =>
  Math.max(0, Number(process.env.MONTHLY_TASK_LIMIT) || 0);
@Injectable()
export class UsageService {
  constructor(@Inject(Database) private db: Database) {}
  async reserve(tx: Sql, owner: string, id: string) {
    await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
    const limit = taskLimit();
    if (limit) {
      const count = (
        await tx.query(
          "SELECT count(*) AS n FROM usage_entries WHERE owner_id=$1 AND kind='task' AND created>=date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'",
          [owner],
        )
      ).rows[0];
      if (Number(count.n) >= limit)
        throw new HttpException(
          "本月任务额度已用完，请联系部署管理员调整配额",
          429,
        );
    }
    await tx.query(
      "INSERT INTO usage_entries(id,owner_id,resource_id,kind) VALUES($1,$2,$3,'task')",
      [randomUUID(), owner, id],
    );
  }
  async record(owner: string, id: string, usage: any, options?: { sql?: Sql; id?: string }) {
    const count = (value: unknown) =>
      Math.max(0, Math.min(100000000, Math.floor(Number(value) || 0)));
    await (options?.sql || this.db).query(
      "INSERT INTO usage_entries(id,owner_id,resource_id,kind,input_tokens,output_tokens,cache_tokens) VALUES($1,$2,$3,'tokens',$4,$5,$6) ON CONFLICT(id) DO NOTHING",
      [
        options?.id || randomUUID(),
        owner,
        id,
        count(usage.input),
        count(usage.output),
        count(usage.cacheRead) + count(usage.cacheWrite),
      ],
    );
  }
  async summary(owner: string) {
    const data = await this.db.one(
      "SELECT count(*) FILTER(WHERE kind='task')::int AS tasks,COALESCE(sum(input_tokens),0)::text AS input_tokens,COALESCE(sum(output_tokens),0)::text AS output_tokens,COALESCE(sum(cache_tokens),0)::text AS cache_tokens FROM usage_entries WHERE owner_id=$1 AND created>=date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'",
      [owner],
    );
    const files = await this.db.one(
      "SELECT count(*)::int AS count,COALESCE(sum(size),0)::text AS bytes FROM files WHERE owner_id=$1",
      [owner],
    );
    const jobs = await this.db.one(
      "SELECT count(*)::int AS total,count(*) FILTER(WHERE status='completed')::int AS completed FROM integration_jobs WHERE owner_id=$1 AND created>=date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'",
      [owner],
    );
    return {
      month: new Date().toISOString().slice(0, 7),
      timezone: "UTC",
      ...data,
      files,
      jobs,
      taskLimit: taskLimit(),
      billing: "bring-your-own-provider",
    };
  }
}
