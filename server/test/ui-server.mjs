// Isolated, opt-in UI acceptance environment. Never loaded by the application.
import { createServer } from "node:http";
import { mkdtemp, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { documentModelTurn } from "./document-model.mjs";
import { officeModelTurn } from "./office-model.mjs";
import { verificationTurn } from "./verification-model.mjs";
import { agentUiTurn } from "./agent-ui-model.mjs";
import { setTimeout as delay } from 'node:timers/promises';
import { createCanvas } from "@napi-rs/canvas";
const workflow = process.argv.includes("--workflow");
const preference = "以后我的工作报告都请先列结论，再列依据和建议。";
let imageDownloads = 0;
const canvas = createCanvas(960, 480), paint = canvas.getContext("2d");
paint.fillStyle = "#eff8ed"; paint.fillRect(0, 0, 960, 480);
paint.fillStyle = "#7bad65"; paint.beginPath(); paint.arc(780, 150, 180, 0, Math.PI * 2); paint.fill();
// Geometry keeps the deterministic fixture independent of installed fonts.
paint.fillStyle = "#172516";
paint.beginPath(); paint.moveTo(72, 115); paint.lineTo(260, 115); paint.lineTo(260, 150);
paint.lineTo(122, 272); paint.lineTo(260, 272); paint.lineTo(260, 310); paint.lineTo(72, 310);
paint.lineTo(72, 275); paint.lineTo(210, 153); paint.lineTo(72, 153); paint.closePath(); paint.fill();
paint.fillStyle = "#56754b";
paint.fillRect(320, 195, 270, 14); paint.fillRect(320, 237, 200, 14);
paint.fillRect(72, 390, 435, 4); paint.fillRect(72, 410, 260, 4);
const workflowImage = canvas.toBuffer("image/png");
const dir = process.argv.includes("--resume")
  ? JSON.parse(await readFile(".qa-runtime.json", "utf8")).dataDir
  : await mkdtemp(join(tmpdir(), "zelos-ui-test-"));
process.env.DATA_DIR = dir;
process.env.DATABASE_URL = "";
process.env.NODE_ENV = "test";
process.env.PORT = "3001";
process.env.WEB_DIST = resolve("../web/dist");
process.env.ALLOW_REGISTRATION = "false";
if (workflow) process.env.ZELOS_TEST_ALLOW_LOOPBACK = "true";
const fixture = createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  if (workflow && req.url === "/v1/images/generations") {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ data: [{ url: `http://127.0.0.1:${fixture.address().port}/cover.png` }] }));
    return;
  }
  if (workflow && req.url === "/cover.png") {
    if (imageDownloads++ === 0) { res.writeHead(503); res.end(); return; }
    res.setHeader("Content-Type", "image/png"); res.end(workflowImage); return;
  }
  const input = JSON.parse(raw),
    last = input.messages.at(-1);
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const send = (delta, finish_reason = null) =>
    res.write(
      `data: ${JSON.stringify({ id: "ui-fixture", object: "chat.completion.chunk", created: 1, model: "local-acceptance-model", choices: [{ index: 0, delta, finish_reason }] })}\n\n`,
    );
  const workflowPrompt = workflow && JSON.stringify(input.messages).includes("任务流程验收");
  const called = input.messages.flatMap(m => m.tool_calls || []).map(c => c.function.name);
  const functionCall = (name, args) => ({ tool_calls: [{ index: 0, id: `ui_${name}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] });
  const workflowTurn = !workflowPrompt ? null : !called.includes("create_media")
    ? functionCall("create_media", { kind: "image", prompt: "Zelos 项目封面，清新的绿色，简洁排版" })
    : !called.includes("suggest_memory")
      ? functionCall("suggest_memory", { content: "工作报告先列结论，再列依据和建议。", evidence: preference, reason: "用户明确提出了今后报告的结构偏好。", scope: "global" })
      : { role: "assistant", content: "项目封面已提交后台处理，进度和成果会显示在下方。\n\n我也整理了一条报告偏好的记忆建议，请审核后再保存。\n\n> 当前使用本地验收模型，工具由真实 Pi SDK 执行。" };
  const agentTurn = agentUiTurn(input);
  if(agentTurn) await delay(JSON.stringify(input.messages).includes('Agent 新能力验收') ? 650 : 5000);
  const documentTurn = agentTurn || verificationTurn(input) || workflowTurn || officeModelTurn(input) || documentModelTurn(input);
  if (documentTurn) {
    send(documentTurn);
    send({}, documentTurn.tool_calls ? "tool_calls" : "stop");
  } else if (last.role !== "tool") {
    send({
      role: "assistant",
      content: "我会将这份任务整理为可下载的 Markdown 文件。\n\n",
    });
    send({
      tool_calls: [
        {
          index: 0,
          id: "ui_write",
          type: "function",
          function: {
            name: "write_file",
            arguments: JSON.stringify({
              path: "Zelos-验收报告.md",
              content:
                "# Zelos 功能验收\n\n这是通过本地测试模型与真实 Pi SDK 工具调用生成的验收文件。\n\n- 项目资料已保存\n- 文件生成和下载已接通\n- 对话与执行记录已持久化\n\n此文件不代表外部商业模型的生成质量。",
            }),
          },
        },
      ],
    });
    send({}, "tool_calls");
  } else {
    send({
      role: "assistant",
      content:
        "### 文件已生成\n\n验收报告已经保存，可以在下方下载。\n\n| 流程 | 状态 |\n| --- | --- |\n| 任务执行 | 完成 |\n| 文件写入 | 完成 |\n| 记录保存 | 完成 |\n\n> 当前为本地验收模型，执行由真实 Pi SDK 完成。",
    });
    send({}, "stop");
  }
  res.end("data: [DONE]\n\n");
});
await new Promise((done) => fixture.listen(0, "127.0.0.1", done));
process.env.AGENT_PROVIDER = "openai-completions";
process.env.AGENT_MODEL = "local-acceptance-model";
process.env.AGENT_API_KEY = "fixture-only-key";
process.env.AGENT_BASE_URL = `http://127.0.0.1:${fixture.address().port}/v1`;
const { createApp } = await import("../dist/app.js");
const app = await createApp(true),
  server = app.getHttpAdapter().getInstance();
const registered = await server.inject({
  method: "POST",
  url: "/api/auth/register",
  payload: {
    email: "qa@zelos.test",
    password: "Zelos-UI-test-only-2026",
    name: "功能验收",
  },
});
// A resumed test account may have saved the previous ephemeral fixture port.
// Refresh only this isolated QA account; production model settings are untouched.
const qaAccount = registered.statusCode === 201 ? registered : await server.inject({ method: "POST", url: "/api/auth/login", payload: { email: "qa@zelos.test", password: "Zelos-UI-test-only-2026" } });
if (![200,201].includes(qaAccount.statusCode)) throw new Error("UI acceptance account is unavailable");
const { ModelsService } = await import("../dist/models.js");
await app.get(ModelsService).save(qaAccount.json().id,{ provider: "openai-completions", model: process.env.AGENT_MODEL, baseUrl: process.env.AGENT_BASE_URL, apiKey: process.env.AGENT_API_KEY, headers: {} });
if (workflow) {
  const account = registered.statusCode === 201 ? registered : await server.inject({ method: "POST", url: "/api/auth/login", payload: { email: "qa@zelos.test", password: "Zelos-UI-test-only-2026" } });
  if (![200, 201].includes(account.statusCode)) throw new Error("Workflow acceptance account is unavailable");
  const { ServicesService } = await import("../dist/services.js");
  const services = app.get(ServicesService), userId = account.json().id;
  const existing = (await services.list(userId)).find(s => s.name === "本地流程验收");
  await services.save(userId, { name: "本地流程验收", kind: "image", baseUrl: process.env.AGENT_BASE_URL, model: "fixture-image", apiKey: "fixture-only-key" }, existing?.id);
}
if (process.argv.includes("--documents")) {
  if (registered.statusCode !== 201)
    throw new Error("Document acceptance requires a fresh test database");
  const { FilesService } = await import("../dist/files.js");
  const { wordFixture, spreadsheetFixture, pdfFixture } =
    await import("./document-fixtures.mjs");
  for (const [name, buffer] of [
    ["产品需求.pdf", pdfFixture()],
    ["项目计划.docx", await wordFixture()],
    ["项目预算.xlsx", await spreadsheetFixture()],
    ["扫描件示例.pdf", pdfFixture("")],
  ]) {
    await app.get(FilesService).put(registered.json().id, name, buffer);
  }
}
if(process.argv.includes('--preview')){
  const {Database}=await import('../dist/database.js'),{WorkspacesService}=await import('../dist/workspaces.js');
  const task=await app.get(Database).one("SELECT t.* FROM tasks t JOIN users u ON u.id=t.owner_id WHERE u.email='qa@zelos.test' AND t.title LIKE 'Agent 新能力验收%' AND t.status='completed' ORDER BY t.created DESC LIMIT 1");
  if(task){await app.get(WorkspacesService).startPreview(task,'python3 -m http.server 4173 --bind 127.0.0.1',4173);await app.get(Database).query("INSERT INTO events(task_id,type,data) VALUES($1,'workspace_preview','{\"port\":4173}')",[task.id]);}
}
await app.listen(3001, "127.0.0.1");
await writeFile(
  ".qa-runtime.json",
  JSON.stringify({ url: "http://127.0.0.1:3001", dataDir: dir }),
);
console.log("Isolated UI acceptance server: http://127.0.0.1:3001");
async function stop() {
  fixture.closeAllConnections();
  fixture.close();
  await app.close();
  process.exit(0);
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
