import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import {
  mkdtemp,
  rm,
  readFile,
  mkdir,
  symlink,
  realpath,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  wordFixture,
  spreadsheetFixture,
  pdfFixture,
} from "./document-fixtures.mjs";
import { documentModelTurn } from "./document-model.mjs";
import { officeModelTurn } from "./office-model.mjs";
import { verificationTurn } from "./verification-model.mjs";
import { dialogueMessages } from "./model-context.mjs";
import { answerTitleRequest } from "./helpers/model-title-fixture.mjs";

test(
  "Zelos full stack: auth, ownership, real Pi SDK, tools, SSE, schedules and persistence",
  { timeout: 180000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "zelos-test-"));
    process.env.DATA_DIR = dir;
    process.env.ALLOW_REGISTRATION = "true";
    process.env.AGENT_CONCURRENCY = "2";
    process.env.DATABASE_URL = "";
    process.env.AGENT_MODEL = "";
    process.env.AGENT_API_KEY = "";
    process.env.NODE_ENV = "test";
    const requests = [];
    const modelServer = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      const input = JSON.parse(body);
      if (answerTitleRequest(input, res)) return;
      requests.push({ ...input });
      if (req.url.split("?")[0] === "/v1/messages") {
        assert.equal(req.headers["x-api-key"], "fixture-only-key");
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        const event = (type, data) =>
          res.write(
            `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`,
          );
        event("message_start", {
          message: {
            id: "msg_fixture",
            type: "message",
            role: "assistant",
            model: "fixture-model",
            content: [],
            stop_reason: null,
            stop_sequence: null,
            usage: { input_tokens: 10, output_tokens: 0 },
          },
        });
        event("content_block_start", {
          index: 0,
          content_block: { type: "text", text: "" },
        });
        event("content_block_delta", {
          index: 0,
          delta: { type: "text_delta", text: "Anthropic 协议验收完成" },
        });
        event("content_block_stop", { index: 0 });
        event("message_delta", {
          delta: { stop_reason: "end_turn", stop_sequence: null },
          usage: { output_tokens: 8 },
        });
        event("message_stop", {});
        res.end();
        return;
      }
      assert.equal(req.headers.authorization, "Bearer fixture-only-key");
      input.messages = dialogueMessages(input.messages);
      const prompt =
        [...input.messages].reverse().find((m) => m.role === "user")?.content ||
        "";
      const text = typeof prompt === "string" ? prompt : JSON.stringify(prompt);
      if (text.includes("slow task")) {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write(": waiting\n\n");
        return;
      }
      if (text.includes("fail task") || input.model === "fixture-failure") {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: {
              message: "fixture authentication failure fixture-only-key",
              type: "authentication_error",
            },
          }),
        );
        return;
      }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const send = (delta, finish_reason = null) =>
        res.write(
          `data: ${JSON.stringify({ id: "chat-fixture", object: "chat.completion.chunk", created: 1, model: "fixture-model", choices: [{ index: 0, delta, finish_reason }] })}\n\n`,
        );
      const result = input.messages.at(-1);
      const documentTurn = verificationTurn(input) || officeModelTurn(input) || documentModelTurn(input);
      if (documentTurn) {
        send(documentTurn);
        send({}, documentTurn.tool_calls ? "tool_calls" : "stop");
      } else if (text.includes("tool task") && result.role !== "tool") {
        send({
          role: "assistant",
          tool_calls: [
            {
              index: 0,
              id: "call_write",
              type: "function",
              function: {
                name: "write",
                arguments: JSON.stringify({
                  path: "report.md",
                  content:
                    "# Zelos report\n\nGenerated through the real Pi SDK.",
                }),
              },
            },
          ],
        });
        send({}, "tool_calls");
      } else {
        send({ role: "assistant", content: "任务已完成，" });
        send({
          content: text.includes("follow up")
            ? "我记得此前的对话。"
            : "结果已准备好。",
        });
        send({}, "stop");
      }
      res.end("data: [DONE]\n\n");
    });
    await new Promise((resolve) => modelServer.listen(0, "127.0.0.1", resolve));
    const { createApp } = await import("../dist/app.js");
    const { Database } = await import("../dist/database.js");
    const { FilesService } = await import("../dist/files.js");
    const { SchedulesService } = await import("../dist/schedules.js");
    const { workspacePath } = await import("../dist/agent.js");
    let app = await createApp(true),
      server = app.getHttpAdapter().getInstance();
    await app.listen(0, "127.0.0.1");
    const base = await app.getUrl();
    const call = async (method, url, payload, cookie) => {
      const response = await server.inject({
        method,
        url: "/api" + url,
        payload,
        headers: cookie ? { cookie } : {},
      });
      let data;
      try {
        data = response.json();
      } catch {
        data = response.body;
      }
      return {
        status: response.statusCode,
        data,
        headers: response.headers,
        cookie: response.cookies.map((c) => `${c.name}=${c.value}`).join("; "),
      };
    };
    const until = async (
      id,
      cookie,
      statuses = ["completed", "failed", "cancelled"],
    ) => {
      for (let i = 0; i < 200; i++) {
        const result = await call("GET", "/tasks/" + id, undefined, cookie);
        if (statuses.includes(result.data.status)) return result.data;
        await delay(75);
      }
      throw new Error("Task did not reach expected status");
    };
    let owner, other, project, file, firstTask;
    try {
      await t.test(
        "accounts are server sessions, requests validate origins and data",
        async () => {
          assert.equal(
            (await call("GET", "/auth/status")).data.setupRequired,
            true,
          );
          assert.equal((await call("GET", "/projects")).status, 401);
          assert.equal(
            (
              await call("POST", "/auth/register", {
                email: "bad",
                password: "short",
              })
            ).status,
            400,
          );
          owner = await call("POST", "/auth/register", {
            email: "owner@example.test",
            password: "fixture-password-123",
            name: "Owner",
          });
          other = await call("POST", "/auth/register", {
            email: "other@example.test",
            password: "fixture-password-123",
            name: "Other",
          });
          assert.equal(owner.status, 201);
          assert.equal(other.status, 201);
          assert.ok(owner.cookie);
          assert.match(String(owner.headers["set-cookie"]), /HttpOnly/);
          assert.equal(
            (await call("GET", "/auth/me", undefined, owner.cookie)).data.name,
            "Owner",
          );
          assert.equal(
            (
              await call("POST", "/auth/login", {
                email: "owner@example.test",
                password: "wrong-password-123",
              })
            ).status,
            401,
          );
          const denied = await server.inject({
            method: "POST",
            url: "/api/projects",
            payload: { title: "denied" },
            headers: { cookie: owner.cookie, origin: "https://untrusted.test" },
          });
          assert.equal(denied.statusCode, 403);
        },
      );
      await t.test(
        "project instructions, attachments and settings persist with ownership checks",
        async () => {
          project = (
            await call(
              "POST",
              "/projects",
              { title: "Integration project", description: "persistent" },
              owner.cookie,
            )
          ).data;
          const edited = await call(
            "PATCH",
            "/projects/" + project.id,
            {
              instructions: "Use concise Chinese.",
              plan: [
                {
                  id: "plan1",
                  title: "Ship",
                  status: "进行中",
                  owner: "Owner",
                },
              ],
              notes: [
                {
                  id: "note1",
                  text: "Saved note",
                  created: new Date().toISOString(),
                },
              ],
            },
            owner.cookie,
          );
          assert.equal(edited.status, 200);
          assert.equal(edited.data.instructions, 'Use concise Chinese.');
          assert.equal(edited.data.plan.length, 0);
          assert.equal(
            (
              await call(
                "GET",
                "/projects/" + project.id,
                undefined,
                other.cookie,
              )
            ).status,
            404,
          );
          file = await app.get(FilesService).put(owner.data.id, "brief.md", Buffer.from("# Confidential brief"), { projectId: project.id });
          assert.equal(
            (
              await call(
                "GET",
                `/files/${file.id}/content`,
                undefined,
                owner.cookie,
              )
            ).data.content,
            "# Confidential brief",
          );
          assert.equal(
            (
              await call(
                "GET",
                `/files/${file.id}/download`,
                undefined,
                other.cookie,
              )
            ).status,
            404,
          );
          assert.equal(
            (
              await call(
                "PATCH",
                "/settings",
                {
                  nickname: "Updated Owner",
                  customInstructions: "Be accurate.",
                  replyStyle: "professional",
                },
                owner.cookie,
              )
            ).data.name,
            "Updated Owner",
          );
          assert.equal(
            (await call("GET", "/files", undefined, other.cookie)).data.length,
            0,
          );
        },
      );
      await t.test(
        "missing model is explicit; stored API keys never appear in responses or plaintext database",
        async () => {
          assert.equal(
            (await call("POST", "/models/test", {}, owner.cookie)).status,
            400,
          );
          assert.equal(
            (
              await call(
                "POST",
                "/tasks",
                { prompt: "without model" },
                owner.cookie,
              )
            ).status,
            400,
          );
          const saved = await call(
            "POST",
            "/models",
            {
              provider: "openai-completions",
              model: "fixture-model",
              baseUrl: `http://127.0.0.1:${modelServer.address().port}/v1`,
              apiKey: "fixture-only-key",
            },
            owner.cookie,
          );
          assert.equal(saved.status, 201);
          assert.equal(saved.data.configured, true);
          assert.equal("apiKey" in saved.data, false);
          const key = (
            await app
              .get(Database)
              .one("SELECT api_key FROM models WHERE user_id=$1", [
                owner.data.id,
              ])
          ).api_key;
          assert.notEqual(key, "fixture-only-key");
        },
      );
      await t.test(
        "multipart uploads are stored, downloaded verbatim and isolated by account",
        async () => {
          const form = new FormData();
          form.append(
            "file",
            new Blob(["upload acceptance content"]),
            "uploaded-brief.txt",
          );
          const response = await fetch(
            `${base}/api/files?projectId=${project.id}`,
            { method: "POST", headers: { cookie: owner.cookie }, body: form },
          );
          assert.equal(response.status, 201);
          const uploaded = await response.json();
          assert.equal(uploaded.size, 25);
          assert.equal(
            (
              await call(
                "GET",
                `/files/${uploaded.id}/download`,
                undefined,
                owner.cookie,
              )
            ).data,
            "upload acceptance content",
          );
          assert.equal(
            (
              await call(
                "GET",
                `/files/${uploaded.id}/content`,
                undefined,
                other.cookie,
              )
            ).status,
            404,
          );
          for (const [method, path, payload] of [
            ['POST', '/documents', {name:'removed.md',content:'removed'}],
            ['PATCH', '/files/'+uploaded.id, {name:'renamed.md'}],
            ['DELETE', '/files/'+uploaded.id, undefined],
            ['POST', '/files/'+uploaded.id+'/index', {}],
          ]) assert.equal((await call(method,path,payload,owner.cookie)).status,404,method+' '+path);
          assert.equal(
            (
              await call(
                "DELETE",
                `/files/${uploaded.id}`,
                undefined,
                other.cookie,
              )
            ).status,
            404,
          );
        },
      );
      await t.test(
        "Pi runs a real tool round trip, streams text, saves artifact, and deduplicates submission",
        async () => {
          const body = {
            prompt: "tool task",
            projectId: project.id,
            fileIds: [file.id],
            idempotencyKey: "same-submission",
          };
          const created = await call("POST", "/tasks", body, owner.cookie);
          assert.equal(created.status, 201);
          firstTask = created.data;
          assert.equal(
            (await call("POST", "/tasks", body, owner.cookie)).data.id,
            firstTask.id,
          );
          const done = await until(firstTask.id, owner.cookie);
          assert.equal(done.status, "completed", done.error);
          const modelUsage = await app.get(Database).rows("SELECT model,provider FROM usage_entries WHERE resource_id=$1 AND kind='tokens'",[firstTask.id]);
          assert.equal(Number((await app.get(Database).one("SELECT count(*) AS n FROM usage_entries WHERE kind <> 'tokens'")).n),0);
          assert.ok(modelUsage.length > 0);assert.ok(modelUsage.every(row=>row.model==='fixture-model' && row.provider==='openai-completions'));
          assert.match(done.output, /任务已完成/);
          assert.ok(
            done.events.some(
              (e) => e.type === "tool_start" && e.data.name === "write",
            ),
          );
          assert.ok(done.events.some((e) => e.type === "delta"));
          assert.equal(done.files.length, 1);
          assert.match(
            (
              await call(
                "GET",
                `/files/${done.files[0].id}/download`,
                undefined,
                owner.cookie,
              )
            ).data,
            /Generated through the real Pi SDK/,
          );
          assert.equal(
            (
              await call(
                "GET",
                "/tasks/" + firstTask.id,
                undefined,
                other.cookie,
              )
            ).status,
            404,
          );
          assert.ok(
            requests[0].messages.some(
              (m) =>
                ["system", "developer"].includes(m.role) &&
                JSON.stringify(m.content).includes("Use concise Chinese."),
            ),
          );
          assert.deepEqual(
            requests[0].tools.map((t) => t.function.name).sort(),
            [
              "ack_agent_message",
              "ask_user",
              "bash",
              "browse_url",
              "codemode",
              "convert_document",
              "create_document",
              "create_media",
              "create_pdf",
              "create_presentation",
              "create_spreadsheet",
              "delegate_tasks",
              "edit",
              "fetch_content",
              "find",
              "finish_task",
              "get_media_job",
              "get_project_delivery",
              "get_search_content",
              "get_task_state",
              "grep",
              "import_repository",
              "inspect_preview",
              "install_dependencies",
              "list_agent_messages",
              "ls",
              "ocr_file",
              "present_files",
              "publish_file",
              "read",
              "read_file",
              "read_harness_docs",
              "record_project_relations",
              "register_project_sources",
              "render_artifact",
              "run_code",
              "run_skill",
              "search_file",
              "send_agent_message",
              "spawn_agents",
              "start_preview",
              "suggest_memory",
              "tool_search",
              "update_plan",
              "verify_project_delivery",
              "view_image",
              "wait_for_agents",
              "web_search",
              "write",
            ],
          );
          const controller = new AbortController();
          const response = await fetch(
            `${base}/api/tasks/${firstTask.id}/events?after=${done.events[0].id}`,
            { headers: { cookie: owner.cookie }, signal: controller.signal },
          );
          assert.equal(response.status, 200);
          const reader = response.body.getReader();
          let text = "";
          for (let i = 0; i < 10 && !text.includes("event: task"); i++) {
            const chunk = await reader.read();
            text += new TextDecoder().decode(chunk.value);
          }
          assert.match(text, /event: task/);
          assert.ok(!text.includes(`id: ${done.events[0].id}\n`));
          controller.abort();
          await reader.cancel().catch(() => {});
        },
      );
      await t.test(
        "Pi creates native Office, reads back PowerPoint and rejects invalid output paths",
        async () => {
          const created = await call(
            "POST",
            "/tasks",
            { prompt: "Office 成果验收：生成三份原生成果并回读 PPT。" },
            owner.cookie,
          );
          assert.equal(created.status, 201);
          const done = await until(created.data.id, owner.cookie);
          assert.equal(done.status, "completed", done.error);
          assert.equal(done.files.length, 3);
          assert.equal(
            done.events.filter(
              (event) => event.type === "tool_end" && event.data.error,
            ).length,
            0,
          );
          for (const artifact of done.files) {
            const preview = await call(
              "GET",
              `/files/${artifact.id}/content`,
              undefined,
              owner.cookie,
            );
            assert.equal(preview.status, 200);
            assert.match(preview.data.content, /12800/);
            const download = await server.inject({
              method: "GET",
              url: `/api/files/${artifact.id}/download`,
              headers: { cookie: owner.cookie },
            });
            assert.equal(download.rawPayload.subarray(0, 2).toString(), "PK");
            assert.equal(
              (
                await call(
                  "GET",
                  `/files/${artifact.id}/content`,
                  undefined,
                  other.cookie,
                )
              ).status,
              404,
            );
          }
        },
      );
      await t.test(
        "uploaded Office/PDF previews and Pi read/search tools use the same owned content",
        async () => {
          const boundary = await call(
            "POST",
            "/tasks",
            { prompt: "Office 边界验收" },
            owner.cookie,
          );
          assert.equal(boundary.status, 201);
          const denied = await until(boundary.data.id, owner.cookie);
          assert.equal(denied.status, "completed", denied.error);
          assert.equal(denied.files.length, 0);
          assert.equal(
            denied.events.filter(
              (event) => event.type === "tool_end" && event.data.error,
            ).length,
            4,
          );
          const uploaded = [];
          for (const [name, buffer] of [
            ["brief.pdf", pdfFixture()],
            ["plan.docx", await wordFixture()],
            ["budget.xlsx", await spreadsheetFixture()],
          ]) {
            const form = new FormData();
            form.append("file", new Blob([buffer]), name);
            const response = await fetch(`${base}/api/files`, {
              method: "POST",
              headers: { cookie: owner.cookie },
              body: form,
            });
            assert.equal(response.status, 201);
            const file = await response.json();
            uploaded.push(file);
            const content = await call(
              "GET",
              `/files/${file.id}/content`,
              undefined,
              owner.cookie,
            );
            assert.equal(content.status, 200, JSON.stringify(content.data));
            assert.match(content.data.content, /12800/);
            assert.equal(
              (
                await call(
                  "GET",
                  `/files/${file.id}/content`,
                  undefined,
                  other.cookie,
                )
              ).status,
              404,
            );
            const download = await server.inject({
              method: "GET",
              url: `/api/files/${file.id}/download`,
              headers: { cookie: owner.cookie },
            });
            assert.deepEqual(download.rawPayload, buffer);
          }
          await call(
            "POST",
            "/models",
            {
              provider: "openai-completions",
              model: "fixture-model",
              baseUrl: `http://127.0.0.1:${modelServer.address().port}/v1`,
              apiKey: "fixture-only-key",
            },
            other.cookie,
          );
          assert.equal(
            (
              await call(
                "POST",
                "/tasks",
                {
                  prompt: "资料分析验收",
                  fileIds: uploaded.map((file) => file.id),
                },
                other.cookie,
              )
            ).status,
            404,
          );
          const created = await call(
            "POST",
            "/tasks",
            {
              prompt: "资料分析验收：读取三份资料，核对预算，生成报告。",
              fileIds: uploaded.map((file) => file.id),
            },
            owner.cookie,
          );
          assert.equal(created.status, 201);
          const done = await until(created.data.id, owner.cookie);
          assert.equal(done.status, "completed", done.error);
          const toolEnds = done.events.filter(
            (event) => event.type === "tool_end",
          );
          assert.equal(toolEnds.length, 6);
          assert.ok(toolEnds.every((event) => !event.data.error), JSON.stringify(toolEnds));
          assert.ok(
            done.events.some(
              (event) =>
                event.type === "tool_start" &&
                event.data.name === "search_file",
            ),
          );
          const report = await call(
            "GET",
            `/files/${done.files[0].id}/content`,
            undefined,
            owner.cookie,
          );
          assert.match(report.data.content, /本期预算 12800 元/);
          assert.match(report.data.content, /Budget: 12800/);
          assert.match(report.data.content, /SUM\(B2:B3\)/);
          assert.match(report.data.content, /totalMatches/);
        },
      );
      await t.test(
        "manual memories are owned, project scoped, editable, removable and opt-out from prompts",
        async () => {
          const global = await call(
            "POST",
            "/memories",
            { content: "MEM_GLOBAL budget currency CNY" },
            owner.cookie,
          );
          const scoped = await call(
            "POST",
            "/memories",
            { content: "MEM_PROJECT staged delivery", projectId: project.id },
            owner.cookie,
          );
          assert.equal(global.status, 201);
          assert.equal(scoped.status, 201);
          assert.equal(
            (await call("GET", "/memories", undefined, other.cookie)).data
              .length,
            0,
          );
          assert.equal(
            (
              await call(
                "POST",
                "/memories",
                { content: "foreign", projectId: project.id },
                other.cookie,
              )
            ).status,
            404,
          );
          assert.equal(
            (
              await call(
                "PATCH",
                "/memories/" + global.data.id,
                { content: "stolen" },
                other.cookie,
              )
            ).status,
            404,
          );
          assert.equal(
            (
              await call(
                "DELETE",
                "/memories/" + global.data.id,
                undefined,
                other.cookie,
              )
            ).status,
            404,
          );
          assert.equal(
            (
              await call(
                "POST",
                "/memories",
                { content: "x".repeat(501) },
                owner.cookie,
              )
            ).status,
            400,
          );
          const run = async (projectId) => {
            const item = await call(
              "POST",
              "/tasks",
              {
                prompt: "memory scope check",
                ...(projectId ? { projectId } : {}),
              },
              owner.cookie,
            );
            assert.equal(
              (await until(item.data.id, owner.cookie)).status,
              "completed",
            );
            return JSON.stringify(
              requests.at(-1).messages.filter((m) => ["system", "developer"].includes(m.role)),
            );
          };
          let system = await run(project.id);
          assert.match(system, /MEM_GLOBAL/);
          assert.match(system, /用户偏好的回复风格为专业/);
          assert.match(system, /MEM_PROJECT/);
          system = await run();
          assert.match(system, /MEM_GLOBAL/);
          assert.match(system, /用户偏好的回复风格为专业/);
          assert.doesNotMatch(system, /MEM_PROJECT/);
          assert.equal(
            (
              await call(
                "PATCH",
                "/memories/" + global.data.id,
                { content: "MEM_GLOBAL edited", enabled: false },
                owner.cookie,
              )
            ).status,
            200,
          );
          system = await run(project.id);
          assert.doesNotMatch(system, /MEM_GLOBAL/);
          assert.match(system, /MEM_PROJECT/);
          await call("PATCH", "/settings", { memory: false }, owner.cookie);
          system = await run(project.id);
          assert.doesNotMatch(system, /MEM_GLOBAL|MEM_PROJECT/);
          await call("PATCH", "/settings", { memory: true }, owner.cookie);
          assert.equal(
            (
              await call(
                "DELETE",
                "/memories/" + global.data.id,
                undefined,
                owner.cookie,
              )
            ).status,
            200,
          );
          assert.equal(
            (
              await call(
                "DELETE",
                "/memories/" + global.data.id,
                undefined,
                owner.cookie,
              )
            ).status,
            404,
          );
          const temporary = await call(
            "POST",
            "/projects",
            { title: "memory cleanup" },
            owner.cookie,
          );
          await call(
            "POST",
            "/memories",
            { content: "MEM_REMOVED_PROJECT", projectId: temporary.data.id },
            owner.cookie,
          );
          await call(
            "DELETE",
            "/projects/" + temporary.data.id,
            undefined,
            owner.cookie,
          );
          assert.doesNotMatch(
            JSON.stringify(
              (await call("GET", "/memories", undefined, owner.cookie)).data,
            ),
            /MEM_REMOVED_PROJECT/,
          );
          assert.match(
            JSON.stringify(
              (await call("GET", "/memories", undefined, owner.cookie)).data,
            ),
            /MEM_PROJECT/,
          );
        },
      );
      await t.test(
        "connection tests use real Pi streaming without task records, rate limit and redact failures",
        async () => {
          const before = (await call("GET", "/tasks", undefined, owner.cookie))
            .data.length;
          const result = await call("POST", "/models/test", {}, owner.cookie);
          assert.equal(result.status, 201, JSON.stringify(result.data));
          assert.equal(result.data.ok, true);
          assert.ok(result.data.latencyMs >= 0);
          assert.equal(result.data.model, "fixture-model");
          assert.equal(
            (await call("GET", "/tasks", undefined, owner.cookie)).data.length,
            before,
          );
          assert.equal(
            (await call("POST", "/models/test", {}, owner.cookie)).status,
            429,
          );
          assert.equal((await call("POST", "/models/test", {})).status, 401);
          await call(
            "POST",
            "/models",
            {
              provider: "openai-completions",
              model: "fixture-failure",
              baseUrl: `http://127.0.0.1:${modelServer.address().port}/v1`,
              apiKey: "fixture-only-key",
            },
            other.cookie,
          );
          const failure = await call("POST", "/models/test", {}, other.cookie);
          assert.equal(failure.status, 400);
          assert.match(failure.data.message, /连接测试失败/);
          assert.doesNotMatch(failure.data.message, /fixture-only-key/);
        },
      );
      await t.test(
        "followups reuse the Pi session and cancellation/failures are honest terminal states",
        async () => {
          assert.equal(
            (
              await call(
                "POST",
                `/tasks/${firstTask.id}/messages`,
                { prompt: "follow up" },
                owner.cookie,
              )
            ).status,
            201,
          );
          const followup = await until(firstTask.id, owner.cookie);
          assert.equal(followup.status, "completed", followup.error);
          assert.equal(
            followup.messages.filter((m) => m.role === "user").length,
            2,
          );
          assert.ok(
            requests.at(-1).messages.filter((m) => m.role === "user").length >=
              2,
          );
          const slow = (
            await call("POST", "/tasks", { prompt: "slow task" }, owner.cookie)
          ).data;
          await until(slow.id, owner.cookie, ["running"]);
          await delay(250);
          assert.equal(
            (
              await call(
                "POST",
                `/tasks/${slow.id}/messages`,
                { prompt: "racing follow up" },
                owner.cookie,
              )
            ).status,
            409,
          );
          await call("POST", `/tasks/${slow.id}/cancel`, {}, owner.cookie);
          assert.equal(
            (await until(slow.id, owner.cookie)).status,
            "cancelled",
          );
          const failed = (
            await call("POST", "/tasks", { prompt: "fail task" }, owner.cookie)
          ).data;
          const result = await until(failed.id, owner.cookie);
          assert.equal(result.status, "failed");
          assert.match(result.error, /authentication|401/);
        },
      );
      await t.test(
        "schedule fires once per due timestamp and is linked to real history",
        async () => {
          const result = await call(
            "POST",
            "/schedules",
            {
              name: "Daily report",
              prompt: "scheduled task",
              frequency: "每天",
              time: "09:30",
              timezone: "Asia/Shanghai",
              projectId: project.id,
            },
            owner.cookie,
          );
          assert.equal(result.status, 201);
          const due = new Date(Date.now() - 5000);
          await app
            .get(Database)
            .query("UPDATE schedules SET next_run=$2 WHERE id=$1", [
              result.data.id,
              due,
            ]);
          await app.get(SchedulesService).tick();
          await app.get(SchedulesService).tick();
          const history = (
            await call("GET", "/tasks", undefined, owner.cookie)
          ).data.filter((t) => t.schedule_id === result.data.id);
          assert.equal(history.length, 1);
          assert.equal(
            (await until(history[0].id, owner.cookie)).status,
            "completed",
          );
          const next = (
            await call("GET", "/schedules", undefined, owner.cookie)
          ).data[0];
          assert.ok(new Date(next.next_run) > new Date());
          assert.equal(new Date(next.next_run).getUTCHours(), 1);
          assert.equal(new Date(next.next_run).getUTCMinutes(), 30);
          assert.equal(
            (
              await call(
                "POST",
                "/schedules",
                {
                  name: "Past",
                  prompt: "past task",
                  frequency: "单次",
                  time: "09:00",
                  date: "2020-01-01",
                  timezone: "Asia/Shanghai",
                },
                owner.cookie,
              )
            ).status,
            400,
          );
          await call(
            "DELETE",
            "/schedules/" + result.data.id,
            undefined,
            owner.cookie,
          );
          const retained = (
            await call(
              "GET",
              "/tasks/" + history[0].id,
              undefined,
              owner.cookie,
            )
          ).data;
          assert.equal(retained.schedule_id, null);
          assert.equal(retained.source, "schedule");
        },
      );
      await t.test(
        "workspace tools reject traversal and absolute drive paths",
        async () => {
          await assert.rejects(workspacePath(dir, "../secrets"));
          await assert.rejects(workspacePath(dir, "/etc/passwd"));
          await assert.rejects(workspacePath(dir, "C:\\Windows\\system.ini"));
          await assert.rejects(workspacePath(dir, "input/../../other"));
          assert.equal(
            await workspacePath(dir, "nested/report.md"),
            resolve(dir, "nested/report.md"),
          );
        },
      );
      await t.test(
        "password rotation revokes old sessions and account responses exclude credentials",
        async () => {
          const exported = await call(
            "GET",
            "/auth/me",
            undefined,
            other.cookie,
          );
          assert.equal(exported.status, 200);
          assert.equal(
            JSON.stringify(exported.data).includes("password_hash"),
            false,
          );
          const changed = await call(
            "POST",
            "/auth/password",
            {
              oldPassword: "fixture-password-123",
              newPassword: "fixture-replaced-password-456",
            },
            other.cookie,
          );
          assert.equal(changed.status, 201);
          assert.ok(changed.cookie);
          assert.equal(
            (await call("GET", "/auth/me", undefined, other.cookie)).status,
            401,
          );
          assert.equal(
            (await call("GET", "/auth/me", undefined, changed.cookie)).status,
            200,
          );
        },
      );
      await t.test(
        "Anthropic Messages uses the real Pi provider and streams through the same task API",
        async () => {
          const saved = await call(
            "POST",
            "/models",
            {
              provider: "anthropic-messages",
              model: "fixture-model",
              baseUrl: `http://127.0.0.1:${modelServer.address().port}`,
              apiKey: "fixture-only-key",
            },
            owner.cookie,
          );
          assert.equal(saved.status, 201);
          const created = await call(
            "POST",
            "/tasks",
            { prompt: "Validate Anthropic protocol" },
            owner.cookie,
          );
          const done = await until(created.data.id, owner.cookie);
          assert.equal(done.status, "completed", done.error);
          assert.equal(done.output, "Anthropic 协议验收完成");
        },
      );
      await t.test(
        "restart restores sessions, project data, task history, files and credentials",
        async () => {
          await app
            .get(Database)
            .query("UPDATE tasks SET status='running' WHERE id=$1", [
              firstTask.id,
            ]);
          await app.close();
          app = await createApp(true);
          server = app.getHttpAdapter().getInstance();
          assert.match(
            JSON.stringify(
              (await call("GET", "/memories", undefined, owner.cookie)).data,
            ),
            /MEM_PROJECT/,
          );
          assert.equal(
            (await call("GET", "/auth/me", undefined, owner.cookie)).data.name,
            "Updated Owner",
          );
          assert.equal(
            (
              await call(
                "GET",
                "/projects/" + project.id,
                undefined,
                owner.cookie,
              )
            ).data.instructions,
            "Use concise Chinese.",
          );
          assert.equal(
            (
              await call(
                "GET",
                "/tasks/" + firstTask.id,
                undefined,
                owner.cookie,
              )
            ).data.status,
            "interrupted",
          );
          assert.equal(
            (await call("GET", "/models", undefined, owner.cookie)).data
              .configured,
            true,
          );
          assert.equal(
            (await call("POST", "/auth/logout", {}, owner.cookie)).status,
            201,
          );
          assert.equal(
            (await call("GET", "/auth/me", undefined, owner.cookie)).status,
            401,
          );
        },
      );
    } finally {
      await app.close();
      modelServer.closeAllConnections();
      await new Promise((resolve) => modelServer.close(resolve));
      const actual = await realpath(dir),
        tempRoot = await realpath(tmpdir());
      if (
        actual.startsWith(tempRoot + sep) &&
        actual.slice(tempRoot.length + 1).startsWith("zelos-test-")
      )
        await rm(actual, { recursive: true, force: true });
    }
  },
);
