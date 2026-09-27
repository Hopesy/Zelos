import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { CronExpressionParser } from "cron-parser";
import { Database } from "./database.js";
import { ProjectsService } from "./projects.js";
import { TasksService } from "./tasks.js";
import { ActivityService } from "./activity.js";
import { scheduleTiming, type ScheduleTiming } from "./schedule-time.js";

export interface ScheduleInput extends ScheduleTiming {
  name: string;
  prompt: string;
  enabled: boolean;
  projectId?: string;
}
@Injectable()
export class SchedulesService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private timer?: NodeJS.Timeout;
  private pending?: Promise<void>;
  constructor(
    @Inject(Database) private db: Database,
    @Inject(ProjectsService) private projects: ProjectsService,
    @Inject(TasksService) private tasks: TasksService,
    @Inject(ActivityService) private activity: ActivityService,
  ) {}
  onApplicationBootstrap() {
    this.timer = setInterval(() => {
      void this.tick().catch((e) =>
        console.error("Schedule queue:", e.message),
      );
    }, 1000);
    this.timer.unref();
  }
  list(owner: string) {
    return this.db.rows(
      "SELECT * FROM schedules WHERE owner_id=$1 ORDER BY created DESC",
      [owner],
    );
  }
  async get(owner: string, id: string) {
    const row = await this.db.one(
      "SELECT * FROM schedules WHERE id=$1 AND owner_id=$2",
      [id, owner],
    );
    if (!row) throw new NotFoundException("定时任务不存在");
    return row;
  }
  async save(owner: string, value: ScheduleInput, id?: string) {
    if (id) await this.get(owner, id);
    if (value.projectId)
      await this.projects.get(owner, value.projectId, "write");
    const { next, cron } = scheduleTiming(value);
    return this.db.one(
      `INSERT INTO schedules(id,owner_id,project_id,name,prompt,frequency,cron,timezone,next_run,enabled) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      ON CONFLICT(id) DO UPDATE SET project_id=$3,name=$4,prompt=$5,frequency=$6,cron=$7,timezone=$8,next_run=$9,enabled=$10,last_error=NULL RETURNING *`,
      [
        id || randomUUID(),
        owner,
        value.projectId || null,
        value.name,
        value.prompt,
        value.frequency,
        cron,
        value.timezone,
        next,
        value.enabled,
      ],
    );
  }
  async toggle(owner: string, id: string, enabled: boolean) {
    const row = await this.get(owner, id);
    if (enabled && row.project_id)
      await this.projects.get(owner, row.project_id, "write");
    const next =
      enabled && row.cron
        ? CronExpressionParser.parse(row.cron, { tz: row.timezone })
            .next()
            .toDate()
        : row.next_run;
    if (enabled && !row.cron && (!next || new Date(next) <= new Date()))
      throw new BadRequestException("单次任务已过期，请编辑执行时间后启用");
    return this.db.one(
      "UPDATE schedules SET enabled=$3,next_run=$4,last_error=CASE WHEN $3 THEN NULL ELSE last_error END WHERE id=$1 AND owner_id=$2 RETURNING *",
      [id, owner, enabled, next],
    );
  }
  preview(value: ScheduleTiming) {
    return scheduleTiming(value);
  }
  async runNow(owner: string, id: string, key: string) {
    const row = await this.get(owner, id);
    return this.tasks.create(
      owner,
      {
        prompt: row.prompt,
        projectId: row.project_id || undefined,
        scheduleId: id,
        idempotencyKey: `manual-schedule:${id}:${key}`,
      },
      false,
      true,
    );
  }
  async remove(owner: string, id: string) {
    await this.get(owner, id);
    await this.db.query("DELETE FROM schedules WHERE id=$1 AND owner_id=$2", [
      id,
      owner,
    ]);
    return { ok: true };
  }
  tick(now = new Date()) {
    if (this.pending) return this.pending;
    this.pending = this.dispatch(now).finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }
  private async dispatch(now: Date) {
    const due = await this.db.rows(
      "SELECT * FROM schedules WHERE enabled=true AND next_run <= $1 ORDER BY next_run LIMIT 20",
      [now],
    );
    for (const row of due) {
      try {
        await this.tasks.create(
          row.owner_id,
          {
            prompt: row.prompt,
            projectId: row.project_id || undefined,
            scheduleId: row.id,
            idempotencyKey: `schedule:${row.id}:${new Date(row.next_run).toISOString()}`,
          },
          true,
        );
        const next = row.cron
          ? CronExpressionParser.parse(row.cron, {
              tz: row.timezone,
              currentDate: now,
            })
              .next()
              .toDate()
          : null;
        await this.db.query(
          "UPDATE schedules SET next_run=$2,last_run=$3,last_attempt=$3,last_error=NULL,enabled=$4 WHERE id=$1 AND next_run=$5",
          [row.id, next, now, Boolean(next), row.next_run],
        );
      } catch (error) {
        const message = (
          error instanceof Error ? error.message : "调度失败"
        ).slice(0, 500);
        await this.db.transaction(async (tx) => {
          const paused = (
            await tx.query(
              "UPDATE schedules SET enabled=false,last_error=$2,last_attempt=$3 WHERE id=$1 AND next_run=$4 AND enabled=true RETURNING id",
              [row.id, message, now, row.next_run],
            )
          ).rows[0];
          if (paused)
            await this.activity.notify(tx, {
              owner: row.owner_id,
              key: `schedule:${row.id}:${new Date(row.next_run).toISOString()}`,
              title: "定时任务已暂停：" + row.name,
              status: "failed",
              scheduleId: row.id,
            });
        });
      }
    }
  }
  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.pending;
  }
}
