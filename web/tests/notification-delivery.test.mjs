import test from "node:test";
import assert from "node:assert/strict";
import {
  createNoticeQueue,
  noticePath,
  visibleNotice,
  needsAction,
  noticeLabel,
} from "../src/lib/notification-delivery.ts";
const item = (id, kind = "question", extra = {}) => ({
  id,
  title: id,
  status: kind === "result" ? "completed" : "waiting",
  kind,
  created: "2026-10-10T01:00:00Z",
  ...extra,
});

test("startup is quiet, mixed batches retain every important item and ordinary results never alert", () => {
  const q = createNoticeQueue(),
    old = item("old"),
    permission = item("allow", "permission"),
    failure = item("fail", "failure"),
    done = item("done", "result");
  q.update([old]);
  assert.deepEqual(q.candidates(), []);
  q.update([done, failure, permission, old]);
  assert.deepEqual(
    q.candidates().map((n) => n.id),
    ["allow", "fail"],
  );
  q.consume(["allow"]);
  q.update([done, failure, permission, old]);
  assert.deepEqual(
    q.candidates().map((n) => n.id),
    ["fail"],
    "unshown candidates survive the next poll",
  );
  q.consume(["fail"]);
  q.update([done, failure, permission, old]);
  assert.deepEqual(q.candidates(), [], "unread is not repeated delivery");
  q.reset();
  q.update([permission]);
  assert.deepEqual(
    q.candidates(),
    [],
    "relaunch/account change establishes a new quiet baseline",
  );
});
test("read, resolved and remotely delivered items are removed without conflating read with handled", () => {
  const q = createNoticeQueue();
  q.update([]);
  const waiting = item("waiting"),
    remote = item("remote"),
    resolved = item("resolved");
  q.update([waiting, remote, resolved]);
  assert.equal(q.candidates().length, 3);
  q.update([
    { ...waiting, read_at: "now" },
    { ...remote, alerted_at: "now" },
    { ...resolved, resolved_at: "now" },
  ]);
  assert.equal(q.candidates().length, 0);
  assert.equal(needsAction({ ...waiting, read_at: "now" }), true);
  assert.equal(needsAction({ ...waiting, resolved_at: "now" }), false);
  assert.equal(noticeLabel({ ...waiting, resolved_at: "now" }), "问题已处理");
});
test("more than one polling page of pending requests is retained and removed requests are retired", () => {
  const q = createNoticeQueue();
  q.update([]);
  q.update(Array.from({ length: 45 }, (_, i) => item(String(i))));
  assert.equal(q.candidates().length, 45);
  q.consume(["0"]);
  q.update([item("0"), item("44")]);
  assert.deepEqual(
    q.candidates().map((n) => n.id),
    ["44"],
  );
});
test("visibility follows the exact task and question, including embedded cloud tasks", () => {
  const question = item("q", "permission", {
    task_id: "task",
    question_id: "which",
  });
  assert.equal(
    visibleNotice(question, [{ taskId: "task" }]),
    false,
    "route/current task alone is insufficient",
  );
  assert.equal(
    visibleNotice(question, [{ taskId: "task", questionId: "old" }]),
    false,
  );
  assert.equal(
    visibleNotice(question, [{ taskId: "task", questionId: "which" }]),
    true,
  );
  assert.equal(
    visibleNotice(item("result", "result", { task_id: "task" }), [
      { taskId: "task" },
    ]),
    true,
  );
  assert.equal(
    visibleNotice(question, [{ taskId: "main", questionId: "which" }]),
    false,
  );
});
test("all notification surfaces share precise routing and stop targeting resolved questions", () => {
  assert.equal(
    noticePath(
      item("q", "question", { task_id: "task", question_id: "which" }),
    ),
    "/task/task?question=which",
  );
  assert.equal(
    noticePath(
      item("q", "question", {
        task_id: "main",
        task_kind: "assistant_main",
        question_id: "which",
      }),
    ),
    "/cloud?question=which",
  );
  assert.equal(
    noticePath(
      item("q", "question", {
        task_id: "task",
        question_id: "which",
        resolved_at: "now",
      }),
    ),
    "/task/task",
  );
  assert.equal(
    noticePath(item("job", "result", { job_id: "job-id" })),
    "/tools?job=job-id",
  );
  assert.equal(
    noticePath(item("s", "failure", { schedule_id: "schedule" })),
    "/schedules?highlight=schedule",
  );
});
