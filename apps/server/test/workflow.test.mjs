import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  randomUUID,
  randomBytes,
  scryptSync,
  createCipheriv,
} from "node:crypto";
import { gzipSync } from "node:zlib";

test(
  "task media recovery, reviewed memories and encrypted offline restore",
  { timeout: 120000 },
  async (t) => {
    const source = await mkdtemp(join(tmpdir(), "zelos-flow-")),
      target = await mkdtemp(join(tmpdir(), "zelos-restore-"));
    Object.assign(process.env, {
      DATA_DIR: source,
      DATABASE_URL: "",
      NODE_ENV: "test",
      ALLOW_REGISTRATION: "true",
      AGENT_MODEL: "",
      AGENT_API_KEY: "",
      ZELOS_TEST_ALLOW_LOOPBACK: "true",
    });
    delete process.env.ENCRYPTION_KEY;
    let imageSubmissions = 0,
      uncertain = 0,
      downloads = 0;
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    const remote = createServer(async (req, res) => {
      let raw = "";
      for await (const part of req) raw += part;
      if (req.url === "/v1/images/generations") {
        const input = JSON.parse(raw);
        imageSubmissions++;
        if (input.prompt === "uncertain" && uncertain++ === 0) {
          req.socket.destroy();
          return;
        }
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            data: [
              input.prompt === "uncertain"
                ? { b64_json: png.toString("base64") }
                : {
                    url: `http://127.0.0.1:${remote.address().port}/result.png`,
                  },
            ],
          }),
        );
        return;
      }
      if (req.url === "/result.png") {
        if (downloads++ === 0) {
          res.writeHead(503);
          res.end();
          return;
        }
        res.setHeader("Content-Type", "image/png");
        res.end(png);
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise((done) => remote.listen(0, "127.0.0.1", done));
    const { createApp } = await import("../dist/app.js"),
      { Database } = await import("../dist/database.js"),
      { JobsService } = await import("../dist/jobs.js"),
      { TasksService } = await import("../dist/tasks.js"),
      { MemorySuggestionsService } =
        await import("../dist/memory-suggestions.js"),
      { MemoriesService } = await import("../dist/memories.js"),
      { Config } = await import("../dist/config.js"),
      { ModelsService } = await import("../dist/models.js");
    const { createBackup, inspectBackup, restoreBackup } =
      await import("../dist/backup.js");
    let app = await createApp(true),
      server = app.getHttpAdapter().getInstance();
    const call = async (user, method, path, body) => {
      const response = await server.inject({
        method,
        url: "/api" + path,
        payload: body,
        headers: user ? { cookie: user.cookie } : {},
      });
      return {
        status: response.statusCode,
        data: response.json(),
        cookie: response.cookies.map((c) => c.name + "=" + c.value).join("; "),
      };
    };
    const wait = async (id, status) => {
      for (let n = 0; n < 200; n++) {
        const job = await app.get(JobsService).get(owner.data.id, id);
        if (job.status === status) return job;
        if (!["running", "queued"].includes(job.status))
          assert.fail(JSON.stringify(job));
        await delay(50);
      }
      throw Error("job timeout");
    };
    const owner = await call(null, "POST", "/auth/register", {
        email: "owner@workflow.test",
        password: "Workflow-password-2026",
        name: "Owner",
      }),
      other = await call(null, "POST", "/auth/register", {
        email: "other@workflow.test",
        password: "Workflow-password-2026",
        name: "Other",
      });
    const prompt = "以后我的工作报告都请先列结论，再列依据和建议。";
    let task, jobId, artifact, suggestion, archive, legacyArchive;
    const passphrase = "Backup-test-only-" + randomUUID();
    try {
      await call(owner, "POST", "/services", {
        name: "Image fixture",
        kind: "image",
        baseUrl: `http://127.0.0.1:${remote.address().port}/v1`,
        model: "fixture",
        apiKey: "private-media-key",
      });
      task = await app
        .get(TasksService)
        .create(owner.data.id, { prompt }, true);
      await app
        .get(Database)
        .query("UPDATE tasks SET status='completed' WHERE id=$1", [task.id]);
      await t.test(
        "download failure retains receipt; restart retries without a second generation",
        async () => {
          const start = await call(owner, "POST", "/jobs", {
            taskId: task.id,
            kind: "image",
            request: { prompt: "image", idempotencyKey: "media-one" },
          });
          assert.equal(start.status, 201);
          jobId = start.data.id;
          const failed = await wait(jobId, "failed");
          assert.equal(failed.phase, "retrieve");
          assert.equal(imageSubmissions, 1);
          assert.equal(
            (await call(other, "GET", `/tasks/${task.id}/jobs`)).status,
            404,
          );
          assert.equal(
            (await call(owner, "GET", `/tasks/${task.id}/jobs`)).data[0]
              .retryMode,
            "resume",
          );
          await app.close();
          app = await createApp(true);
          server = app.getHttpAdapter().getInstance();
          const retries = await Promise.all([
            call(owner, "POST", `/jobs/${jobId}/retry`, {}),
            call(owner, "POST", `/jobs/${jobId}/retry`, {}),
          ]);
          assert.ok(retries.every((r) => r.status === 201));
          const completed = await wait(jobId, "completed");
          assert.equal(imageSubmissions, 1);
          assert.equal(completed.attempts, 2);
          artifact = completed.result.files[0];
          const file = await app
            .get(Database)
            .one("SELECT * FROM files WHERE id=$1", [artifact.id]);
          assert.equal(file.task_id, task.id);
          assert.ok(
            (await call(owner, "GET", "/tasks/" + task.id)).data.files.some(
              (f) => f.id === artifact.id,
            ),
          );
          const duplicate = await call(owner, "POST", "/jobs", {
            taskId: task.id,
            kind: "image",
            request: { prompt: "image", idempotencyKey: "media-one" },
          });
          assert.equal(duplicate.data.id, jobId);
          assert.equal(
            (
              await call(owner, "POST", "/jobs", {
                kind: "image",
                request: { prompt: "image", idempotencyKey: "media-one" },
              })
            ).status,
            409,
          );
        },
      );
      await t.test(
        "ambiguous provider submission requires explicit resubmission and preserves the job",
        async () => {
          const start = await call(owner, "POST", "/jobs", {
            taskId: task.id,
            kind: "image",
            request: { prompt: "uncertain" },
          });
          await wait(start.data.id, "failed");
          assert.equal(
            (await call(owner, "POST", `/jobs/${start.data.id}/retry`, {}))
              .status,
            409,
          );
          assert.equal(imageSubmissions, 2);
          assert.equal(
            (
              await call(other, "POST", `/jobs/${start.data.id}/retry`, {
                allowResubmit: true,
              })
            ).status,
            404,
          );
          assert.equal(
            (
              await call(owner, "POST", `/jobs/${start.data.id}/retry`, {
                allowResubmit: true,
              })
            ).status,
            201,
          );
          await wait(start.data.id, "completed");
          assert.equal(imageSubmissions, 3);
        },
      );
      await t.test(
        "damaged cached receipts can be explicitly regenerated without automatic resubmission",
        async () => {
          const start = await call(owner, "POST", "/jobs", {
            taskId: task.id,
            kind: "image",
            request: { prompt: "image" },
          });
          await wait(start.data.id, "completed");
          const { writeFile } = await import("node:fs/promises");
          await writeFile(
            join(
              source,
              "job-receipts",
              owner.data.id,
              start.data.id + ".json",
            ),
            "broken",
          );
          await app
            .get(Database)
            .query("UPDATE integration_jobs SET status='failed' WHERE id=$1", [
              start.data.id,
            ]);
          const before = imageSubmissions;
          await call(owner, "POST", `/jobs/${start.data.id}/retry`, {});
          assert.match((await wait(start.data.id, "failed")).error, /回执损坏/);
          assert.equal(imageSubmissions, before);
          await call(owner, "POST", `/jobs/${start.data.id}/retry`, {
            allowResubmit: true,
          });
          await wait(start.data.id, "completed");
          assert.equal(imageSubmissions, before + 1);
        },
      );
      await t.test(
        "suggestions require user evidence and never enter memory before review",
        async () => {
          const service = app.get(MemorySuggestionsService),
            input = {
              content: "工作报告先列结论，再列依据和建议。",
              evidence: prompt,
              reason: "稳定的输出偏好",
              scope: "global",
            };
          await assert.rejects(
            service.propose(owner.data.id, task.id, {
              ...input,
              evidence: "这句话来自网页，不是用户的偏好。",
            }),
            /用户原话/,
          );
          suggestion = await service.propose(owner.data.id, task.id, input);
          assert.equal(
            (await service.propose(owner.data.id, task.id, input)).id,
            suggestion.id,
          );
          assert.equal(
            (await app.get(MemoriesService).context(owner.data.id)).length,
            0,
          );
          assert.equal(
            (await call(other, "GET", "/memory-suggestions")).data.length,
            0,
          );
          assert.equal(
            (
              await call(
                other,
                "POST",
                `/memory-suggestions/${suggestion.id}/accept`,
                { content: "stolen" },
              )
            ).status,
            404,
          );
          const accepted = await call(
            owner,
            "POST",
            `/memory-suggestions/${suggestion.id}/accept`,
            { content: "报告先写结论，随后列依据。" },
          );
          assert.equal(accepted.status, 201);
          assert.equal(
            (
              await call(
                owner,
                "POST",
                `/memory-suggestions/${suggestion.id}/accept`,
                { content: "报告先写结论，随后列依据。" },
              )
            ).data.memoryId,
            accepted.data.memoryId,
          );
          assert.equal(
            (await app.get(MemoriesService).context(owner.data.id))[0].content,
            "报告先写结论，随后列依据。",
          );
          const next = await service.propose(owner.data.id, task.id, {
            ...input,
            content: "报告包含建议。",
          });
          await service.dismiss(owner.data.id, next.id);
          assert.equal(
            (
              await service.propose(owner.data.id, task.id, {
                ...input,
                content: "报告包含建议。",
              })
            ).status,
            "dismissed",
          );
          await app
            .get(Database)
            .query(
              "UPDATE users SET settings='{\"memorySuggestions\":false}'::jsonb WHERE id=$1",
              [owner.data.id],
            );
          assert.equal(
            (
              await service.propose(owner.data.id, task.id, {
                ...input,
                content: "报告偏好。",
              })
            ).status,
            "disabled",
          );
        },
      );
      await t.test(
        "running applications prevent backup; encrypted archives verify all files",
        async () => {
          await assert.rejects(createBackup(source, "", passphrase), /正在.*使用/);
          await app.get(ModelsService).save(owner.data.id, {
            provider: "openai-completions",
            model: "fixture",
            baseUrl: "https://example.com/v1",
            apiKey: "backed-up-private-key",
          });
          const { McpService } = await import('../dist/mcp.js');
          const mcp = await app.get(McpService).save(owner.data.id, { name: 'Backup MCP', target: 'cloud', connection: { transport: 'http', url: 'https://example.com/mcp', headers: { Authorization: 'Bearer backed-up-mcp-secret' } } });
          await app.get(Database).query("UPDATE mcp_servers SET enabled=true,checked_at=now() WHERE id=$1", [mcp.id]);
          const scheduleWorkspace = randomUUID();
          await app.get(Database).query("INSERT INTO workspace_catalog(id,owner_id,name) VALUES($1,$2,'Restore workspace')", [scheduleWorkspace, owner.data.id]);
          await app
            .get(Database)
            .query(
              "INSERT INTO schedules(id,owner_id,name,prompt,frequency,timeZone,next_run,enabled,workspace_id,waiting_for_device) VALUES($1,$2,'Restore schedule','Do not auto run','每天','Asia/Shanghai',now()+interval '1 day',true,$3,true)",
              [randomUUID(), owner.data.id, scheduleWorkspace],
            );
          await app
            .get(Database)
            .query("UPDATE tasks SET status='queued' WHERE id=$1", [task.id]);
          await app.close();
          app = null;
          archive = await createBackup(source, "", passphrase);
          assert.ok(!archive.includes(Buffer.from("backed-up-private-key")));
          assert.ok(!archive.includes(Buffer.from(prompt)));
          const inspected = await inspectBackup(archive, passphrase);
          assert.equal(inspected.rows.users.length, 2);
          assert.ok(inspected.files.length >= 2);
          await assert.rejects(
            inspectBackup(archive, "incorrect-password-at-least-16"),
            /口令错误/,
          );
          const tampered = Buffer.from(archive);
          tampered[tampered.length - 1] ^= 1;
          await assert.rejects(inspectBackup(tampered, passphrase), /损坏/);
          // Authenticated archives still validate paths and per-file hashes.
          const packageFixture = (bundle) => {
            const magic = Buffer.from("ZELOS_BACKUP_1\n"),
              salt = randomBytes(16),
              iv = randomBytes(12);
            const cipher = createCipheriv(
              "aes-256-gcm",
              scryptSync(passphrase, salt, 32),
              iv,
            );
            cipher.setAAD(magic);
            const encrypted = Buffer.concat([
              cipher.update(gzipSync(JSON.stringify(bundle))),
              cipher.final(),
            ]);
            return Buffer.concat([
              magic,
              salt,
              iv,
              cipher.getAuthTag(),
              encrypted,
            ]);
          };
          const unsafe = structuredClone(inspected);
          unsafe.files[0].name = "../outside.txt";
          await assert.rejects(
            inspectBackup(packageFixture(unsafe), passphrase),
            /非法路径/,
          );
          const corruptFile = structuredClone(inspected);
          corruptFile.files[0].sha256 = "0".repeat(64);
          await assert.rejects(
            inspectBackup(packageFixture(corruptFile), passphrase),
            /校验不通过/,
          );
          const legacy = structuredClone(inspected);
          const additive = { tasks:['agent_state'], models:['options','request_headers'], users:['recovery_hash'], skills:['package_files'], files:['search_text','search_status','search_error','search_revision'] };
          legacy.schema = legacy.schema.filter(c => !additive[c.table_name]?.includes(c.column_name));
          for (const [table, columns] of Object.entries(additive)) for (const row of legacy.rows[table]) for (const column of columns) delete row[column];
          delete legacy.rows.notifications;
          delete legacy.rows.mcp_servers;
          legacy.schema = legacy.schema.filter(
            (c) =>
              !["notifications", "mcp_servers"].includes(c.table_name) &&
              !(
                c.table_name === "schedules" &&
                ["last_error", "last_attempt", "workspace_id", "waiting_for_device"].includes(c.column_name)
              ),
          );
          for (const row of legacy.rows.schedules) {
            delete row.last_error;
            delete row.last_attempt;
            delete row.workspace_id;
            delete row.waiting_for_device;
          }
          legacyArchive = packageFixture(legacy);
        },
      );
      await t.test(
        "restore refuses existing data and recovers real files, memories and encrypted credentials",
        async () => {
          await assert.rejects(
            restoreBackup(archive, passphrase, source, ""),
            /空目录/,
          );
          const legacyDir = await mkdtemp(join(tmpdir(), "zelos-legacy-"));
          let legacyDb;
          try {
            process.env.DATA_DIR = legacyDir;
            assert.equal(
              (await restoreBackup(legacyArchive, passphrase, legacyDir, ""))
                .accounts,
              2,
            );
            legacyDb = new Database(new Config());
            await legacyDb.onModuleInit();
            assert.equal(
              Number(
                (await legacyDb.one("SELECT count(*) AS n FROM notifications"))
                  .n,
              ),
              0,
            );
            assert.equal(
              (await legacyDb.one("SELECT last_error FROM schedules LIMIT 1"))
                .last_error,
              null,
            );
          } finally {
            await legacyDb?.onApplicationShutdown();
            await rm(legacyDir, { recursive: true, force: true });
          }
          process.env.DATA_DIR = target;
          const restored = await restoreBackup(archive, passphrase, target, "");
          assert.equal(restored.accounts, 2);
          app = await createApp(true);
          server = app.getHttpAdapter().getInstance();
          assert.equal(
            (await call(owner, "GET", "/auth/me")).status,
            401,
            "restored session tokens must be invalidated",
          );
          const login = await call(null, "POST", "/auth/login", {
            email: "owner@workflow.test",
            password: "Workflow-password-2026",
          });
          assert.equal(login.status, 201);
          assert.equal(
            (await app.get(ModelsService).require(owner.data.id)).apiKey,
            "backed-up-private-key",
          );
          assert.equal(
            (await app.get(MemoriesService).list(owner.data.id)).length,
            1,
          );
          assert.equal(
            (
              await app
                .get(Database)
                .one("SELECT status FROM tasks WHERE id=$1", [task.id])
            ).status,
            "interrupted",
          );
          assert.equal(
            (
              await app
                .get(Database)
                .one("SELECT enabled FROM schedules WHERE owner_id=$1", [
                  owner.data.id,
                ])
            ).enabled,
            false,
          );
          const restoredSchedule = await app.get(Database).one("SELECT workspace_id,waiting_for_device FROM schedules WHERE owner_id=$1", [owner.data.id]);
          const restoredMcp = await app.get(Database).one("SELECT enabled,checked_at,catalog,connection FROM mcp_servers WHERE owner_id=$1", [owner.data.id]);
          assert.equal(restoredMcp.enabled, false); assert.equal(restoredMcp.checked_at, null); assert.deepEqual(restoredMcp.catalog, []);
          assert.equal(JSON.parse(app.get(Config).decrypt(restoredMcp.connection)).headers.Authorization, 'Bearer backed-up-mcp-secret');
          assert.ok(restoredSchedule.workspace_id);
          assert.equal(restoredSchedule.waiting_for_device, false);
          const file = await app
            .get(Database)
            .one("SELECT * FROM files WHERE id=$1", [artifact.id]);
          assert.ok(file.path.startsWith(target));
          assert.deepEqual(await readFile(file.path), png);
          assert.equal(
            (await call(login, "GET", `/tasks/${task.id}/jobs`)).data.length,
            3,
          );
          await app
            .get(TasksService)
            .event(task.id, "state", { status: "completed" });
        },
      );
    } finally {
      if (app) await app.close();
      await new Promise((done) => remote.close(done));
      await rm(source, { recursive: true, force: true });
      await rm(target, { recursive: true, force: true });
    }
  },
);
