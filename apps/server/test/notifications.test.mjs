import "reflect-metadata";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, isAbsolute } from "node:path";
import { notificationPolicy } from "../dist/notification-policy.js";

test("only actionable terminal failures interrupt; internal work and ordinary results stay quiet", () => {
  const input = { title: "Report", status: "completed" };
  assert.equal(notificationPolicy(input).kind, "result");
  for (const status of ["queued", "running", "waiting", "cancelled"])
    assert.equal(notificationPolicy({ ...input, status }), null);
  for (const flags of [
    { unchanged: true },
    { taskKind: "assistant_main" },
    { child: true },
    { taskJob: true },
  ])
    assert.equal(notificationPolicy({ ...input, ...flags }), null);
  for (const flags of [
    { recovering: true },
    { child: true },
    { taskJob: true },
  ])
    assert.equal(
      notificationPolicy({ ...input, status: "failed", ...flags }),
      null,
    );
  assert.equal(
    notificationPolicy({ ...input, status: "blocked" }).kind,
    "failure",
  );
  assert.equal(
    notificationPolicy({
      ...input,
      status: "running",
      child: true,
      question: { id: "q", title: "Allow?", kind: "permission" },
    }).kind,
    "permission",
  );
});

test(
  "durable notification lifecycle, live permissions, pagination and account isolation",
  { timeout: 60000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "zelos-notifications-"));
    Object.assign(process.env, {
      DATA_DIR: root,
      DATABASE_URL: "",
      NODE_ENV: "test",
      PI_OFFLINE: "1",
    });
    const { Config } = await import("../dist/config.js"),
      { Database } = await import("../dist/database.js");
    const { ActivityService } = await import("../dist/activity.js"),
      { AssistantStore } = await import("../dist/assistant-store.js");
    const { TasksService } = await import("../dist/tasks.js"),
      { TaskAttempts } = await import("../dist/task-attempts.js");
    const db = new Database(new Config());
    await db.onModuleInit();
    const activity = new ActivityService(db),
      assistant = new AssistantStore(db, {});
    const owner = randomUUID(),
      other = randomUUID();
    for (const id of [owner, other])
      await db.query(
        "INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Notification test','unused')",
        [id, id + "@fixture.test"],
      );
    const task = async (status = "completed", question, who = owner) => {
      const id = randomUUID();
      await db.query(
        "INSERT INTO tasks(id,owner_id,title,prompt,status,agent_state) VALUES($1,$2,'Report','Prepare report',$3,$4)",
        [id, who, status, JSON.stringify(question ? { question } : {})],
      );
      return db.one("SELECT * FROM tasks WHERE id=$1", [id]);
    };
    const publish = (task, key, status = task.status) =>
      db.transaction((tx) =>
        activity.notify(tx, {
          owner: task.owner_id,
          key,
          title: task.title,
          taskId: task.id,
          status,
        }),
      );
    try {
      await t.test(
        "permission becomes available before execution settles and an answer resolves it transactionally",
        async () => {
          const question = {
            id: randomUUID(),
            kind: "permission",
            title: "Allow writing report?",
            options: ["允许本次操作"],
            tool: "write",
            digest: "fixture",
          };
          const current = await task("running"),
            gate = Promise.withResolvers(),
            published = Promise.withResolvers();
          let settled = false;
          const agent = {
            hasPendingPermission: () => true,
            answerPermission: () => gate.resolve(),
            run: async (_task, _signal, emit) => {
              await db.query("UPDATE tasks SET agent_state=$2 WHERE id=$1", [
                current.id,
                JSON.stringify({ question }),
              ]);
              await emit("question", question);
              published.resolve();
              await gate.promise;
              await db.query("UPDATE tasks SET agent_state='{}' WHERE id=$1", [
                current.id,
              ]);
              return { outcome: "completed" };
            },
          };
          const service = new TasksService(
            db,
            db.config,
            agent,
            { require: async () => {} },
            {},
            {},
            {},
            activity,
            {},
            {},
            {},
            assistant,
            new TaskAttempts(db, assistant, activity),
          );
          const execution = service
            .execute(current, new AbortController())
            .finally(() => (settled = true));
          try {
            await Promise.race([
              published.promise,
              execution.then(() => {
                throw Error("execution ended before question");
              }),
            ]);
            const snapshot = await activity.sync(owner),
              notice = snapshot.pending.find((n) => n.task_id === current.id);
            assert.ok(notice);
            assert.equal(notice.kind, "permission");
            assert.equal(settled, false);
            assert.equal(
              (
                await db.one("SELECT status FROM tasks WHERE id=$1", [
                  current.id,
                ])
              ).status,
              "running",
            );
            await publish(current, "duplicate", "waiting");
            assert.equal(
              (await activity.sync(owner)).pending.filter(
                (n) => n.task_id === current.id,
              ).length,
              1,
            );
            await service.answer(
              owner,
              current.id,
              question.id,
              "允许本次操作",
            );
            const resolved = await db.one(
              "SELECT * FROM notifications WHERE id=$1",
              [notice.id],
            );
            assert.ok(resolved.resolved_at);
            assert.ok(resolved.read_at);
          } finally {
            gate.resolve();
            await execution;
          }
        },
      );
      await t.test(
        "all pending requests survive a 20-item history page; read never authorizes; claims are once-only and scoped",
        async () => {
          const questions = [];
          for (let i = 0; i < 26; i++)
            questions.push(
              await task("waiting", {
                id: randomUUID(),
                kind: i % 2 ? "permission" : "extension",
                title: "Question " + i,
              }),
            );
          const foreign = await task(
            "waiting",
            { id: randomUUID(), title: "Private question" },
            other,
          );
          await activity.sync(other);
          const snapshot = await activity.sync(owner);
          assert.equal(snapshot.items.length, 20);
          assert.equal(snapshot.pending.length, 26);
          const ids = snapshot.pending.map((n) => n.id),
            first = ids[0];
          assert.deepEqual((await activity.claim(other, ids)).ids, []);
          const claims = await Promise.all([
            activity.claim(owner, ids),
            activity.claim(owner, ids),
          ]);
          assert.equal(new Set(claims.flatMap((r) => r.ids)).size, 26);
          assert.equal(
            claims.reduce((n, r) => n + r.ids.length, 0),
            26,
          );
          await activity.markRead(owner);
          const seen = await activity.sync(owner);
          assert.equal(seen.unread, 0);
          assert.equal(seen.pending.length, 26);
          assert.ok(
            (
              await db.one("SELECT agent_state FROM tasks WHERE id=$1", [
                questions[0].id,
              ])
            ).agent_state.question,
            "mark read must not answer",
          );
          assert.equal(
            (await activity.sync(other)).pending[0].task_id,
            foreign.id,
          );
          await activity.readMany(other, [first]);
          assert.equal((await activity.claim(owner, [first])).ids.length, 0);
        },
      );
      await t.test(
        "expired, replaced and stopped requests are retired, not revived by late callbacks",
        async () => {
          const q = {
            id: randomUUID(),
            kind: "extension",
            title: "Timed question",
            expiresAt: Date.now() + 60000,
          };
          const current = await task("running", q);
          await publish(current, "prompt", "waiting");
          await db.query(
            "UPDATE tasks SET agent_state=jsonb_set(agent_state,'{question,expiresAt}',to_jsonb($2::double precision)) WHERE id=$1",
            [current.id, Date.now() - 1000],
          );
          assert.equal(
            (await activity.sync(owner)).pending.some(
              (n) => n.task_id === current.id,
            ),
            false,
          );
          await db.transaction((tx) =>
            activity.notify(tx, {
              owner,
              key: "late",
              title: "Old",
              status: "waiting",
              taskId: current.id,
              question: { ...q, expiresAt: Date.now() - 1000 },
            }),
          );
          assert.equal(
            (await activity.sync(owner)).pending.some(
              (n) => n.task_id === current.id,
            ),
            false,
          );
          const replacement = { id: randomUUID(), title: "New question" };
          await db.query("UPDATE tasks SET agent_state=$2 WHERE id=$1", [
            current.id,
            JSON.stringify({ question: replacement }),
          ]);
          assert.equal(
            (await activity.sync(owner)).pending.find(
              (n) => n.task_id === current.id,
            ).question_id,
            replacement.id,
          );
          await db.query("UPDATE tasks SET status='cancelled' WHERE id=$1", [
            current.id,
          ]);
          assert.equal(
            (await activity.sync(owner)).pending.some(
              (n) => n.task_id === current.id,
            ),
            false,
          );
        },
      );
      await t.test(
        "retry resolves the earlier failure even if another failure happens before polling",
        async () => {
          const current = await task("failed");
          await publish(current, "attempt-1");
          await publish(current, "attempt-2");
          await publish(current, "attempt-2");
          await publish(current, "attempt-1");
          let pending = (await activity.sync(owner)).pending.filter(
            (n) => n.task_id === current.id,
          );
          assert.equal(pending.length, 1);
          assert.equal(pending[0].event_key, "attempt-2");
          await db.query("UPDATE tasks SET status='running' WHERE id=$1", [
            current.id,
          ]);
          assert.equal(
            (await activity.sync(owner)).pending.some(
              (n) => n.task_id === current.id,
            ),
            false,
          );
        },
      );
      await t.test(
        "stable cursor does not skip or repeat history when a new result arrives",
        async () => {
          const current = await task();
          for (let i = 0; i < 25; i++) await publish(current, "history-" + i);
          await db.query(
            "UPDATE notifications SET created='2030-01-01T00:00:00.123456Z' WHERE event_key LIKE 'history-%'",
          );
          const first = await activity.notifications(owner);
          assert.ok(first.next);
          await publish(current, "new-result");
          await db.query(
            "UPDATE notifications SET created='2031-01-01T00:00:00.123456Z' WHERE event_key='new-result'",
          );
          const second = await activity.notifications(
            owner,
            false,
            0,
            first.next,
          );
          assert.equal(
            new Set([...first.items, ...second.items].map((n) => n.id)).size,
            first.items.length + second.items.length,
          );
          assert.equal(
            second.items.some((n) => n.event_key === "new-result"),
            false,
          );
          assert.equal(
            [...first.items, ...second.items].filter((n) =>
              n.event_key.startsWith("history-"),
            ).length,
            25,
            "microsecond timestamps and ties cannot skip records",
          );
          const completion = first.items.find((n) => n.kind === "result");
          assert.ok(completion);
          assert.deepEqual(
            (await activity.claim(owner, [completion.id])).ids,
            [],
          );
        },
      );
    } finally {
      await db.onApplicationShutdown();
      const path = relative(tmpdir(), root);
      assert.ok(
        path.startsWith("zelos-notifications-") &&
          !path.startsWith("..") &&
          !isAbsolute(path),
      );
      await rm(root, { recursive: true, force: true });
    }
  },
);
