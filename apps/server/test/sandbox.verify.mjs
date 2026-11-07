import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { SandboxService } from "../dist/sandbox.js";
import { OfficeService } from "../dist/office.js";
const exec = promisify(execFile);
test(
  "real Docker sandbox: execution, isolation, conversion, browser and cancellation",
  { timeout: 180000 },
  async (t) => {
    const sandbox = new SandboxService();
    assert.equal(
      (await sandbox.status()).available,
      true,
      "Build runtime with npm run sandbox:build first",
    );
    try {
      await t.test(
        "Node executes without host filesystem or network and returns artifacts",
        async () => {
          const output = await sandbox.run({
            kind: "code",
            language: "javascript",
            code: "const fs=require('fs'),assert=require('assert/strict'),net=require('net');assert.equal(process.getuid(),1000);assert.deepEqual(fs.readdirSync('/app/data'),[]);assert.equal(process.env.DATABASE_URL,undefined);assert.equal(process.env.AGENT_API_KEY,undefined);assert.throws(()=>fs.writeFileSync('/outside.txt','no'));const socket=net.connect(443,'1.1.1.1');socket.setTimeout(1000);socket.once('connect',()=>{console.error('network allowed');process.exit(1)});const finish=()=>{socket.destroy();fs.writeFileSync('/work/evidence.txt','42');console.log('ISOLATED',6*7)};socket.once('error',finish);socket.once('timeout',finish);",
          });
          assert.equal(output.result.exitCode, 0, JSON.stringify(output));
          assert.match(output.result.stdout, /ISOLATED 42/);
          assert.equal(
            Buffer.from(
              output.files.find((f) => f.name === "evidence.txt").data,
              "base64",
            ).toString(),
            "42",
          );
        },
      );
      await t.test(
        "streams stdout before the process finishes",
        async () => {
          let completed = false;
          const progress = [];
          const output = await sandbox.run({kind:'code',language:'javascript',code:"console.log('first checkpoint');setTimeout(()=>console.log('finished'),1000)"}, undefined, value => { assert.equal(completed,false); progress.push(value); });
          completed = true;
          assert.ok(progress.some(p => p.stdout.includes('first checkpoint') && !p.stdout.includes('finished')));
          assert.match(output.result.stdout, /finished/);
        },
      );
      await t.test(
        "JavaScript, shell and immutable input protocol execute inside the container",
        async () => {
          for (const [language, code] of [
            ["javascript", "console.log(21*2)"],
            ["shell", "printf 42"],
          ]) {
            const output = await sandbox.run({ kind: "code", language, code });
            assert.equal(output.result.exitCode, 0);
            assert.match(output.result.stdout, /42/);
          }
          await assert.rejects(
            sandbox.run({
              kind: "code",
              language: "javascript",
              code: "console.log(1)",
              files: [{ name: "../escape", data: "" }],
            }),
            /Invalid path/,
          );
        },
      );
      await t.test("Caller-provided LibreOffice converts an actual DOCX to PDF", {skip:process.env.ZELOS_TEST_TOOL_RUNTIME!=='1'}, async () => {
        const bytes = await new OfficeService().generate("docx", {
          path: "document.docx",
          title: "Conversion sample",
          sections: [{ paragraphs: ["LibreOffice actual conversion"] }],
        });
        const output = await sandbox.run({
          kind: "convert",
          path: "input/document.docx",
          format: "pdf",
          files: [
            { name: "input/document.docx", data: bytes.toString("base64") },
          ],
        });
        assert.equal(output.result.exitCode, 0, JSON.stringify(output.result));
        const pdf = output.files.find((f) => f.name.endsWith(".pdf"));
        assert.ok(pdf, JSON.stringify(output));
        assert.equal(
          Buffer.from(pdf.data, "base64").subarray(0, 5).toString(),
          "%PDF-",
        );
      });
      await t.test(
        "Caller-provided Chromium returns a real PNG screenshot",
        {skip:process.env.ZELOS_TEST_TOOL_RUNTIME!=='1'},
        async () => {
          process.env.NODE_ENV = "test";
          process.env.ZELOS_TEST_ALLOW_LOOPBACK = "true";
          const server = createServer((req, res) => {
            res.setHeader("Content-Type", "text/html");
            res.end(
              "<html><head><title>Zelos browser test</title></head><body><h1>Browser evidence</h1><p>Read through broker</p></body></html>",
            );
          });
          await new Promise((resolve) =>
            server.listen(0, "127.0.0.1", resolve),
          );
          try {
            const output = await sandbox.run({
              kind: "browser",
              url: "http://127.0.0.1:" + server.address().port,
            });
            assert.equal(output.result.title, "Zelos browser test");
            assert.match(output.result.text, /Browser evidence/);
            assert.equal(
              Buffer.from(output.files[0].data, "base64")
                .subarray(1, 4)
                .toString(),
              "PNG",
            );
          } finally {
            await new Promise((resolve) => server.close(resolve));
            delete process.env.ZELOS_TEST_ALLOW_LOOPBACK;
          }
        },
      );
      await t.test(
        "abort removes the real running container before resolving",
        async () => {
          const controller = new AbortController();
          const work = sandbox.run(
            {
              kind: "code",
              language: "javascript",
              code: "setTimeout(()=>{},120000)",
            },
            controller.signal,
          );
          const rejection = assert.rejects(work, /取消/);
          while (!sandbox.active.size) await delay(20);
          const [name] = sandbox.active;
          await delay(1500);
          controller.abort();
          await rejection;
          const running = await exec(
            "docker",
            ["ps", "-aq", "--filter", "name=" + name],
            { windowsHide: true },
          );
          assert.equal(running.stdout.trim(), "");
        },
      );
    } finally {
      await sandbox.onApplicationShutdown();
    }
  },
);
