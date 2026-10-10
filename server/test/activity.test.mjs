import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

test(
  "server search, durable notifications and reliable scheduling",
  { timeout: 90000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "zelos-activity-"));
    Object.assign(process.env, {
      DATA_DIR: dir,
      DATABASE_URL: "",
      NODE_ENV: "test",
      ALLOW_REGISTRATION: "true",
      AGENT_MODEL: "",
      AGENT_API_KEY: "",
    });
    const { createApp } = await import("../dist/app.js"),
      { Database } = await import("../dist/database.js"),
      { TasksService } = await import("../dist/tasks.js"),
      { SchedulesService } = await import("../dist/schedules.js"),
      { DeviceExecution } = await import("../dist/device-execution.js"),
      { ActivityService } = await import("../dist/activity.js"),
      { ModelsService } = await import("../dist/models.js"),
      { FilesService } = await import("../dist/files.js"),
      { scheduleTiming } = await import("../dist/schedule-time.js");
    let app = await createApp(true),
      server = app.getHttpAdapter().getInstance();
    const call = async (user, method, path, body) => {
      const r = await server.inject({
        method,
        url: "/api" + path,
        payload: body,
        headers: user ? { cookie: user.cookie } : {},
      });
      return {
        status: r.statusCode,
        data: r.json(),
        cookie: r.cookies.map((c) => c.name + "=" + c.value).join("; "),
      };
    };
    const owner = await call(null, "POST", "/auth/register", {
        email: "owner@activity.test",
        password: "Activity-tests-only-2026",
        name: "Owner",
      }),
      other = await call(null, "POST", "/auth/register", {
        email: "other@activity.test",
        password: "Activity-tests-only-2026",
        name: "Other",
      });
    const db = app.get(Database);
    const seed = async (user, title, content, projectId = null) => {
      const id = randomUUID();
      await db.query(
        "INSERT INTO tasks(id,owner_id,title,prompt,status,project_id) VALUES($1,$2,$3,'Initial request','completed',$4)",
        [id, user.data.id, title, projectId],
      );
      await db.query(
        "INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,'assistant',$3)",
        [randomUUID(), id, content],
      );
      return id;
    };
    const wait = async (check) => {
      for (let i = 0; i < 150; i++) {
        const value = await check();
        if (value) return value;
        await delay(50);
      }
      throw Error("Timed out");
    };
    let privateTask, sharedTask, project;
    try {
      await t.test(
        "search finds conversation bodies, project descriptions and literal file names with current access",
        async () => {
          privateTask = await seed(
            owner,
            "普通标题",
            "只有正文包含北极星发布计划",
          );
          await seed(other, "Other private", "北极星发布计划不属于当前用户");
          project = randomUUID();
          await db.query("INSERT INTO projects(id,owner_id,title,description) VALUES($1,$2,$3,$4)", [project, owner.data.id, "Private project", "项目说明里包含白桦计划"]);
          sharedTask = await seed(
            owner,
            "Shared history",
            "北极星发布计划共享内容",
            project,
          );
          const found = await call(
            owner,
            "GET",
            "/search?q=" + encodeURIComponent("北极星发布计划"),
          );
          assert.equal(found.status, 200);
          assert.deepEqual(
            new Set(found.data.items.map((r) => r.id)),
            new Set([privateTask, sharedTask]),
          );
          assert.ok(
            found.data.items.every((r) => r.snippet.includes("北极星发布计划")),
          );
          assert.equal(
            (
              await call(
                other,
                "GET",
                "/search?q=" + encodeURIComponent("白桦计划"),
              )
            ).data.items.length,
            0,
          );
          await app
            .get(FilesService)
            .put(owner.data.id, "报告_100%.txt", Buffer.from("plain"));
          const literal = await call(
            owner,
            "GET",
            "/search?q=%25&type=" + encodeURIComponent("产物"),
          );
          assert.equal(literal.data.items.length, 1);
          assert.equal(literal.data.items[0].title, "报告_100%.txt");
          assert.equal(
            (await call(owner, "GET", "/search?q=x&offset=-1")).status,
            400,
          );
        },
      );
      await t.test(
        "search paginates records and never exposes another account",
        async () => {
          for (let i = 0; i < 25; i++)
            await seed(owner, "分页任务 " + i, "专用分页线索");
          const first = (
              await call(
                owner,
                "GET",
                "/search?q=" + encodeURIComponent("专用分页线索"),
              )
            ).data,
            second = (
              await call(
                owner,
                "GET",
                "/search?q=" +
                  encodeURIComponent("专用分页线索") +
                  "&offset=20",
              )
            ).data;
          assert.equal(first.items.length, 20);
          assert.equal(first.hasMore, true);
          assert.equal(second.items.length, 5);
          assert.equal(second.hasMore, false);
          assert.equal(
            new Set([...first.items, ...second.items].map((r) => r.id)).size,
            25,
          );
          assert.equal(
            (
              await call(
                other,
                "GET",
                "/search?q=" + encodeURIComponent("白桦计划"),
              )
            ).data.items.length,
            0,
          );
          assert.ok(
            !(
              await call(
                other,
                "GET",
                "/search?q=" + encodeURIComponent("北极星发布计划"),
              )
            ).data.items.some((r) => r.id === sharedTask),
          );
        },
      );
      await t.test(
        "task and job completion persist owner-only notifications with idempotent read state",
        async () => {
          const failing = await app
            .get(TasksService)
            .create(
              owner.data.id,
              {
                prompt: "Missing model creates an honest failure notification",
              },
              true,
            );
          await wait(
            async () =>
              (
                await db.one("SELECT status FROM tasks WHERE id=$1", [
                  failing.id,
                ])
              ).status === "failed",
          );
          let notices = (await call(owner, "GET", "/notifications")).data;
          const item = notices.items.find((n) => n.task_id === failing.id);
          assert.ok(item);
          assert.equal(item.status, "failed");
          const synced=await call(owner,'GET','/notifications/sync');
          assert.equal(synced.status,200);
          assert.ok(synced.data.pending.some(n=>n.id===item.id&&n.kind==='failure'));
          assert.deepEqual((await call(other,'POST','/notifications/claim',{ids:[item.id]})).data.ids,[]);
          assert.equal((await call(owner,'POST','/notifications/claim',{ids:['invalid']})).status,400);
          assert.deepEqual((await call(owner,'POST','/notifications/claim',{ids:[item.id]})).data.ids,[item.id]);
          assert.deepEqual((await call(owner,'POST','/notifications/claim',{ids:[item.id]})).data.ids,[]);
          await call(other,'POST','/notifications/read',{ids:[item.id]});
          assert.equal((await db.one('SELECT read_at FROM notifications WHERE id=$1',[item.id])).read_at,null);
          assert.ok(notices.unread >= 1);
          assert.equal(
            (await call(other, "POST", `/notifications/${item.id}/read`))
              .status,
            404,
          );
          assert.equal(
            (await call(other, "GET", "/notifications")).data.unread,
            0,
          );
          await call(owner, "POST", `/notifications/${item.id}/read`);
          await call(owner, "POST", `/notifications/${item.id}/read`);
          assert.ok(
            !(
              await call(owner, "GET", "/notifications?unread=true")
            ).data.items.some((n) => n.id === item.id),
          );
          const job = (
            await call(owner, "POST", "/jobs", {
              kind: "pdf",
              request: { title: "通知验收", prompt: "真实 PDF 生成通知" },
            })
          ).data;
          await wait(
            async () =>
              (
                await db.one(
                  "SELECT status FROM integration_jobs WHERE id=$1",
                  [job.id],
                )
              ).status === "completed",
          );
          notices = (await call(owner, "GET", "/notifications")).data;
          assert.ok(
            notices.items.some(
              (n) => n.job_id === job.id && n.status === "completed",
            ),
          );
          const activity = app.get(ActivityService),
            value = {
              owner: owner.data.id,
              key: "duplicate-event",
              title: "Only once",
              status: "completed",
              taskId: privateTask,
            };
          await db.transaction(async (tx) => {
            await activity.notify(tx, value);
            await activity.notify(tx, value);
          });
          assert.equal(
            Number(
              (
                await db.one(
                  "SELECT count(*) AS n FROM notifications WHERE event_key='duplicate-event'",
                )
              ).n,
            ),
            1,
          );
          await call(owner, "POST", "/notifications/read-all");
          assert.equal(
            (await call(owner, "GET", "/notifications")).data.unread,
            0,
          );
          await app.close();
          app = await createApp(true);
          server = app.getHttpAdapter().getInstance();
          assert.equal(
            (await call(owner, "GET", "/notifications")).data.unread,
            0,
          );
          assert.ok(
            (await call(owner, "GET", "/notifications")).data.items.some(
              (n) => n.id === item.id && n.read_at,
            ),
          );
        },
      );
      await t.test(
        "calendar rules preview weekdays, multiple weekly days, month ends and DST gaps",
        async () => {
          const now = new Date("2026-09-25T02:00:00Z"),
            base = {
              frequency: "工作日",
              time: "09:00",
              timezone: "Asia/Shanghai",
            };
          assert.equal(
            scheduleTiming(base, now).next.toISOString(),
            "2026-09-28T01:00:00.000Z",
          );
          assert.equal(
            scheduleTiming(
              { ...base, frequency: "每周", weekdays: [2, 4] },
              now,
            ).next.toISOString(),
            "2026-09-29T01:00:00.000Z",
          );
          assert.equal(
            scheduleTiming(
              { ...base, frequency: "每月", monthDay: 31 },
              now,
            ).next.toISOString(),
            "2026-10-31T01:00:00.000Z",
          );
          assert.throws(
            () =>
              scheduleTiming({ ...base, frequency: "每周", weekdays: [] }, now),
            /检查/,
          );
          assert.throws(
            () =>
              scheduleTiming(
                {
                  ...base,
                  frequency: "单次",
                  date: "2027-03-14",
                  time: "02:30",
                  timezone: "America/New_York",
                },
                now,
              ),
            /夏令时/,
          );
          assert.equal(
            (await call(owner, "POST", "/schedules/preview", base)).data
              .occurrences.length,
            5,
          );
        },
      );
      await t.test(
        "run-now deduplicates concurrent requests and leaves the schedule unchanged",
        async () => {
          // Stop only this disposable task runner; no network model is called.
          await app.get(TasksService).onModuleDestroy();
          await app
            .get(ModelsService)
            .save(owner.data.id, {
              provider: "openai-completions",
              model: "fixture",
              baseUrl: "https://example.com/v1",
              apiKey: "fixture-only",
            });
          const schedule = (
            await call(owner, "POST", "/schedules", {
              name: "手动触发",
              prompt: "Run once",
              frequency: "每周",
              time: "09:00",
              timezone: "Asia/Shanghai",
              weekdays: [1, 3, 5],
              enabled: false,
            })
          ).data;
          const key = randomUUID();
          const runs = await Promise.all([
            call(owner, "POST", `/schedules/${schedule.id}/run`, {
              idempotencyKey: key,
            }),
            call(owner, "POST", `/schedules/${schedule.id}/run`, {
              idempotencyKey: key,
            }),
          ]);
          assert.ok(runs.every((r) => r.status === 201));
          assert.equal(runs[0].data.id, runs[1].data.id);
          const again = await call(
            owner,
            "POST",
            `/schedules/${schedule.id}/run`,
            { idempotencyKey: randomUUID() },
          );
          assert.equal(again.data.id, runs[0].data.id);
          const saved = await app
            .get(SchedulesService)
            .get(owner.data.id, schedule.id);
          assert.equal(
            new Date(saved.next_run).toISOString(),
            schedule.next_run,
          );
          assert.equal(saved.enabled, false);
          assert.equal(
            (
              await call(other, "POST", `/schedules/${schedule.id}/run`, {
                idempotencyKey: key,
              })
            ).status,
            404,
          );
        },
      );
      await t.test(
        "a failed dispatch pauses only that schedule and healthy schedules still queue once",
        async () => {
          const service = app.get(SchedulesService),
            currentDb = app.get(Database),
            base = {
              prompt: "Scheduled request",
              frequency: "每天",
              time: "09:00",
              timezone: "Asia/Shanghai",
              enabled: true,
            };
          const bad = await service.save(owner.data.id, {
              ...base,
              name: "失去权限的计划",
              projectId: project,
            }),
            good = await service.save(other.data.id, {
              ...base,
              name: "正常计划",
            });
          await currentDb.query(
            "UPDATE projects SET owner_id=$2 WHERE id=$1",
            [project, other.data.id],
          );
          const due = new Date(Date.now() + 86400000),
            now = new Date(due.getTime() + 1000);
          await currentDb.query(
            "UPDATE schedules SET next_run=$1 WHERE id IN ($2,$3)",
            [due, bad.id, good.id],
          );
          await service.tick(now);
          await service.tick(now);
          const failed = await service.get(owner.data.id, bad.id);
          assert.equal(failed.enabled, false);
          assert.ok(failed.last_error);
          assert.ok(failed.last_attempt);
          assert.equal(
            Number(
              (
                await currentDb.one(
                  "SELECT count(*) AS n FROM tasks WHERE schedule_id=$1",
                  [good.id],
                )
              ).n,
            ),
            1,
          );
          assert.equal(
            Number(
              (
                await currentDb.one(
                  "SELECT count(*) AS n FROM notifications WHERE schedule_id=$1",
                  [bad.id],
                )
              ).n,
            ),
            1,
          );
        },
      );
      await t.test('scheduled desktop work waits offline, coalesces missed occurrences and never falls back to cloud', async () => {
        const service = app.get(SchedulesService), devices = app.get(DeviceExecution), currentDb = app.get(Database);
        const device = await devices.register(owner.data.id, { name: 'scheduled-desktop', platform: process.platform });
        const workspaceId = randomUUID();
        await devices.bind(owner.data.id, device.id, { id: workspaceId, name: 'scheduled-files' });
        const input = { name: '本机定时任务', prompt: 'Check local files', frequency: '每天', time: '09:00', timezone: 'Asia/Shanghai', enabled: true, workspaceId };
        const response = await call(owner, 'POST', '/schedules', input);
        assert.equal(response.status, 201); assert.equal(response.data.workspace_id, workspaceId);
        assert.equal((await call(other, 'POST', '/schedules', input)).status, 404);
        const schedule = response.data;
        const due = new Date(Date.now() + 86400000), now = new Date(due.getTime() + 3 * 86400000);
        await currentDb.query('UPDATE schedules SET next_run=$2 WHERE id=$1', [schedule.id, due]);
        await service.tick(now); await service.tick(now);
        const waiting = await service.get(owner.data.id, schedule.id);
        assert.equal(waiting.enabled, true); assert.equal(waiting.waiting_for_device, true);
        assert.equal(new Date(waiting.next_run).getTime(), due.getTime());
        assert.equal(Number((await currentDb.one('SELECT count(*) AS n FROM tasks WHERE schedule_id=$1', [schedule.id])).n), 0);
        assert.equal((await call(owner, 'POST', `/schedules/${schedule.id}/run`, { idempotencyKey: randomUUID() })).status, 503);
        const originalOnline = devices.online;
        // Availability only is stubbed here; real socket execution is tested in device-execution.test.
        devices.online = id => id === device.id || originalOnline.call(devices, id);
        try { await service.tick(now); await service.tick(now); } finally { devices.online = originalOnline; }
        const tasks = await currentDb.rows('SELECT workspace_id FROM tasks WHERE schedule_id=$1', [schedule.id]);
        assert.equal(tasks.length, 1); assert.equal(tasks[0].workspace_id, workspaceId);
        assert.equal((await service.get(owner.data.id, schedule.id)).waiting_for_device, false);
        await devices.revokeWorkspace(owner.data.id, device.id, workspaceId);
        await currentDb.query('UPDATE schedules SET next_run=$2 WHERE id=$1', [schedule.id, due]);
        await service.tick(now);
        const revoked = await service.get(owner.data.id, schedule.id);
        assert.equal(revoked.enabled, false); assert.match(revoked.last_error, /撤销/);
        assert.equal(Number((await currentDb.one('SELECT count(*) AS n FROM tasks WHERE schedule_id=$1', [schedule.id])).n), 1);
      });
    } finally {
      await app?.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
