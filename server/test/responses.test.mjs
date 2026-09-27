import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";

test(
  "Responses protocol uses native Pi streams, tool results and persisted conversations",
  { timeout: 60000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "zelos-responses-"));
    const key = "responses-fixture-key",
      header = "responses-fixture-header";
    const seen = [];
    let failing = false;
    const remote = createServer(async (req, res) => {
      let raw = "";
      for await (const part of req) raw += part;
      const input = JSON.parse(raw);
      seen.push({
        path: req.url,
        input,
        authorization: req.headers.authorization,
        header: req.headers["x-gateway-key"],
      });
      if (failing) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({ error: { message: `Rejected ${key} ${header}` } }),
        );
        return;
      }
      const calls = input.input.filter((item) => item.type === "function_call");
      let name,
        args,
        text = "OK";
      if (input.tools?.length) {
        if (!calls.some((c) => c.name === "write_file")) {
          name = "write_file";
          args = {
            path: "responses-proof.txt",
            content: "Responses verified: 590",
          };
        } else if (!calls.some((c) => c.name === "read_file")) {
          name = "read_file";
          args = { path: "responses-proof.txt" };
        } else if (!calls.some((c) => c.name === "finish_task")) {
          name = "finish_task";
          args = {
            outcome: "completed",
            summary: "File verified",
            checks: [
              {
                label: "Readback",
                passed: true,
                evidence: "read_file returned Responses verified: 590",
              },
            ],
          };
        } else
          text =
            input.input.filter((item) => item.role === "user").length > 1
              ? "Follow-up preserved: 590"
              : "Responses verified: 590";
      }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      let sequence = 0;
      const emit = (event) =>
        res.write(
          `event: ${event.type}\ndata: ${JSON.stringify({ ...event, sequence_number: sequence++ })}\n\n`,
        );
      const id = "resp_" + randomUUID().replaceAll("-", "");
      emit({
        type: "response.created",
        response: { id, object: "response", status: "in_progress", output: [] },
      });
      const item = name
        ? {
            id: "fc_" + randomUUID().replaceAll("-", ""),
            type: "function_call",
            call_id: "call_" + randomUUID().replaceAll("-", ""),
            name,
            arguments: "",
            status: "in_progress",
          }
        : {
            id: "msg_" + randomUUID().replaceAll("-", ""),
            type: "message",
            role: "assistant",
            content: [],
            status: "in_progress",
          };
      emit({ type: "response.output_item.added", output_index: 0, item });
      if (name) {
        const json = JSON.stringify(args),
          middle = Math.floor(json.length / 2);
        for (const delta of [json.slice(0, middle), json.slice(middle)])
          emit({
            type: "response.function_call_arguments.delta",
            item_id: item.id,
            output_index: 0,
            delta,
          });
        item.arguments = json;
        emit({
          type: "response.function_call_arguments.done",
          item_id: item.id,
          output_index: 0,
          arguments: json,
        });
      } else {
        emit({
          type: "response.content_part.added",
          item_id: item.id,
          output_index: 0,
          content_index: 0,
          part: { type: "output_text", text: "", annotations: [] },
        });
        for (const delta of [text.slice(0, 2), text.slice(2)])
          emit({
            type: "response.output_text.delta",
            item_id: item.id,
            output_index: 0,
            content_index: 0,
            delta,
          });
        item.content = [{ type: "output_text", text, annotations: [] }];
        emit({
          type: "response.output_text.done",
          item_id: item.id,
          output_index: 0,
          content_index: 0,
          text,
        });
      }
      item.status = "completed";
      emit({ type: "response.output_item.done", output_index: 0, item });
      emit({
        type: "response.completed",
        response: {
          id,
          object: "response",
          status: "completed",
          model: input.model,
          output: [item],
          usage: {
            input_tokens: 80,
            output_tokens: 12,
            total_tokens: 92,
            input_tokens_details: { cached_tokens: 10 },
            output_tokens_details: { reasoning_tokens: 0 },
          },
        },
      });
      res.end();
    });
    await new Promise((resolve) => remote.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${remote.address().port}/v1`;
    Object.assign(process.env, {
      DATA_DIR: dir,
      DATABASE_URL: "",
      NODE_ENV: "test",
      ALLOW_REGISTRATION: "true",
      AGENT_PROVIDER: "openai-responses",
      AGENT_MODEL: "responses-fixture",
      AGENT_BASE_URL: baseUrl,
      AGENT_API_KEY: key,
      AGENT_HEADERS_JSON: "{}",
    });
    const { createApp } = await import("../dist/app.js"),
      { Database } = await import("../dist/database.js");
    const app = await createApp(true),
      server = app.getHttpAdapter().getInstance();
    let cookie = "",
      taskId;
    const api = (method, path, payload) =>
      server.inject({
        method,
        url: "/api" + path,
        payload,
        headers: { cookie },
      });
    const wait = async () => {
      for (let i = 0; i < 500; i++) {
        const task = (await api("GET", "/tasks/" + taskId)).json();
        if (!["queued", "running"].includes(task.status)) return task;
        await delay(25);
      }
      throw Error("Task timed out");
    };
    try {
      const user = await api("POST", "/auth/register", {
        email: "responses@test.example",
        password: "Responses-test-only-2026",
        name: "Responses QA",
      });
      assert.equal(user.statusCode, 201);
      cookie = user.cookies.map((c) => c.name + "=" + c.value).join("; ");
      await t.test(
        "environment defaults, saved settings and connection tests use /responses",
        async () => {
          const defaults = (await api("GET", "/models")).json();
          assert.equal(defaults.provider, "openai-responses");
          const saved = await api("POST", "/models", {
            provider: "openai-responses",
            model: "responses-fixture",
            baseUrl,
            apiKey: key,
            headers: { "X-Gateway-Key": header },
          });
          assert.equal(saved.statusCode, 201, saved.body);
          assert.ok(!saved.body.includes(key));
          assert.equal(saved.json().provider, "openai-responses");
          const connected = await api("POST", "/models/test");
          assert.equal(connected.statusCode, 201, connected.body);
          assert.equal(connected.json().ok, true);
          assert.equal(seen[0].input.max_output_tokens, 1024);
          assert.equal(seen[0].path, "/v1/responses");
          const row = await app
            .get(Database)
            .one("SELECT api_key FROM models WHERE user_id=$1", [
              user.json().id,
            ]);
          assert.notEqual(row.api_key, key);
        },
      );
      await t.test(
        "tool arguments stream, file readback and follow-up preserve function call IDs",
        async () => {
          await api("PATCH", "/settings", {
            memorySuggestions: false,
            agent: { retries: 0, maxTurns: 10, maxTools: 10, maxTokens: 10000 },
          });
          const created = await api("POST", "/tasks", {
            prompt: "Write and verify 590.",
            idempotencyKey: randomUUID(),
          });
          assert.equal(created.statusCode, 201, created.body);
          taskId = created.json().id;
          const task = await wait();
          assert.equal(task.status, "completed", task.error);
          assert.match(task.output, /590/);
          for (const name of ["write_file", "read_file", "finish_task"])
            assert.ok(
              task.events.some(
                (e) =>
                  e.type === "tool_end" &&
                  e.data.name === name &&
                  !e.data.error,
              ),
              name,
            );
          assert.ok(task.events.some((e) => e.type === "delta"));
          assert.ok(task.agent_state.tokens > 0);
          assert.ok(task.files.some((f) => f.name === "responses-proof.txt"));
          const follow = await api("POST", "/tasks/" + taskId + "/messages", {
            prompt: "What total did you verify?",
          });
          assert.equal(follow.statusCode, 201, follow.body);
          const continued = await wait();
          assert.equal(continued.status, "completed", continued.error);
          assert.match(continued.output, /Follow-up preserved: 590/);
          for (const request of seen) {
            assert.equal(request.path, "/v1/responses");
            assert.equal(request.authorization, `Bearer ${key}`);
            assert.equal(request.header, header);
            assert.equal(request.input.stream, true);
            assert.equal(request.input.store, false);
            for (const result of request.input.input.filter(
              (i) => i.type === "function_call_output",
            ))
              assert.ok(
                request.input.input.some(
                  (i) =>
                    i.type === "function_call" && i.call_id === result.call_id,
                ),
              );
          }
          assert.ok(
            seen.some((r) =>
              r.input.input.some(
                (i) =>
                  i.type === "function_call_output" && i.output.includes("590"),
              ),
            ),
          );
        },
      );
      await t.test(
        "provider failures reach task status with credentials redacted",
        async () => {
          failing = true;
          const created = await api("POST", "/tasks", {
            prompt: "Failure check",
            idempotencyKey: randomUUID(),
          });
          taskId = created.json().id;
          const task = await wait();
          assert.equal(task.status, "failed");
          assert.match(task.error, /Rejected/);
          assert.ok(!JSON.stringify(task).includes(key));
          assert.ok(!JSON.stringify(task).includes(header));
        },
      );
    } finally {
      remote.closeAllConnections();
      await app.close();
      await new Promise((resolve) => remote.close(resolve));
      await rm(dir, { recursive: true, force: true });
    }
  },
);
