// Opt-in real-provider acceptance. Read the credential from stdin; never place
// it in CLI arguments, repository files, reports or console output.
import { createInterface } from "node:readline";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
if (process.stdin.isTTY) process.stdin.setRawMode(true);
const lines = createInterface({ input: process.stdin, terminal: false });
const credential = await new Promise((done) => lines.once("line", done));
const config = JSON.parse(credential);
const dir = await mkdtemp(join(tmpdir(), "zelos-real-agent-"));
Object.assign(process.env, {
  DATA_DIR: dir,
  DATABASE_URL: "",
  NODE_ENV: "test",
  ALLOW_REGISTRATION: "false",
  AGENT_MODEL: config.model,
  AGENT_BASE_URL: config.baseUrl,
  AGENT_API_KEY: config.apiKey,
  AGENT_PROVIDER: config.provider || "openai-completions",
  WEB_DIST: resolve("../web/dist"),
});
const { createApp } = await import("../dist/app.js");
const { FilesService } = await import("../dist/files.js");
const { DocumentsService } = await import("../dist/documents.js");
const { Database } = await import("../dist/database.js");
const app = await createApp(true),
  server = app.getHttpAdapter().getInstance();
let cookie = "";
const api = async (method, path, payload) => {
  const r = await server.inject({
    method,
    url: "/api" + path,
    payload,
    headers: { cookie },
  });
  if (r.statusCode >= 400) throw Error(r.json().message);
  return r;
};
const report = {
  date: new Date().toISOString(),
  model: config.model,
  provider: process.env.AGENT_PROVIDER,
  connectionPreflight: process.argv.includes("--check-connection"),
  checks: [],
};
let exitCode = 0;
try {
  const account = await api("POST", "/auth/register", {
    email: "real-agent@zelos.test",
    password: "Zelos-real-acceptance-2026",
    name: "Agent 实际验收",
  });
  cookie = account.cookies.map((c) => c.name + "=" + c.value).join("; ");
  if (report.connectionPreflight) {
    const connection = (await api("POST", "/models/test")).json();
    report.connection = connection;
    console.log(JSON.stringify({ phase: "connected", ...connection }));
  }
  await api("PATCH", "/settings", {
    memorySuggestions: false,
    agent: { maxTurns: 20, maxTools: 35, maxTokens: 160000 },
  });
  const input = await app
    .get(FilesService)
    .put(
      account.json().id,
      "orders.csv",
      Buffer.from("订单,单价,数量\nA,100,2\nB,80,3\nC,150,1\n"),
    );
  const task = (
    await api("POST", "/tasks", {
      prompt:
        "请分析附件订单 CSV，生成可编辑的 sales-summary.xlsx（订单、单价、数量、金额四列，含金额合计）和简短的核验报告 report.md。先制定执行计划；读取真实文件，计算每单金额和总金额；生成后回读两个成果核对内容与金额，更新计划并登记核验结果，最后向我说明结果。只需使用现有文件和 Office 工具，不用联网。",
      fileIds: [input.id],
      idempotencyKey: randomUUID(),
    })
  ).json();
  console.log(JSON.stringify({ phase: "running", taskId: task.id }));
  await app.listen(3001, "127.0.0.1");
  let done;
  for (let n = 0; n < 1200; n++) {
    done = (await api("GET", "/tasks/" + task.id)).json();
    if (!["queued", "running"].includes(done.status)) break;
    await delay(500);
  }
  report.taskId = task.id;
  report.status = done.status;
  report.execution = done.agent_state;
  report.tools = done.events
    .filter((e) => e.type === "tool_end")
    .map((e) => ({
      name: e.data.name,
      error: e.data.error,
      durationMs: e.data.durationMs,
    }));
  assert.equal(done.status, "completed", done.error);
  assert.ok(
    done.agent_state.steps.length >= 2 &&
      done.agent_state.steps.every((s) => s.status === "completed"),
  );
  assert.ok(
    done.agent_state.checks.length > 0 &&
      done.agent_state.checks.every((c) => c.passed),
  );
  const artifacts = await app
    .get(Database)
    .rows("SELECT * FROM files WHERE task_id=$1 AND kind='artifact'", [
      task.id,
    ]);
  for (const name of ["sales-summary.xlsx", "report.md"]) {
    const file = artifacts.find((f) => f.name === name);
    assert.ok(file, `Missing ${name}`);
    const text = (await app.get(DocumentsService).read(file.path, file.name))
      .content;
    assert.match(text, /590/);
    if (name.endsWith(".xlsx")) {
      assert.match(text, /200/);
      assert.match(text, /240/);
      assert.match(text, /150/);
    }
    report.checks.push({
      file: name,
      size: file.size,
      correctTotal: 590,
      passed: true,
    });
  }
  assert.ok(
    done.events.filter(
      (e) => e.type === "tool_start" && e.data.name === "read_file",
    ).length >= 3,
    "Both deliverables must be read back",
  );
  report.taskId = task.id;
  report.status = done.status;
  report.execution = done.agent_state;
  report.tools = done.events
    .filter((e) => e.type === "tool_end")
    .map((e) => ({
      name: e.data.name,
      error: e.data.error,
      durationMs: e.data.durationMs,
    }));
  const serialized = JSON.stringify(report, null, 2);
  assert.ok(!serialized.includes(config.apiKey));
  await writeFile(
    resolve(config.reportPath || "../web/qa/AGENT-REAL-TEST.json"),
    serialized,
  );
  console.log(
    JSON.stringify({
      phase: "passed",
      taskId: task.id,
      turns: done.agent_state.turns,
      tools: done.agent_state.tools,
      tokens: done.agent_state.tokens,
      files: report.checks,
    }),
  );
  if (process.argv.includes("--keep-ui")) {
    console.log("UI available at http://127.0.0.1:3001; send a line to stop.");
    await new Promise((done) => lines.once("line", done));
  }
} catch (e) {
  exitCode = 1;
  report.error = String(e.message)
    .replaceAll(config.apiKey, "[REDACTED]")
    .slice(0, 1500);
  report.status ||= "failed";
  await writeFile(
    resolve(config.reportPath || "../web/qa/AGENT-REAL-TEST.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify({ phase: "failed", error: report.error }));
} finally {
  await app.close();
  lines.close();
  delete process.env.AGENT_API_KEY;
  await rm(dir, { recursive: true, force: true });
  process.exitCode = exitCode;
}
