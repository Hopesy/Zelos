// Opt-in real Agent smoke task (billable): node --env-file=.env test/real-task.verify.mjs
// Uses the application's actual queue, Pi session and tools, with isolated test data.
// There is deliberately no /models/test gate before submitting the task.
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  copyFile,
  readFile,
  writeFile,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, relative, isAbsolute } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

const key = process.env.AGENT_API_KEY;
assert.ok(
  key && process.env.AGENT_MODEL && process.env.AGENT_BASE_URL,
  "Load AGENT_API_KEY, AGENT_MODEL and AGENT_BASE_URL from your ignored .env",
);
const modelOverride = process.argv
  .find((arg) => arg.startsWith("--model="))
  ?.slice(8);
if (modelOverride) process.env.AGENT_MODEL = modelOverride;
const dir = await mkdtemp(join(tmpdir(), "zelos-real-task-"));
const reportDir = resolve(
  "../web/qa/real-task",
  new Date().toISOString().replace(/[:.]/g, "-"),
);
await mkdir(reportDir, { recursive: true });
Object.assign(process.env, {
  DATA_DIR: dir,
  DATABASE_URL: "",
  NODE_ENV: "test",
  ALLOW_REGISTRATION: "false",
  WEB_DIST: resolve("../web/dist"),
});
const started = Date.now();
const report = {
  date: new Date().toISOString(),
  baseUrl: process.env.AGENT_BASE_URL,
  model: process.env.AGENT_MODEL,
  provider: process.env.AGENT_PROVIDER,
  connectionPreflight: false,
  requests: [],
  runs: [],
  artifacts: [],
};
const redact = (value) => String(value).replaceAll(key, "[REDACTED]");
const save = async () => {
  report.elapsedMs = Date.now() - started;
  await writeFile(
    join(reportDir, "report.json"),
    redact(JSON.stringify(report, null, 2)),
  );
};
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  if (!url.startsWith(process.env.AGENT_BASE_URL))
    return originalFetch(input, init);
  const begun = Date.now();
  const raw =
    typeof init?.body === "string"
      ? init.body
      : input instanceof Request
        ? await input.clone().text()
        : "{}";
  const body = JSON.parse(raw || "{}");
  const request = {
    path: new URL(url).pathname,
    model: body.model,
    stream: body.stream,
    maxOutputTokens: body.max_output_tokens,
    toolsOffered: body.tools?.length || 0,
    toolResultsSent:
      body.input?.filter((item) => item.type === "function_call_output")
        .length || 0,
  };
  report.requests.push(request);
  try {
    const response = await originalFetch(input, init);
    request.httpStatus = response.status;
    request.headersAfterMs = Date.now() - begun;
    console.log(JSON.stringify({ phase: "provider_response", ...request }));
    return response;
  } catch (error) {
    request.error = redact(error.message);
    request.elapsedMs = Date.now() - begun;
    throw error;
  }
};

const { createApp } = await import("../dist/app.js");
const { Database } = await import("../dist/database.js");
const app = await createApp(true);
const server = app.getHttpAdapter().getInstance();
let cookie = "",
  taskId;
const api = async (method, path, payload) => {
  const response = await server.inject({
    method,
    url: "/api" + path,
    payload,
    headers: { cookie },
  });
  if (response.statusCode >= 400) throw Error(redact(response.body));
  return response;
};
const waitForTask = async (label, afterEventId = 0) => {
  const run = { label, afterEventId, events: [] },
    seen = new Set();
  report.runs.push(run);
  const deadline = Date.now() + 620000;
  while (Date.now() < deadline) {
    const task = (await api("GET", "/tasks/" + taskId)).json();
    // Record only new events in this run; a follow-up retains prior task events.
    for (const event of task.events) {
      if (seen.has(event.id)) continue;
      seen.add(event.id);
      if (event.id <= afterEventId) continue;
      if (
        ["tool_start", "tool_end", "state", "agent_retry", "error"].includes(
          event.type,
        )
      ) {
        const entry = {
          id: event.id,
          type: event.type,
          name: event.data.name,
          status: event.data.status,
          error: event.data.error,
          durationMs: event.data.durationMs,
          attempt: event.data.attempt,
          maxAttempts: event.data.maxAttempts,
        };
        run.events.push(entry);
        console.log(
          redact(JSON.stringify({ phase: "task_event", run: label, ...entry })),
        );
      }
    }
    if (!["queued", "running"].includes(task.status)) {
      Object.assign(run, {
        status: task.status,
        error: task.error,
        output: task.output,
        execution: task.agent_state,
        lastEventId: Math.max(0, ...task.events.map((e) => e.id)),
      });
      await save();
      return task;
    }
    await delay(500);
  }
  throw Error("Actual Agent task exceeded 620 seconds");
};
const waitWithRecovery = async (label, afterEventId = 0) => {
  let done = await waitForTask(label, afterEventId);
  if (
    process.argv.includes("--resume-once") &&
    done.status === "failed" &&
    /502|503|504|timeout/i.test(done.error || "")
  ) {
    const after = report.runs.at(-1).lastEventId;
    await api("POST", "/tasks/" + taskId + "/resume", {
      idempotencyKey: randomUUID(),
    });
    console.log(JSON.stringify({ phase: "resume_actual_task", taskId }));
    done = await waitForTask(label + "-resumed", after);
  }
  return done;
};
const verifyFile = async (stage, total) => {
  const files = await app
    .get(Database)
    .rows(
      "SELECT * FROM files WHERE task_id=$1 AND kind='artifact' AND name=$2 ORDER BY created DESC",
      [taskId, "responses-task-check.md"],
    );
  assert.ok(files.length, "The Agent must create a downloadable artifact");
  const file = files[0],
    content = await readFile(file.path, "utf8");
  assert.match(content, new RegExp(String(total)));
  assert.match(content, /A[\s\S]*200/);
  assert.match(content, /B[\s\S]*240/);
  assert.match(content, /C[\s\S]*150/);
  await copyFile(file.path, join(reportDir, stage + ".md"));
  report.artifacts.push({
    stage,
    file: file.name,
    total,
    size: Buffer.byteLength(content),
    sha256: createHash("sha256").update(content).digest("hex"),
    passed: true,
  });
};
try {
  const user = await api("POST", "/auth/register", {
    email: "real-task@zelos.test",
    password: "Zelos-real-task-2026",
    name: "实际任务验收",
  });
  cookie = user.cookies.map((item) => item.name + "=" + item.value).join("; ");
  await api("PATCH", "/settings", {
    memorySuggestions: false,
    agent: { retries: 2, maxTurns: 20, maxTools: 16, maxTokens: 100000 },
  });
  const task = (
    await api("POST", "/tasks", {
      prompt:
        "请实际生成 responses-task-check.md。订单 A 单价100数量2，B 单价80数量3，C 单价150数量1。用 Markdown 表格列出各订单金额与总金额。只需用 write_file 写文件，再用 read_file 回读检查，最后 finish_task 登记检查证据并回复结果。不需要联网或执行代码。",
      idempotencyKey: randomUUID(),
    })
  ).json();
  taskId = task.id;
  report.taskId = taskId;
  await save();
  console.log(
    JSON.stringify({
      phase: "actual_task_created",
      taskId,
      model: report.model,
      reportDir,
    }),
  );
  const first = await waitWithRecovery("create-and-readback");
  assert.equal(
    first.status,
    "completed",
    first.error || "Initial task did not complete",
  );
  assert.ok(
    first.events.some(
      (e) =>
        e.type === "tool_end" && e.data.name === "read_file" && !e.data.error,
    ),
    "Actual readback required",
  );
  assert.ok(
    first.agent_state.checks?.length &&
      first.agent_state.checks.every((check) => check.passed),
  );
  await verifyFile("initial", 590);
  await api("POST", "/tasks/" + taskId + "/messages", {
    prompt:
      "继续修改刚才的 responses-task-check.md：保留三笔订单，增加运费10，总计应为600。请先 read_file 读取原文件，再 write_file 修改，再回读校验，用 finish_task 登记检查后回复。",
  });
  const firstLastEventId = report.runs.at(-1).lastEventId;
  const second = await waitWithRecovery(
    "follow-up-edit-and-readback",
    firstLastEventId,
  );
  assert.equal(
    second.status,
    "completed",
    second.error || "Follow-up did not complete",
  );
  const newEvents = second.events.filter((e) => e.id > firstLastEventId);
  assert.ok(
    newEvents.filter(
      (e) =>
        e.type === "tool_end" && e.data.name === "read_file" && !e.data.error,
    ).length >= 2,
    "Follow-up must read before and after editing",
  );
  assert.ok(
    second.agent_state.checks?.length &&
      second.agent_state.checks.every((check) => check.passed),
  );
  await verifyFile("follow-up", 600);
  report.passed = true;
  await save();
  console.log(
    JSON.stringify({
      phase: "passed",
      taskId,
      reportDir,
      artifacts: report.artifacts,
    }),
  );
} catch (error) {
  report.passed = false;
  report.error = redact(error.message).slice(0, 1800);
  await save();
  console.log(
    JSON.stringify({ phase: "failed", taskId, error: report.error, reportDir }),
  );
  process.exitCode = 1;
} finally {
  // Failed tasks can still have real deliverables. Preserve them without marking
  // the acceptance successful, before the isolated database/workspace is removed.
  if (taskId && !report.passed) {
    const files = await app
      .get(Database)
      .rows(
        "SELECT id,name,path FROM files WHERE task_id=$1 AND kind='artifact' ORDER BY created",
        [taskId],
      );
    for (const file of files) {
      const name = "partial-" + file.id + ".md";
      if (file.name !== "responses-task-check.md") continue;
      await copyFile(file.path, join(reportDir, name));
      report.artifacts.push({ file: file.name, snapshot: name, passed: false });
    }
    await save();
  }
  await app.close();
  globalThis.fetch = originalFetch;
  delete process.env.AGENT_API_KEY;
  const childPath = relative(resolve(tmpdir()), resolve(dir));
  assert.ok(childPath && !childPath.startsWith("..") && !isAbsolute(childPath));
  await rm(dir, { recursive: true, force: true });
}
