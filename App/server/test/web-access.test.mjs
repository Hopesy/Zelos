import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
// Exercise the launcher path as well as the packaged path: their child processes
// start from private directories, where a relative --import tsx cannot resolve.
const sourceMode = process.env.ZELOS_TEST_SOURCE_WEB === 'true';
if (sourceMode) (await import('tsx/esm/api')).register();
const { WebToolsService } = await import(sourceMode ? '../src/web-tools.ts' : '../dist/web-tools.js');

const text = result => result.content.filter(c => c.type === "text").map(c => c.text).join("\n");
const responseId = result => {
  const match = text(result).match(/responseId:\s*"([A-Za-z0-9_-]+)"/);
  assert.ok(match, text(result).slice(-1000));
  return match[1];
};

test(`${sourceMode ? 'source' : 'packaged'} pi-web-access: real MCP, sources, paging, isolation and cancellation`, { timeout: 60000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), "zelos-web-access-"));
  Object.assign(process.env, { NODE_ENV: "test", ZELOS_TEST_ALLOW_LOOPBACK: "true" });
  // Ambient keys must never select a provider or replace account credentials.
  const oldKey = process.env.TAVILY_API_KEY;
  process.env.TAVILY_API_KEY = "ambient-key-must-not-be-used";
  const calls = [];
  let slowStarted;
  const slow = new Promise(resolve => { slowStarted = resolve; });
  const remote = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    calls.push({ path: req.url, authorization: req.headers.authorization, body: body ? JSON.parse(body) : null });
    if (req.url === "/search") {
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ results: [{ title: "Fixture sources", url: "https://example.com/research", content: "Verified source. fixture-owner-a-key" }] }));
    }
    if (req.url === "/slow") { slowStarted(); return; }
    if (req.url === "/redirect") { res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data" }); return res.end(); }
    if (req.url === "/short") {
      res.setHeader("Content-Type", "text/html");
      return res.end("<html><body><p>A very short page.</p></body></html>");
    }
    if (req.url === "/article") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.end("<html><head><title>Long reference</title></head><body><article><h1>Primary evidence</h1>" +
        Array.from({ length: 450 }, (_, i) => `<p>Paragraph ${i}: This is meaningful reference documentation for source extraction, pagination and reading. <a href='https://example.com/source'>Original source</a>.</p>`).join("") +
        "<p>ZELOS_TAIL_EVIDENCE: content beyond the initial response remains readable.</p><script>secretScriptShouldNeverAppear()</script></article></body></html>");
    }
    res.writeHead(404); res.end();
  });
  await new Promise(resolve => remote.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${remote.address().port}`;
  const configs = new Map(["owner-a", "owner-b"].map(owner => [owner, { id: owner, kind: "search", enabled: true, updated: new Date(), base_url: base, apiKey: `fixture-${owner}-key` }]));
  const services = {
    async list(owner) { return configs.has(owner) ? [configs.get(owner)] : []; },
    async get(owner, id) { assert.equal(owner, id); return configs.get(owner); },
  };
  const web = new WebToolsService(services, { dataDir: directory });
  const invoke = (owner, scope, name, args, signal) => web.tools(owner, scope).find(tool => tool.name === name).execute("fixture-call", args, signal);
  try {
    await t.test("third-party search receives filters and only account credentials", async () => {
      const result = await invoke("owner-a", "task-a", "web_search", { queries: ["Zelos", "Pi"], numResults: 3, recencyFilter: "month", domainFilter: ["example.com"] });
      assert.ok(!result.isError, text(result));
      assert.match(text(result), /https:\/\/example.com\/research/);
      assert.doesNotMatch(text(result), /fixture-owner-a-key|ambient-key/);
      const requests = calls.filter(call => call.path === "/search");
      assert.equal(requests.length, 2);
      for (const request of requests) {
        assert.equal(request.authorization, "Bearer fixture-owner-a-key");
        assert.equal(request.body.max_results, 3);
        assert.equal(request.body.time_range, "month");
        assert.deepEqual(request.body.include_domains, ["example.com"]);
      }
      const stored = await invoke("owner-a", "task-a", "get_search_content", { responseId: responseId(result), queryIndex: 1 });
      assert.ok(!stored.isError, text(stored));
      assert.match(text(stored), /example.com/);
    });
    await t.test("long Markdown is paged and searchable, with account and task isolation", async () => {
      const result = await invoke("owner-a", "task-a", "fetch_content", { url: base + "/article" });
      assert.ok(!result.isError, text(result));
      assert.match(text(result), /Primary evidence/);
      assert.match(text(result), /\[Original source\]\(https:\/\/example.com\/source\)/);
      assert.doesNotMatch(text(result), /secretScriptShouldNeverAppear|ZELOS_TAIL_EVIDENCE/);
      const id = responseId(result);
      const offset = Number(text(result).match(/offset:\s*(\d+)/)[1]);
      const page = await invoke("owner-a", "task-a", "get_search_content", { responseId: id, offset, limit: 2000 });
      assert.ok(!page.isError, text(page));
      assert.match(text(page), new RegExp(`Showing chars ${offset}-`));
      const found = await invoke("owner-a", "task-a", "get_search_content", { responseId: id, findText: "content beyond the initial response remains readable" });
      assert.ok(!found.isError, text(found));
      assert.match(text(found), /content beyond the initial response remains readable/);
      for (const [owner, scope] of [["owner-a", "task-b"], ["owner-b", "task-a"]]) {
        const isolated = await invoke(owner, scope, "get_search_content", { responseId: id });
        assert.equal(isolated.isError, true);
        assert.doesNotMatch(text(isolated), /Primary evidence|ZELOS_TAIL_EVIDENCE/);
      }
    });
    await t.test("page and provider SSRF, redirects and unexposed options stay blocked", async () => {
      for (const url of ["http://169.254.169.254/", "http://10.0.0.1/", base + "/redirect"]) {
        const result = await invoke("owner-a", "task-a", "fetch_content", { url });
        assert.equal(result.isError, true, text(result));
      }
      await assert.rejects(invoke("owner-a", "task-a", "fetch_content", { url: "file:///C:/Windows/win.ini" }), /HTTP/);
      await assert.rejects(invoke("owner-a", "task-a", "fetch_content", { url: base + "/article", proxy: "http://127.0.0.1" }), /不支持/);
      configs.set("owner-b", { ...configs.get("owner-b"), base_url: "http://169.254.169.254" });
      const failed = await invoke("owner-b", "task-a", "web_search", { query: "blocked" });
      assert.equal(failed.isError, true, text(failed));
      assert.doesNotMatch(text(failed), /fixture-owner-b-key/);
      const short = await invoke("owner-a", "task-a", "fetch_content", { url: base + "/short" });
      assert.equal(short.isError, true);
      assert.doesNotMatch(text(short), /web-search\.json|Fallback options|Sign into|TINYFISH_API_KEY/);
    });
    await t.test("missing search key does not prevent independent page reading", async () => {
      configs.set("owner-b", { ...configs.get("owner-b"), base_url: base, apiKey: "" });
      const result = await invoke("owner-b", "task-a", "fetch_content", { url: base + "/article" });
      assert.ok(!result.isError, text(result));
      await assert.rejects(invoke("owner-b", "task-a", "web_search", { query: "Zelos" }), /Tavily API Key/);
    });
    await t.test("cancellation closes the active child and the next call can start", async () => {
      const controller = new AbortController();
      const running = invoke("owner-a", "cancel", "fetch_content", { url: base + "/slow" }, controller.signal);
      const rejected = assert.rejects(running, /abort/i);
      await slow;
      controller.abort();
      await rejected;
      const fresh = await invoke("owner-a", "cancel", "web_search", { query: "after cancel" });
      assert.ok(!fresh.isError, text(fresh));
    });
  } finally {
    await web.onModuleDestroy();
    remote.closeAllConnections();
    await new Promise(resolve => remote.close(resolve));
    if (oldKey === undefined) delete process.env.TAVILY_API_KEY; else process.env.TAVILY_API_KEY = oldKey;
    assert.deepEqual(await readdir(join(directory, "mcp")), [], "private config/cache/process directories are cleaned");
    await rm(directory, { recursive: true, force: true });
  }
});
