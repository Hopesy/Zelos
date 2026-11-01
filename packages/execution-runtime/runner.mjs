import { createInterface } from "node:readline";
import { spawn } from "node:child_process";
import {
  writeFile,
  mkdir,
  readdir,
  readFile,
  lstat,
  realpath,
  mkdtemp,
  rm,
} from "node:fs/promises";
import { openSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "node:http";
import { resolve, dirname, extname, basename } from "node:path";
import { runCommand } from './command.mjs';
const lines = createInterface({ input: process.stdin });
const pending = new Map();
let started = false;
let sessionEnv = {};
const send = (value) => new Promise(done => process.stdout.write(JSON.stringify(value) + "\n", done));
function safePath(name) {
  if (
    !name ||
    name.length > 240 ||
    name
      .split(/[\\/]/)
      .some(
        (part) =>
          !part || part === ".." || part === "." || /[:\x00-\x1f]/.test(part),
      )
  )
    throw Error("Invalid path");
  return resolve("/work", name);
}
async function command(program, args, cwd = "/work") {
  return runCommand(program, args, {
      cwd,
      env: {
        PATH: "/work/node_modules/.bin:/work/.venv/bin:/usr/local/bin:/usr/bin:/bin",
        HOME: "/tmp",
        LANG: "C.UTF-8",
        ...sessionEnv,
        GIT_CONFIG_COUNT: "3",
        GIT_CONFIG_KEY_0: "safe.directory",
        GIT_CONFIG_VALUE_0: cwd,
        GIT_CONFIG_KEY_1: "safe.directory",
        GIT_CONFIG_VALUE_1: "/work/repository",
        GIT_CONFIG_KEY_2: "core.hooksPath",
        GIT_CONFIG_VALUE_2: "/dev/null",
      },
      send,
  });
}
async function artifacts(selected) {
  const files = [];
  let size = 0;
  async function visit(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (files.length >= 20) break;
      const path = resolve(directory, entry.name);
      if (path === "/work/input") continue;
      const stat = await lstat(path);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        await visit(path);
      } else if (stat.isFile() && stat.size <= 20 * 1024 * 1024) {
        size += stat.size;
        if (size > 20 * 1024 * 1024) throw Error("Artifacts exceed 20 MB");
        files.push({
          name: path.slice("/work/".length),
          data: (await readFile(path)).toString("base64"),
        });
      }
    }
  }
  if (selected) {
    for (const name of selected) {
      const path = safePath(name),
        actual = await realpath(path);
      if (actual !== path) throw Error("Cannot publish symbolic links");
      const stat = await lstat(path);
      if (!stat.isFile() || stat.size > 20 * 1024 * 1024)
        throw Error("Invalid output file");
      size += stat.size;
      if (size > 20 * 1024 * 1024) throw Error("Artifacts exceed 20 MB");
      files.push({ name, data: (await readFile(path)).toString("base64") });
    }
  } else await visit("/work");
  return files;
}
async function browse(config) {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({
    executablePath: "/usr/bin/chromium",
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--disable-background-networking",
      "--disable-quic",
    ],
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      serviceWorkers: "block",
      acceptDownloads: false,
    });
    let requests = 0;
    await context.route("**/*", async (route) => {
      const request = route.request();
      if (
        request.method() !== "GET" ||
        !/^https?:/.test(request.url()) ||
        ++requests > 80
      ) {
        await route.abort();
        return;
      }
      const id = String(requests);
      const result = await new Promise((resolve) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          resolve({ error: "Timed out" });
        }, 12000);
        pending.set(id, (data) => {
          clearTimeout(timer);
          resolve(data);
        });
        send({ type: "fetch", id, url: request.url() });
      });
      if (result.error) {
        await route.abort().catch(() => {});
        return;
      }
      await route
        .fulfill({
          status: result.status,
          headers: result.headers,
          body: Buffer.from(result.body, "base64"),
        })
        .catch(() => {});
    });
    const page = await context.newPage();
    await page.goto(config.url, {
      waitUntil: "domcontentloaded",
      timeout: 20000,
    });
    for (const action of config.actions || []) {
      if (action.type === "click")
        await page.locator(action.selector).first().click({ timeout: 4000 });
      else if (action.type === "fill")
        await page
          .locator(action.selector)
          .first()
          .fill(action.value || "", { timeout: 4000 });
      else if (action.type === "scroll") await page.mouse.wheel(0, 600);
    }
    await page.screenshot({ path: "/work/browser.png", fullPage: false });
    return {
      url: page.url(),
      title: await page.title(),
      text: (await page.locator("body").innerText()).slice(0, 18000),
      notice:
        "隔离浏览器仅允许公开网页 GET 请求；登录、提交表单、WebSocket 和下载被阻止。",
    };
  } finally {
    await browser.close();
  }
}
async function run(config) {
  if (process.env.ZELOS_IMAGE_PROFILE === 'core' &&
      (['convert', 'review', 'browser'].includes(config.kind) || config.kind === 'code' && config.language === 'python'))
    throw Error('当前为核心执行环境。Python、文档转换和浏览器工具请配置外部服务或使用 full 执行镜像。');
  if(config.env!==undefined){
    if(!config.env||typeof config.env!=='object'||Array.isArray(config.env)||Object.keys(config.env).length>128||JSON.stringify(config.env).length>32768||Object.entries(config.env).some(([key,value])=>!/^[_a-zA-Z][_a-zA-Z0-9]*$/.test(key)||typeof value!=='string'||value.includes('\0')))throw Error('Invalid session environment');
    sessionEnv={...config.env};
  }
  for (const file of config.files || []) {
    const path = safePath(file.name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, Buffer.from(file.data, "base64"));
  }
  let result;
  const cwd = config.cwd ? safePath(config.cwd) : "/work";
  if ((await realpath(cwd)) !== cwd) throw Error("Invalid working directory");
  if (config.kind === "code") {
    if (config.language === "python")
      result = await command("python3", ["-I", "-u", "-c", config.code], cwd);
    else if (config.language === "javascript")
      result = await command(
        "node",
        ["--disable-proto=throw", "-e", config.code],
        cwd,
      );
    else if (config.language === "shell")
      result = await command("/bin/sh", ["-c", config.code], cwd);
    else if (config.language === "bash")
      result = await command(config.nativeBash && typeof config.shellPath==='string' && config.shellPath ? config.shellPath : "/bin/bash", ["-c", config.code], cwd);
    else throw Error("Unsupported language");
  } else if (config.kind === "convert") {
    const input = safePath(config.path);
    const output = config.format;
    if (!["pdf", "docx", "xlsx", "pptx"].includes(output))
      throw Error("Unsupported conversion");
    if (!/\.(docx?|xlsx?|pptx?|odt|ods|odp|rtf|html?|txt)$/i.test(input))
      throw Error("Unsupported input");
    result = await command("libreoffice", [
      "-env:UserInstallation=file:///tmp/lo-profile",
      "--headless",
      "--convert-to",
      output,
      "--outdir",
      "/work",
      input,
    ]);
  } else if (config.kind === "review") {
    // Diagnostic images never enter /work or its artifact discovery.
    const folder = await mkdtemp('/tmp/zelos-inspect-');
    try {
    const pages = Array.isArray(config.pages) ? config.pages : [1];
    if (
      pages.length > 5 ||
      !pages.length ||
      pages.some((n) => !Number.isInteger(n) || n < 1 || n > 200)
    )
      throw Error("Choose up to five pages, numbered 1–200");
    if (config.previewPort || /\.html?$/i.test(config.path || "")) {
      const { chromium } = await import("playwright-core");
      const browser = await chromium.launch({
        executablePath: "/usr/bin/chromium",
        headless: true,
        args: [
          "--no-sandbox",
          "--disable-dev-shm-usage",
          "--disable-background-networking",
        ],
      });
      try {
        const url = config.previewPort
          ? `http://127.0.0.1:${config.previewPort}/`
          : "file://" + safePath(config.path);
        const context = await browser.newContext({
          serviceWorkers: "block",
          acceptDownloads: false,
        });
        await context.route("**/*", async (route) => {
          const u = new URL(route.request().url());
          const allowed =
            route.request().method() === "GET" &&
            (config.previewPort
              ? u.origin === `http://127.0.0.1:${config.previewPort}`
              : u.protocol === "file:" &&
                decodeURIComponent(u.pathname).startsWith("/work/"));
          if (allowed) await route.continue();
          else await route.abort();
        });
        const reports = [];
        for (const [name, width, height] of [
          ["desktop", 1440, 900],
          ["mobile", 390, 844],
        ]) {
          const page = await context.newPage();
          await page.setViewportSize({ width, height });
          const errors = [];
          page.on("pageerror", (e) => errors.push(e.message.slice(0, 300)));
          await page.goto(url, { waitUntil: "load", timeout: 15000 });
          await page.evaluate(() => document.fonts.ready);
          await page.emulateMedia({ reducedMotion: "reduce" });
          const layout = await page.evaluate(() => ({
            title: document.title,
            text: document.body.innerText.slice(0, 12000),
            horizontalOverflow:
              document.documentElement.scrollWidth > innerWidth + 2,
            overflowingElements: [...document.querySelectorAll("body *")]
              .filter((el) => {
                const r = el.getBoundingClientRect(),
                  s = getComputedStyle(el);
                return (
                  r.width > 0 &&
                  r.height > 0 &&
                  s.position !== "fixed" &&
                  (r.right > innerWidth + 2 || r.left < -2)
                );
              })
              .slice(0, 12)
              .map((el) => ({
                tag: el.tagName,
                text: el.textContent?.slice(0, 80),
              })),
          }));
          await page.screenshot({
            path: resolve(folder, name + ".png"),
            fullPage: false,
          });
          reports.push({ viewport: { width, height }, ...layout, errors });
          await page.close();
        }
        result = {
          kind: "web",
          reports,
          passed: reports.every(
            (r) => !r.horizontalOverflow && !r.errors.length,
          ),
          notice:
            "截图覆盖桌面与手机首屏；横向溢出与脚本异常为自动检查，视觉排版需对实际截图复核。",
        };
      } finally {
        await browser.close();
      }
    } else {
      const input = safePath(config.path);
      if (!/\.(pdf|docx|pptx|xlsx|odt|ods|odp)$/i.test(input))
        throw Error("Review supports PDF, DOCX, PPTX, XLSX, ODT, ODS, ODP and HTML");
      let pdf = input;
      if (!/\.pdf$/i.test(input)) {
        const converted = await command("libreoffice", [
          "-env:UserInstallation=file:///tmp/zelos-review-profile",
          "--headless",
          "--convert-to",
          "pdf",
          "--outdir",
          "/tmp",
          input,
        ]);
        if (converted.exitCode !== 0)
          throw Error("Document render failed: " + converted.stderr);
        pdf = resolve("/tmp", basename(input, extname(input)) + ".pdf");
      }
      const info = await command("pdfinfo", [pdf]);
      if (info.exitCode !== 0) throw Error("Cannot read document pages");
      const totalPages = Number(info.stdout.match(/Pages:\s+(\d+)/)?.[1]);
      if (!totalPages || pages.some((n) => n > totalPages))
        throw Error("Requested page does not exist");
      for (const page of pages) {
        const rendered = await command("pdftoppm", [
          "-f",
          String(page),
          "-l",
          String(page),
          "-scale-to",
          "1568",
          "-singlefile",
          "-png",
          pdf,
          resolve(folder, "page-" + page),
        ]);
        if (rendered.exitCode !== 0) throw Error("Page render failed");
      }
      result = {
        kind: "document",
        totalPages,
        pages,
        passed: true,
        notice:
          "已渲染所选页面；渲染成功不代表排版正确，请查看实际图片，发现问题后修改源文件并重新渲染。",
      };
    }
    const files = [];
    let imageBytes = 0;
    for (const name of (await readdir(folder)).filter(name=>name.endsWith('.png'))) {
      const bytes = await readFile(resolve(folder, name));
      if ((imageBytes += bytes.length) > 20 * 1024 * 1024) throw Error('Review images exceed 20 MB');
      files.push({name,data:bytes.toString('base64')});
    }
    await send({
      type: "result",
      result,
      files,
    });
    } finally { await rm(folder, {recursive:true,force:true}); }
    return;
  } else if (config.kind === "install" && config.persistent) {
    if (
      !Array.isArray(config.packages) ||
      config.packages.length < 1 ||
      config.packages.length > 20 ||
      config.packages.some(
        (p) =>
          !/^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*@[0-9]+\.[0-9]+\.[0-9]+(?:-[a-z0-9.-]+)?$/i.test(
            p,
          ),
      )
    )
      throw Error("Use explicit public npm package versions");
    let sequence = 0;
    const registry = createServer(async (req, res) => {
      if (
        req.method !== "GET" ||
        !req.url?.startsWith("/") ||
        req.url.startsWith("//")
      ) {
        res.writeHead(405);
        res.end();
        return;
      }
      const id = "npm-" + ++sequence,
        response = await new Promise((done) => {
          const timer = setTimeout(() => {
            pending.delete(id);
            done({ error: "Download timeout" });
          }, 35000);
          pending.set(id, (data) => {
            clearTimeout(timer);
            done(data);
          });
          send({
            type: "fetch",
            id,
            url: "https://registry.npmjs.org" + req.url,
          });
        });
      if (response.error) {
        res.writeHead(502);
        res.end(response.error);
        return;
      }
      let body = Buffer.from(response.body, "base64");
      const type = response.headers["content-type"];
      if (type.includes("json"))
        body = Buffer.from(
          body
            .toString()
            .replaceAll("https://registry.npmjs.org", "http://127.0.0.1:4873")
            .replaceAll("http://registry.npmjs.org", "http://127.0.0.1:4873"),
        );
      res.writeHead(response.status, { "Content-Type": type });
      res.end(body);
    });
    await new Promise((done, reject) => {
      registry.once("error", reject);
      registry.listen(4873, "127.0.0.1", done);
    });
    try {
      result = await command(
        "npm",
        [
          "install",
          "--ignore-scripts",
          "--no-audit",
          "--no-fund",
          "--save-exact",
          "--registry=http://127.0.0.1:4873",
          "--cache=/work/.npm-cache",
          ...config.packages,
        ],
        cwd,
      );
    } finally {
      registry.closeAllConnections();
      await new Promise((done) => registry.close(done));
      for (const name of [
        "package-lock.json",
        "node_modules/.package-lock.json",
      ]) {
        const path = resolve(cwd, name);
        try {
          await writeFile(
            path,
            (await readFile(path, "utf8")).replaceAll(
              "http://127.0.0.1:4873",
              "https://registry.npmjs.org",
            ),
          );
        } catch {}
      }
    }
  } else if (config.kind === "preview" && config.persistent) {
    const log = openSync("/tmp/zelos-preview.log", "a"),
      child = spawn("/bin/sh", ["-c", config.command], {
        cwd,
        detached: true,
        stdio: ["ignore", log, log],
        env: {
          PATH: "/work/node_modules/.bin:/usr/local/bin:/usr/bin:/bin",
          HOME: "/tmp",
          PORT: String(config.port),
          LANG: "C.UTF-8",
          ...sessionEnv,
        },
      });
    child.unref();
    let ready = false;
    for (let attempt = 0; attempt < 30; attempt++) {
      try {
        const response = await fetch(`http://127.0.0.1:${config.port}/`, {
          signal: AbortSignal.timeout(500),
        });
        await response.body?.cancel();
        ready = true;
        break;
      } catch {
        await delay(250);
      }
    }
    if (!ready)
      throw Error(
        "Preview did not become ready: " +
          (await readFile("/tmp/zelos-preview.log", "utf8")).slice(-2000),
      );
    result = { port: config.port, pid: child.pid, ready: true };
  } else if (config.kind === "browser") result = await browse(config);
  else throw Error("Unknown operation");
  await send({
    type: "result",
    result,
    files: await artifacts(
      config.persistent ? config.outputs || [] : undefined,
    ),
  });
}
lines.on("line", (raw) => {
  try {
    const data = JSON.parse(raw);
    if (!started) {
      started = true;
      send({ type: 'command_output', channel: 'stdout', data: '' }).then(() => run(data))
        .then(() => process.exit(0))
        .catch(async (error) => {
          await send({ type: "error", message: error.message });
          process.exit(1);
        });
    } else if (data.type === "fetch-result") {
      pending.get(data.id)?.(data);
      pending.delete(data.id);
    }
  } catch {
    send({ type: "error", message: "Invalid sandbox input" });
    process.exit(1);
  }
});
