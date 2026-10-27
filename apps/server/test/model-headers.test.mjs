import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

test(
  "custom model headers remain encrypted, literal, endpoint-scoped and shared by connection/agent calls",
  { timeout: 120000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "zelos-model-headers-"));
    Object.assign(process.env, {
      DATA_DIR: dir,
      DATABASE_URL: "",
      NODE_ENV: "test",
      ALLOW_REGISTRATION: "true",
      AGENT_MODEL: "",
      AGENT_API_KEY: "",
      AGENT_HEADERS_JSON: "{}",
    });
    const secret = "test-header-secret-2026",
      key = "test-model-key-2026";
    const expected = {
      "x-gateway-key": secret,
      "user-agent": "Zelos/compatibility-test",
      "x-literal-dollar":
        "$ZELOS_TEST_HEADER_SECRET ${ZELOS_TEST_HEADER_SECRET}",
      "x-literal-command": "!echo should-stay-literal",
      authorization: "Bearer explicit-test-authorization",
    };
    process.env.ZELOS_TEST_HEADER_SECRET = "MUST_NOT_EXPAND";
    let requests = [],
      failing = false;
    const remote = createServer(async (req, res) => {
      let raw = "";
      for await (const part of req) raw += part;
      const input = JSON.parse(raw);
      requests.push({ headers: req.headers, input });
      if (failing) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: {
              message: `Rejected ${secret} ${key}`,
              type: "invalid_request_error",
            },
          }),
        );
        return;
      }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      for (const content of ["OK ", secret.slice(0, 8), secret.slice(8)])
        res.write(
          `data: ${JSON.stringify({ id: "headers", object: "chat.completion.chunk", created: 1, model: "fixture", choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }] })}\n\n`,
        );
      res.end(
        `data: ${JSON.stringify({ id: "headers", object: "chat.completion.chunk", created: 1, model: "fixture", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
      );
    });
    await new Promise((r) => remote.listen(0, "127.0.0.1", r));
    const baseUrl = `http://127.0.0.1:${remote.address().port}/v1`;
    const { createApp } = await import("../dist/app.js"),
      { Database } = await import("../dist/database.js"),
      { ModelsService } = await import("../dist/models.js");
    const app = await createApp(true),
      server = app.getHttpAdapter().getInstance();
    let cookie = "";
    const api = (method, url, payload) =>
      server.inject({
        method,
        url: "/api" + url,
        payload,
        headers: { cookie },
      });
    const config = {
      provider: "openai-completions",
      baseUrl,
      model: "fixture",
      apiKey: key,
      headers: expected,
    };
    const register = async (email) => {
      const r = await api("POST", "/auth/register", {
        email,
        password: "Headers-test-only-2026",
        name: "Headers",
      });
      assert.equal(r.statusCode, 201, r.body);
      cookie = r.cookies.map((c) => c.name + "=" + c.value).join("; ");
      return r.json();
    };
    try {
      const user = await register("headers@test.example");
      await t.test(
        "connection and real Pi agent send exact override values without env or shell expansion",
        async () => {
          const saved = await api("POST", "/models", config);
          assert.equal(saved.statusCode, 201, saved.body);
          assert.deepEqual(
            saved.json().headerNames.sort(),
            Object.keys(expected).sort(),
          );
          assert.ok(!saved.body.includes(secret));
          assert.equal(saved.json().headers, undefined);
          const row = await app
            .get(Database)
            .one("SELECT request_headers FROM models WHERE user_id=$1", [
              user.id,
            ]);
          assert.ok(
            row.request_headers && !row.request_headers.includes(secret),
          );
          const connected = await api("POST", "/models/test");
          assert.equal(connected.statusCode, 201, connected.body);
          const task = await api("POST", "/tasks", {
            prompt: "Reply OK",
            idempotencyKey: randomUUID(),
          });
          assert.equal(task.statusCode, 201, task.body);
          let done;
          for (let i = 0; i < 400; i++) {
            done = (await api("GET", "/tasks/" + task.json().id)).json();
            if (!["queued", "running"].includes(done.status)) break;
            await delay(25);
          }
          assert.equal(done.status, "completed", done.error);
          assert.ok(done.output.includes("[REDACTED]"));
          assert.ok(!JSON.stringify(done).includes(secret));
          assert.ok(requests.length >= 2);
          for (const request of requests)
            for (const [name, value] of Object.entries(expected))
              assert.equal(request.headers[name], value, name);
        },
      );
      await t.test("saved key reveal is owner-only, endpoint-scoped and never cached", async () => {
        const shared = await api('POST', '/models/cli-configuration');
        assert.equal(shared.statusCode, 201); assert.equal(shared.headers['cache-control'], 'no-store');
        assert.equal(shared.json().ownerId, user.id); assert.equal(shared.json().model.apiKey, key);
        assert.deepEqual(shared.json().model.headers, expected);
        const endpoint = { provider: config.provider, baseUrl };
        const response = await api("POST", "/models/key/reveal", endpoint);
        assert.equal(response.statusCode, 201, response.body);
        assert.deepEqual(response.json(), { apiKey: key });
        assert.equal(response.headers["cache-control"], "no-store");
        assert.ok(!(await api("GET", "/models")).body.includes(key));
        const row = await app.get(Database).one("SELECT api_key FROM models WHERE user_id=$1", [user.id]);
        assert.ok(!row.api_key.includes(key));
        for (const changed of [{ ...endpoint, baseUrl: baseUrl + "/other" }, { ...endpoint, provider: "openai-responses" }]) {
          const result = await api("POST", "/models/key/reveal", changed);
          assert.equal(result.statusCode, 409);
          assert.ok(!result.body.includes(key));
        }
        assert.equal((await api("POST", "/models/key/reveal", { ...endpoint, userId: user.id })).statusCode, 400);
        const ownerCookie = cookie;
        try {
          cookie = "";
          assert.equal((await api('POST', '/models/cli-configuration')).statusCode, 401);
          assert.equal((await api("POST", "/models/key/reveal", endpoint)).statusCode, 401);
          await register("no-model-key@test.example");
          const unconfigured = await api('POST', '/models/cli-configuration');
          assert.equal(unconfigured.statusCode, 400); assert.ok(!unconfigured.body.includes(key));
          assert.equal((await api("POST", "/models/key/reveal", endpoint)).statusCode, 404);
        } finally { cookie = ownerCookie; }
      });
      await t.test(
        "blank values preserve only existing same-endpoint headers; explicit removal and endpoint changes clear them",
        async () => {
          let r = await api("POST", "/models", {
            ...config,
            apiKey: "",
            headers: { "X-Gateway-Key": "" },
          });
          assert.equal(r.statusCode, 201, r.body);
          assert.deepEqual(
            { ...(await app.get(ModelsService).resolve(user.id)).headers },
            { "x-gateway-key": secret },
          );
          r = await api("POST", "/models", {
            ...config,
            baseUrl: baseUrl + "/other",
            headers: { "X-Gateway-Key": "" },
          });
          assert.equal(r.statusCode, 400);
          assert.ok(!r.body.includes(secret));
          r = await api("POST", "/models", {
            provider: config.provider,
            baseUrl: baseUrl + "/other",
            model: "fixture",
            apiKey: key,
          });
          assert.equal(r.statusCode, 201, r.body);
          assert.deepEqual(r.json().headerNames, []);
          r = await api("POST", "/models", { ...config, headers: {} });
          assert.equal(r.statusCode, 201);
          assert.deepEqual(r.json().headerNames, []);
        },
      );
      await t.test(
        "invalid transport headers, injection, duplicates and missing values are rejected without reflecting secrets",
        async () => {
          for (const headers of [
            { Host: "private" },
            { "x-key": "line\r\ninjection" },
            { "x-key": secret, "X-Key": secret },
            { "x-new": "" },
            { "proxy-authorization": secret },
            { "x-key": "a".repeat(4097) },
          ]) {
            const r = await api("POST", "/models", { ...config, headers });
            assert.equal(r.statusCode, 400, r.body);
            assert.ok(!r.body.includes(secret));
          }
        },
      );
      await t.test(
        "provider errors redact custom headers in connection results and durable task errors",
        async () => {
          await register("headers-failure@test.example");
          await api("POST", "/models", config);
          failing = true;
          const result = await api("POST", "/models/test");
          assert.equal(result.statusCode, 400, result.body);
          assert.ok(result.body.includes("[REDACTED]"));
          assert.ok(!result.body.includes(secret));
          assert.ok(!result.body.includes(key));
          const task = (
            await api("POST", "/tasks", {
              prompt: "Reply OK",
              idempotencyKey: randomUUID(),
            })
          ).json();
          let done;
          for (let i = 0; i < 400; i++) {
            done = (await api("GET", "/tasks/" + task.id)).json();
            if (!["queued", "running"].includes(done.status)) break;
            await delay(25);
          }
          assert.equal(done.status, "failed", JSON.stringify(done));
          assert.ok(!JSON.stringify(done).includes(secret));
          assert.ok(!JSON.stringify(done).includes(key));
        },
      );
    } finally {
      await app.close();
      remote.closeAllConnections();
      await new Promise((r) => remote.close(r));
      await rm(dir, { recursive: true, force: true });
      delete process.env.ZELOS_TEST_HEADER_SECRET;
    }
  },
);
