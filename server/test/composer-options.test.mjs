import test from "node:test";
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

test(
  "composer workspaces and permission decisions reach the server execution boundary",
  { timeout: 40000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "zelos-composer-"));
    Object.assign(process.env, {
      DATA_DIR: dir,
      DATABASE_URL: "",
      NODE_ENV: "test",
      ALLOW_REGISTRATION: "true",
      AGENT_API_KEY: "",
      AGENT_MODEL: "",
      AGENT_CONCURRENCY: "2",
    });
    const { createApp } = await import("../dist/app.js");
    const { Database } = await import("../dist/database.js");
    const { AgentService } = await import("../dist/agent.js");
    const { AgentExecution } = await import("../dist/agent-execution.js");
    const { ModelsService } = await import("../dist/models.js");
    const { TasksService } = await import("../dist/tasks.js");
    const { agentPolicy } = await import("../dist/agent-policy.js");
    const { taskWorkspaceRoot } = await import("../dist/workspace-catalog.js");
    const { permissionDigest } = await import("../dist/tool-permissions.js");
    const app = await createApp(true),
      server = app.getHttpAdapter().getInstance(),
      db = app.get(Database);
    let cookie = "";
    const api = (method, path, payload, auth = cookie) =>
      server.inject({
        method,
        url: "/api" + path,
        payload,
        headers: auth ? { cookie: auth } : {},
      });
    const wait = async (id) => {
      for (let i = 0; i < 250; i++) {
        const task = (await api("GET", "/tasks/" + id)).json();
        if (!["queued", "running"].includes(task.status)) return task;
        await delay(30);
      }
      throw Error("Task did not settle");
    };
    let calls = 0,
      observed = [],
      active = new Set(),
      overlap = false;
    // Exercise the actual host permission wrapper and durable task queue, without external effects.
    app.get(ModelsService).require = async () => ({});
    app.get(AgentService).run = async (task, signal, emit) => {
      observed.push(task);
      const root = taskWorkspaceRoot(dir, task);
      if (active.has(root)) overlap = true;
      active.add(root);
      try {
        if (task.prompt === "queue check") {
          await delay(150);
          return { outcome: "completed" };
        }
        const execution = new AgentExecution(
          db,
          task,
          agentPolicy({}),
          emit,
          () => {},
        );
        const tool = execution.wrap({
          name: "install_dependencies",
          label: "安装依赖",
          description: "",
          parameters: {},
          execute: async () => {
            calls++;
            return {
              content: [{ type: "text", text: "installed" }],
              details: {},
            };
          },
        });
        await tool.execute(
          randomUUID(),
          { packages: ["example@1.0.0"] },
          signal,
        );
        return execution.state.outcome === "waiting"
          ? execution.state
          : { outcome: "completed" };
      } finally {
        active.delete(root);
      }
    };
    try {
      const a = await api("POST", "/auth/register", {
        email: "composer@test.example",
        password: "Composer-test-2026",
        name: "Composer",
      });
      assert.equal(a.statusCode, 201, a.body);
      cookie = a.cookies.map((c) => c.name + "=" + c.value).join("; ");
      const otherResponse = await api(
        "POST",
        "/auth/register",
        {
          email: "other-composer@test.example",
          password: "Composer-test-2026",
          name: "Other",
        },
        "",
      );
      const other = otherResponse.cookies
        .map((c) => c.name + "=" + c.value)
        .join("; ");
      let workspace;
      await t.test(
        "workspace catalog is independent from projects and scoped to the account",
        async () => {
          const result = await api("POST", "/workspaces", { name: "产品网站" });
          assert.equal(result.statusCode, 201, result.body);
          workspace = result.json();
          assert.ok((await api('GET','/workspaces')).json().some(space=>space.id===workspace.id));
          assert.ok(!(await api('GET','/workspaces',undefined,other)).json().some(space=>space.id===workspace.id));
          assert.deepEqual((await api("GET", "/projects")).json(), []);
          assert.equal(
            (
              await api(
                "POST",
                "/tasks",
                { prompt: "queue check", workspaceId: workspace.id },
                other,
              )
            ).statusCode,
            404,
          );
          assert.equal(
            (
              await api("POST", "/tasks", {
                prompt: "queue check",
                permissionMode: "anything",
              })
            ).statusCode,
            400,
          );
        },
      );
      await t.test(
        "directory imports keep relative paths and reject traversal without partial catalog entries",
        async () => {
          const upload = async (path) => {
            const form = new FormData();
            form.append("name", "导入的源码");
            form.append("paths", JSON.stringify([path]));
            form.append("file_0", new Blob(["hello workspace"]), "hello.txt");
            const request = new Request("http://local", {
              method: "POST",
              body: form,
            });
            return server.inject({
              method: "POST",
              url: "/api/workspaces/import",
              headers: {
                cookie,
                "content-type": request.headers.get("content-type"),
              },
              payload: Buffer.from(await request.arrayBuffer()),
            });
          };
          const response = await upload("src/hello.txt");
          assert.equal(response.statusCode, 201, response.body);
          const root = taskWorkspaceRoot(dir, {
            id: "unused",
            owner_id: a.json().id,
            workspace_id: response.json().id,
          });
          assert.equal(
            await readFile(join(root, "src/hello.txt"), "utf8"),
            "hello workspace",
          );
          const before = (await api("GET", "/workspaces")).json().length;
          assert.equal((await upload("../escape.txt")).statusCode, 400);
          assert.equal((await upload("/absolute.txt")).statusCode, 400);
          assert.equal((await api("GET", "/workspaces")).json().length, before);
        },
      );
      await t.test(
        "tasks persist selected options and serialize writes to a reused workspace",
        async () => {
          const start = async () => {
            const response = await api("POST", "/tasks", {
              prompt: "queue check",
              workspaceId: workspace.id,
              permissionMode: "default",
            });
            assert.equal(response.statusCode, 201, response.body);
            return response.json().id;
          };
          const ids = await Promise.all([start(), start()]);
          const results = await Promise.all(ids.map(wait));
          assert.ok(
            results.every(
              (task) =>
                task.workspace_id === workspace.id &&
                task.permission_mode === "default",
            ),
          );
          assert.equal(overlap, false);
          assert.equal(
            taskWorkspaceRoot(dir, results[0]),
            taskWorkspaceRoot(dir, results[1]),
          );
          assert.ok(
            observed.some((task) => task.workspace_id === workspace.id),
          );
        },
      );
      await t.test(
        "default mode pauses before the effect and only a validated owner decision resumes it",
        async () => {
          calls = 0;
          const created = (
            await api("POST", "/tasks", {
              prompt: "permission check",
              workspaceId: workspace.id,
              permissionMode: "default",
            })
          ).json();
          const paused = await wait(created.id);
          assert.equal(paused.status, "waiting");
          assert.equal(calls, 0);
          assert.equal(paused.agent_state.question.kind, "permission");
          const payload = {
            questionId: paused.agent_state.question.id,
            answer: "允许本次操作",
          };
          assert.equal(
            (
              await api(
                "POST",
                "/tasks/" + created.id + "/answer",
                payload,
                other,
              )
            ).statusCode,
            404,
          );
          assert.equal(
            (
              await api("POST", "/tasks/" + created.id + "/answer", {
                ...payload,
                answer: "perhaps",
              })
            ).statusCode,
            400,
          );
          assert.equal(
            (await api("GET", "/tasks/" + created.id)).json().status,
            "waiting",
          );
          assert.equal(
            (await api("POST", "/tasks/" + created.id + "/answer", payload))
              .statusCode,
            201,
          );
          assert.equal((await wait(created.id)).status, "completed");
          assert.equal(calls, 1);
          await api("POST", "/tasks/" + created.id + "/messages", {
            prompt: "permission check",
            permissionMode: "default",
          });
          assert.equal((await wait(created.id)).status, "waiting");
          assert.equal(
            calls,
            1,
            "new message must not reuse an old permission",
          );
        },
      );
      await t.test(
        "denial is enforced and full access skips prompts without changing the workspace root",
        async () => {
          calls = 0;
          const id = (
            await api("POST", "/tasks", { prompt: "permission check",permissionMode:'default' })
          ).json().id;
          const paused = await wait(id);
          await api("POST", "/tasks/" + id + "/answer", {
            questionId: paused.agent_state.question.id,
            answer: "拒绝本次操作",
          });
          assert.equal((await wait(id)).status, "failed");
          assert.equal(calls, 0);
          const full = (
            await api("POST", "/tasks", {
              prompt: "permission check",
              permissionMode: "full",
              workspaceId: workspace.id,
            })
          ).json();
          const done = await wait(full.id);
          assert.equal(done.status, "completed");
          assert.equal(calls, 1);
          assert.equal(done.workspace_id, workspace.id);
          assert.equal(
            permissionDigest({ a: 1, b: 2 }),
            permissionDigest({ b: 2, a: 1 }),
          );
        },
      );
      await t.test('always permission survives follow-up rounds, remains scoped to this task, and is audited without an extra user message', async () => {
        calls = 0;
        const created = (await api('POST','/tasks',{prompt:'permission check',permissionMode:'default'})).json();
        const paused = await wait(created.id), question = paused.agent_state.question;
        assert.ok(question.options.includes('总是允许')); assert.equal(question.scope,'always:install_dependencies');
        const payload = {questionId:question.id,answer:'总是允许'};
        assert.equal((await api('POST',`/tasks/${created.id}/answer`,payload,other)).statusCode,404);
        assert.equal((await api('POST',`/tasks/${created.id}/answer`,payload)).statusCode,201);
        const done = await wait(created.id); assert.equal(done.status,'completed'); assert.equal(calls,1);
        assert.ok(!done.messages.some(message=>message.content==='总是允许'));
        assert.equal((await api('POST',`/tasks/${created.id}/answer`,payload)).statusCode,201);
        assert.equal(calls,1);
        await api('POST',`/tasks/${created.id}/messages`,{prompt:'permission check'});
        assert.equal((await wait(created.id)).status,'completed'); assert.equal(calls,2);
        const separate=(await api('POST','/tasks',{prompt:'permission check',permissionMode:'default'})).json();
        const waiting = await wait(separate.id);
        assert.equal(waiting.status,'waiting'); assert.equal(calls,2);
        assert.equal((await api('POST',`/tasks/${separate.id}/cancel`)).json().status,'cancelled');
        assert.equal((await api('POST',`/tasks/${separate.id}/answer`,{questionId:waiting.agent_state.question.id,answer:'总是允许'})).statusCode,409);
        assert.equal(calls,2);
      });
    } finally {
      await app.close();
      assert.ok(
        resolve(dir).startsWith(resolve(tmpdir()) + "\\") ||
          resolve(dir).startsWith(resolve(tmpdir()) + "/"),
      );
      await rm(dir, { recursive: true, force: true });
    }
  },
);

test(
  "native Pi pauses for permission, resumes the protected tool and reuses cloud workspace files",
  { timeout: 40000 },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "zelos-composer-pi-"));
    let mode = "permission",
      installed = false,
      protectedCalls = 0,
      requests = 0;
    const model = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      const input = JSON.parse(body);
      if(answerTitleRequest(input,res))return;
      requests++;
      const called = input.messages
        .flatMap((message) => message.tool_calls || [])
        .map((call) => call.function.name);
      const call = (name, args) => ({
        tool_calls: [
          {
            index: 0,
            id: randomUUID(),
            type: "function",
            function: { name, arguments: JSON.stringify(args) },
          },
        ],
      });
      const finish = () =>
        call("finish_task", {
          outcome: "completed",
          summary: "验证完成",
          checks: [
            { label: "结果核验", passed: true, evidence: "工具返回已核对" },
          ],
        });
      const delta =
        mode === "permission" && !installed
          ? call("install_dependencies", { packages: ["example@1.0.0"] })
          : mode === "write" && !called.includes("write")
            ? call("write", {
                path: "environment/shared.txt",
                content: "cross-task workspace evidence",
              })
            : mode === "read" && !called.includes("read_file")
              ? call("read_file", { path: "environment/shared.txt" })
              : !called.includes("finish_task")
                ? finish()
                : { role: "assistant", content: "验证完成。" };
      res.writeHead(200, { "Content-Type": "text/event-stream" });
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
                delta,
                finish_reason: delta.tool_calls ? "tool_calls" : "stop",
              },
            ],
            usage: {
              prompt_tokens: 20,
              completion_tokens: 10,
              total_tokens: 30,
            },
          }) +
          "\n\ndata: [DONE]\n\n",
      );
    });
    await new Promise((resolve) => model.listen(0, "127.0.0.1", resolve));
    Object.assign(process.env, {
      DATA_DIR: dir,
      DATABASE_URL: "",
      NODE_ENV: "test",
      ALLOW_REGISTRATION: "true",
      AGENT_PROVIDER: "openai-completions",
      AGENT_API_KEY: "local-fixture-only",
      AGENT_MODEL: "fixture",
      AGENT_BASE_URL: "http://127.0.0.1:" + model.address().port + "/v1",
    });
    const { createApp } = await import("../dist/app.js");
    const { WorkspacesService } = await import("../dist/workspaces.js");
    const app = await createApp(true),
      server = app.getHttpAdapter().getInstance();
    let cookie = "";
    app.get(WorkspacesService).run = async () => {
      installed = true;
      protectedCalls++;
      return { result: { exitCode: 0, stdout: "installed" } };
    };
    const api = (method, path, payload) =>
      server.inject({
        method,
        url: "/api" + path,
        payload,
        headers: cookie ? { cookie } : {},
      });
    const wait = async (id, waitingForPermission = false) => {
      for (let i = 0; i < 500; i++) {
        const task = (await api("GET", "/tasks/" + id)).json();
        if (waitingForPermission ? task.agent_state?.question?.kind === 'permission' : !["queued", "running"].includes(task.status)) return task;
        await delay(30);
      }
      throw Error("Pi task timeout");
    };
    try {
      const user = await api("POST", "/auth/register", {
        email: "pi-composer@test.example",
        password: "Composer-test-2026",
        name: "Pi Composer",
      });
      cookie = user.cookies.map((c) => c.name + "=" + c.value).join("; ");
      const workspace = (
        await api("POST", "/workspaces", { name: "可复用空间" })
      ).json();
      const start = async () => {
        const r = await api("POST", "/tasks", {
          prompt: mode + " acceptance",
          permissionMode: 'default',
          workspaceId: workspace.id,
        });
        assert.equal(r.statusCode, 201, r.body);
        return r.json().id;
      };
      const id = await start(),
        pending = await wait(id, true);
      assert.equal(pending.status, "running", pending.error);
      assert.equal(protectedCalls, 0);
      assert.equal(
        requests,
        1,
        "Pi should wait inside the original tool call while requesting permission",
      );
      await api("POST", "/tasks/" + id + "/answer", {
        questionId: pending.agent_state.question.id,
        answer: "允许本次操作",
      });
      const resumed = await wait(id);
      assert.equal(resumed.status, "completed", resumed.error);
      assert.equal(protectedCalls, 1);
      mode = "write";
      const written = await wait(await start());
      assert.equal(written.status, "completed", written.error);
      mode = "read";
      const read = await wait(await start());
      assert.equal(read.status, "completed", read.error);
      const evidence = read.events.find(
        (event) => event.type === "tool_end" && event.data.name === "read_file",
      );
      assert.ok(
        JSON.stringify(evidence).includes("cross-task workspace evidence"),
      );
    } finally {
      await app.close();
      await new Promise((resolve) => model.close(resolve));
      assert.ok(
        resolve(dir).startsWith(resolve(tmpdir()) + "\\") ||
          resolve(dir).startsWith(resolve(tmpdir()) + "/"),
      );
      await rm(dir, { recursive: true, force: true });
    }
  },
);
