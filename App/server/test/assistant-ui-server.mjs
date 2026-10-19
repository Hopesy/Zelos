// Isolated UI fixture: no real model, accounts, workspace or external effects.
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, relative, isAbsolute } from "node:path";
import { randomUUID } from "node:crypto";
const directory = await mkdtemp(join(tmpdir(), "zelos-assistant-ui-"));
const remote = createServer(async (req, res) => {
  for await (const _ of req) {
  }
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.end(
    "data: " +
      JSON.stringify({
        id: randomUUID(),
        object: "chat.completion.chunk",
        created: 1,
        model: "fixture",
        choices: [
          {
            index: 0,
            delta: {
              role: "assistant",
              content: "已收到。我会把后续进展带回这段对话。",
            },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 20, completion_tokens: 12, total_tokens: 32 },
      }) +
      "\n\ndata: [DONE]\n\n",
  );
});
await new Promise((done) => remote.listen(0, "127.0.0.1", done));
Object.assign(process.env, {
  DATA_DIR: directory,
  DATABASE_URL: "",
  NODE_ENV: "test",
  ALLOW_REGISTRATION: "true",
  AGENT_MODEL: "fixture",
  AGENT_API_KEY: "fixture-ui",
  AGENT_BASE_URL: `http://127.0.0.1:${remote.address().port}/v1`,
  WEB_DIST: resolve("../web/dist"),
  PI_OFFLINE: "1",
});
const { createApp } = await import("../dist/app.js"),
  { Database } = await import("../dist/database.js"),
  { AssistantStore } = await import("../dist/assistant-store.js"),
  { AuthService } = await import("../dist/auth.js");
const app = await createApp(true),
  db = app.get(Database),
  auth = app.get(AuthService),
  owner = await auth.register(
    "assistant-ui@fixture.test",
    randomUUID(),
    "云端助手验收",
  );
const assistant = await app.get(AssistantStore).initialize(owner.id),
  question = {
    id: randomUUID(),
    kind: "permission",
    tool: "write",
    callId: "ui-write",
    digest: "ui-write-digest",
    scope: "always:write",
    title: "把整理后的报告保存为交付文件",
    options: ["允许本次操作", "总是允许", "拒绝本次操作"],
  },
  taskId = randomUUID();
await db.query(
  "INSERT INTO tasks(id,owner_id,title,prompt,status,kind,assistant_id,assistant_version,model,model_provider,agent_state) VALUES($1,$2,'整理本周项目进展','继续整理周报','waiting','assistant_background',$3,1,'fixture','zelos',$4)",
  [
    taskId,
    owner.id,
    assistant.id,
    JSON.stringify({ question, phase: "waiting", steps: [] }),
  ],
);
for (let i = 0; i < 23; i++)
  await db.query(
    "INSERT INTO tasks(id,owner_id,title,prompt,status,kind,assistant_id,assistant_version,created) VALUES($1,$2,$3,'','completed','assistant_background',$4,$5,$6)",
    [
      randomUUID(),
      owner.id,
      ["核对市场资料与来源", "整理会议记录", "比较三种实施方案"][i % 3] +
        " " +
        (i + 1),
      assistant.id,
      1,
      new Date(Date.now() - 86400000 - i * 100000),
    ],
  );
await db.query(
  "INSERT INTO assistant_wakeups(id,assistant_id,reason,due_at,authorization_version) VALUES($1,$2,$3,$4,1)",
  [
    randomUUID(),
    assistant.id,
    "明天查看项目反馈",
    new Date(Date.now() + 86400000),
  ],
);
const goal=await app.get(AssistantStore).work.save(owner.id,randomUUID(),{title:'持续跟进产品发布',goal:'核对发布内容、更新文档并跟进交付',criteria:'有验证过的报告和来源记录'});
await app.get(AssistantStore).work.note(owner.id,randomUUID(),{key:'release/source',kind:'decision',content:'以官方发布记录作为核对来源。',memoryVersion:1,responsibilityId:goal.id,sourceTaskId:assistant.main_task_id});
await db.query("UPDATE assistant_events SET state='delivered' WHERE assistant_id=$1 AND kind='responsibility_changed'",[assistant.id]);
await app.listen(0, "127.0.0.2");
const origin = await app.getUrl();
let cookie;
await auth.issue(owner, {
  setCookie(name, value) {
    cookie = `${name}=${value}; Path=/; HttpOnly; SameSite=Strict`;
  },
});
let stop;
const stopped = new Promise((done) => (stop = done));
const control = createServer((req, res) => {
  if (req.url === "/__fixture") {
    res.writeHead(302, { "Set-Cookie": cookie, location: origin + "/#/cloud" });
    res.end();
  } else if (req.url === "/__stop") {
    res.end("ok");
    stop();
  } else {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((done) => control.listen(0, "127.0.0.2", done));
const controlUrl = `http://127.0.0.2:${control.address().port}`;
console.log(
  JSON.stringify({
    origin,
    fixtureUrl: controlUrl + "/__fixture",
    controlUrl,
    taskId,
    mainTaskId: assistant.main_task_id,
    questionId: question.id,
  }),
);
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
await stopped;
await app.close();
control.closeAllConnections();
remote.closeAllConnections();
await Promise.all([
  new Promise((done) => control.close(done)),
  new Promise((done) => remote.close(done)),
]);
const inside = relative(resolve(tmpdir()), resolve(directory));
if (
  inside.startsWith("zelos-assistant-ui-") &&
  !inside.startsWith("..") &&
  !isAbsolute(inside)
)
  await rm(directory, {
    recursive: true,
    force: true,
    maxRetries: 3,
    retryDelay: 100,
  });
