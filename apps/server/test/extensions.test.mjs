import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createCanvas } from "@napi-rs/canvas";
test(
  "extension services: encrypted settings, SSRF, real OCR/PDF, media protocol and jobs",
  { timeout: 120000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "zelos-extensions-"));
    Object.assign(process.env, {
      DATA_DIR: dir,
      DATABASE_URL: "",
      NODE_ENV: "test",
      ALLOW_REGISTRATION: "true",
      ZELOS_TEST_ALLOW_LOOPBACK: "true",
      AGENT_MODEL: "",
      AGENT_API_KEY: "",
    });
    const canvas = createCanvas(900, 180),
      ctx = canvas.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 900, 180);
    ctx.fillStyle = "black";
    ctx.font = "48px Arial";
    ctx.fillText("ZELOS DOCUMENT 2026", 30, 100);
    const png = canvas.toBuffer("image/png");
    const requests = [];
    const remote = createServer(async (req, res) => {
      let body = Buffer.alloc(0);
      for await (const chunk of req) body = Buffer.concat([body, chunk]);
      requests.push({ url: req.url, headers: req.headers, body });
      const json = (value) => {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(value));
      };
      if (req.url === "/search")
        return json({
          results: [
            {
              title: "Zelos docs",
              url: "https://example.com/docs",
              content: "Source text",
            },
          ],
        });
      if (req.url === "/article") {
        res.setHeader("Content-Type", "text/html");
        return res.end(
          "<html><head><title>Reference</title></head><body><article><h1>Research evidence</h1><p>" +
            "Readable documentation content. ".repeat(30) +
            "</p><script>secretScript()</script></article></body></html>",
        );
      }
      if (req.url === "/v1/images/generations")
        return json({ data: [{ b64_json: png.toString("base64") }] });
      if (req.url === "/v1/audio/speech") {
        res.setHeader("Content-Type", "audio/mpeg");
        return res.end(Buffer.from("ID3-fixture-audio"));
      }
      if (req.url === "/v1/audio/transcriptions")
        return json({ text: "Recorded fixture text" });
      if (req.url === "/v1/videos" && req.method === "POST")
        return json({ id: "video_fixture", status: "queued" });
      if (req.url === "/v1/videos/video_fixture")
        return json({ status: "completed", progress: 100 });
      if (req.url === "/v1/videos/video_fixture/content") {
        res.setHeader("Content-Type", "video/mp4");
        return res.end(
          Buffer.concat([
            Buffer.from([0, 0, 0, 24]),
            Buffer.from("ftypmp42-fixture-video"),
          ]),
        );
      }
      res.statusCode = 404;
      res.end();
    });
    await new Promise((resolve) => remote.listen(0, "127.0.0.1", resolve));
    const base = "http://127.0.0.1:" + remote.address().port;
    const { createApp } = await import("../dist/app.js"),
      { Database } = await import("../dist/database.js"),
      { FilesService } = await import("../dist/files.js"),
      { OcrService } = await import("../dist/ocr.js"),
      { publicAddress, remoteRequest } = await import("../dist/http.js");
    const app = await createApp(true),
      server = app.getHttpAdapter().getInstance();
    const call = async (method, path, body, cookie) => {
      const response = await server.inject({
        method,
        url: "/api" + path,
        payload: body,
        headers: cookie ? { cookie } : {},
      });
      return {
        status: response.statusCode,
        data: response.json(),
        cookie: response.cookies.map((c) => c.name + "=" + c.value).join("; "),
      };
    };
    const a = await call("POST", "/auth/register", {
        email: "a@extension.test",
        password: "Extension-test-2026",
        name: "A",
      }),
      b = await call("POST", "/auth/register", {
        email: "b@extension.test",
        password: "Extension-test-2026",
        name: "B",
      });
    const job = async (kind, request) => {
      const start = await call("POST", "/jobs", { kind, request }, a.cookie);
      assert.equal(start.status, 201, JSON.stringify(start.data));
      for (let i = 0; i < 300; i++) {
        const current = await call(
          "GET",
          "/jobs/" + start.data.id,
          undefined,
          a.cookie,
        );
        if (!["running", "queued"].includes(current.data.status)) {
          assert.equal(
            current.data.status,
            "completed",
            JSON.stringify(current.data),
          );
          return current.data;
        }
        await delay(100);
      }
      throw Error("job timeout");
    };
    try {
      await t.test(
        "settings are encrypted and never exposed across users",
        async () => {
          const config = await call(
            "POST",
            "/services",
            {
              name: "Search",
              kind: "search",
              baseUrl: base,
              apiKey: "fixture-search-key",
            },
            a.cookie,
          );
          assert.equal(config.status, 201);
          assert.equal(config.data.has_secret, true);
          assert.ok(
            !JSON.stringify(config.data).includes("fixture-search-key"),
          );
          const stored = await app
            .get(Database)
            .one("SELECT secret FROM service_configs WHERE id=$1", [
              config.data.id,
            ]);
          assert.notEqual(stored.secret, "fixture-search-key");
          assert.equal(
            (
              await call(
                "PATCH",
                "/services/" + config.data.id,
                { name: "steal", kind: "search", baseUrl: base },
                b.cookie,
              )
            ).status,
            404,
          );
          assert.equal(
            (await call("GET", "/services", undefined, b.cookie)).data.length,
            0,
          );
        },
      );
      await t.test(
        "public networking blocks internal destinations and extracts source text",
        async () => {
          for (const ip of [
            "127.0.0.1",
            "10.0.0.1",
            "169.254.169.254",
            "::1",
            "::ffff:127.0.0.1",
            "fc00::1",
            "224.0.0.1",
          ])
            assert.equal(publicAddress(ip), false, ip);
          assert.equal(publicAddress("1.1.1.1"), true);
          await assert.rejects(
            remoteRequest("http://169.254.169.254/"),
            /禁止访问/,
          );
          const found = await call(
            "POST",
            "/web/search",
            { query: "Zelos" },
            a.cookie,
          );
          assert.equal(found.status, 201);
          assert.match(JSON.stringify(found.data), /example.com/);
          const article = await call(
            "POST",
            "/web/read",
            { url: base + "/article" },
            a.cookie,
          );
          assert.equal(article.status, 201);
          assert.ok(!JSON.stringify(article.data).includes("secretScript"));
        },
      );
      await t.test(
        "real Chinese PDF persists as a downloadable artifact",
        async () => {
          const output = await job("pdf", {
            title: "中文验收报告",
            prompt: "Zelos 中文 PDF 内容，2026 年。",
            idempotencyKey: "pdf-idempotency",
          });
          const duplicate = await call(
            "POST",
            "/jobs",
            {
              kind: "pdf",
              request: {
                title: "中文验收报告",
                prompt: "Zelos 中文 PDF 内容，2026 年。",
                idempotencyKey: "pdf-idempotency",
              },
            },
            a.cookie,
          );
          assert.equal(duplicate.data.id, output.id);
          const id = output.result.files[0].id;
          const content = await call(
            "GET",
            "/files/" + id + "/content",
            undefined,
            a.cookie,
          );
          assert.match(content.data.content, /中文验收报告/);
          assert.equal(
            content.data.totalPages,
            1,
            "PDF footer must stay on the same page",
          );
          assert.equal(
            (await call("GET", "/jobs/" + output.id, undefined, b.cookie))
              .status,
            404,
          );
          const download = await server.inject({
            method: "GET",
            url: "/api/files/" + id + "/download",
            headers: { cookie: a.cookie },
          });
          assert.equal(download.rawPayload.subarray(0, 5).toString(), "%PDF-");
        },
      );
      await t.test(
        "local OCR recognizes a real raster without language downloads",
        async () => {
          const file = await app
            .get(FilesService)
            .put(a.data.id, "scan.png", png);
          const output = await job("ocr", { fileId: file.id, language: "eng" });
          assert.match(output.result.text, /ZELOS DOCUMENT 2026/i);
          const large = Buffer.from(png);
          large.writeUInt32BE(50000, 16);
          large.writeUInt32BE(50000, 20);
          const oversized = await app
            .get(FilesService)
            .put(a.data.id, "oversized.png", large);
          const { OcrService } = await import("../dist/ocr.js");
          const record = await app
            .get(FilesService)
            .get(a.data.id, oversized.id);
          await assert.rejects(
            app.get(OcrService).read(record.path, record.name, "eng"),
            /1200 万像素/,
          );
        },
      );
      await t.test(
        "media adapters use real HTTP protocols and durable jobs",
        async () => {
          for (const kind of ["image", "speech", "transcription", "video"]) {
            await call(
              "POST",
              "/services",
              {
                name: kind,
                kind,
                baseUrl: base + "/v1",
                apiKey: "fixture-media-key",
                model: "fixture-model",
              },
              a.cookie,
            );
            const file =
              kind === "transcription"
                ? await app
                    .get(FilesService)
                    .put(a.data.id, "audio.wav", Buffer.from("fixture"))
                : null;
            const output = await job(kind, {
              prompt: "Fixture",
              fileId: file?.id,
            });
            assert.equal(output.result.files.length, 1);
            if (kind === "transcription")
              assert.equal(output.result.text, "Recorded fixture text");
          }
          const imageRequest = requests.find(
            (r) => r.url === "/v1/images/generations",
          );
          assert.equal(
            imageRequest.headers.authorization,
            "Bearer fixture-media-key",
          );
          assert.equal(JSON.parse(imageRequest.body).model, "fixture-model");
          const transcribe = requests.find(
            (r) => r.url === "/v1/audio/transcriptions",
          );
          assert.match(
            transcribe.headers["content-type"],
            /multipart\/form-data/,
          );
          assert.match(transcribe.body.toString(), /filename="audio.wav"/);
        },
      );
    } finally {
      await app.close();
      await new Promise((resolve) => remote.close(resolve));
      await rm(dir, { recursive: true, force: true });
    }
  },
);
