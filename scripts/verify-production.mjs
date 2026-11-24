// Opt-in verification of built images, using isolated disposable resources.
// Never reads .env or the user's database. All Docker names are generated here.
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
const suffix = randomUUID().slice(0, 8),
  network = `zelos-verify-${suffix}`;
const appImage = process.env.VERIFY_APP_IMAGE || 'zelos-app:0.1.0';
const runtimeImage = process.env.VERIFY_RUNTIME_IMAGE || 'zelos-app:0.1.0';
const postgresImage = process.env.VERIFY_POSTGRES_IMAGE || 'postgres:17-bookworm';
const database = `${network}-db`,
  application = `${network}-app`;
const dataVolume = `${network}-data`,
  archiveVolume = `${network}-archive`,
  restoredVolume = `${network}-restored`;
const password = randomBytes(24).toString("hex"),
  key = randomBytes(32).toString("base64");
function docker(args) {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "",
      error = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (error += d));
    child.once("error", reject);
    child.once("close", (code) =>
      code === 0
        ? resolve(output.trim())
        : reject(
            Error(
              error
                .replaceAll(password, "[redacted]")
                .replaceAll(key, "[redacted]")
                .slice(0, 1500),
            ),
          ),
    );
  });
}
async function wait(check, description) {
  // Cold Docker Desktop filesystems can need more than 30s after image unpack.
  for (let i = 0; i < 120; i++) {
    try {
      if (await check()) return;
    } catch {}
    await delay(500);
  }
  throw Error(description + " timed out");
}
const resources = [];
try {
  await docker(["image", "inspect", appImage]);
  await docker(["image", "inspect", postgresImage]);
  await docker(["network", "create", network]);
  resources.push(["network", "rm", network]);
  for (const volume of [dataVolume, archiveVolume, restoredVolume]) {
    await docker(["volume", "create", volume]);
    resources.push(["volume", "rm", volume]);
  }
  await docker([
    "run",
    "--rm",
    "--user",
    "0",
    "-v",
    `${archiveVolume}:/backup`,
    "-v",
    `${restoredVolume}:/restore`,
    appImage,
    "node",
    "-e",
    "const fs=require('node:fs'); for(const p of ['/backup','/restore'])fs.chownSync(p,1000,1000)",
  ]);
  await docker([
    "run",
    "-d",
    "--name",
    database,
    "--network",
    network,
    "-e",
    "POSTGRES_DB=zelos",
    "-e",
    "POSTGRES_USER=zelos",
    "-e",
    `POSTGRES_PASSWORD=${password}`,
    postgresImage,
  ]);
  resources.push(["rm", "-fv", database]);
  await wait(
    () =>
      docker([
        "exec",
        database,
        "pg_isready",
        "-h",
        "127.0.0.1",
        "-U",
        "zelos",
        "-d",
        "zelos",
      ]).then(() => true),
    "PostgreSQL",
  );
  await docker([
    "run",
    "-d",
    "--name",
    application,
    "--network",
    network,
    "-p",
    "127.0.0.1::3100",
    "-v",
    `${dataVolume}:/app/data`,
    "-v",
    "/var/run/docker.sock:/var/run/docker.sock",
    "--group-add",
    "0",
    "-e",
    `DATABASE_URL=postgresql://zelos:${password}@${database}:5432/zelos`,
    "-e",
    `ENCRYPTION_KEY=${key}`,
    "-e",
    "WEB_ORIGINS=https://verify.zelos.test",
    "-e", `SANDBOX_IMAGE=${runtimeImage}`,
    "-e",
    "ALLOW_REGISTRATION=false",
    appImage,
  ]);
  resources.push(["rm", "-fv", application]);
  let base = "http://" + (await docker(["port", application, "3100/tcp"]));
  await wait(
    () => fetch(base + "/api/health").then((r) => r.ok),
    "Application",
  );
  const imageProfile = (await fetch(base + '/api/health').then(r => r.json())).imageProfile;
  assert.match(await fetch(base).then((r) => r.text()), /Zelos/);
  const workspaceEvidence=await docker(['exec',application,'node','--input-type=module','-e',`
    import {WorkspacesService} from './dist/workspaces.js'; import {Config} from './dist/config.js'; import {SandboxService} from './dist/sandbox.js';
    import {taskWorkspaceRoot} from './dist/workspace-catalog.js';
    import {randomUUID} from 'node:crypto'; import {readFile} from 'node:fs/promises';
    const config=new Config(), task={id:randomUUID(),owner_id:randomUUID()}, workspaces=new WorkspacesService(config,new SandboxService());
    try {const first=await workspaces.run(task,{kind:'code',language:'shell',code:'echo named-volume-evidence > marker.txt'});if(first.result.exitCode!==0)throw Error('workspace command failed');await workspaces.stopTask(task);const second=await workspaces.run(task,{kind:'code',language:'shell',code:'cat marker.txt'});if(!second.result.stdout.includes('named-volume-evidence'))throw Error('workspace did not persist');const file=await readFile(taskWorkspaceRoot(config.dataDir,task)+'/marker.txt','utf8');if(!file.includes('named-volume-evidence'))throw Error('incorrect scoped volume mount');console.log('scoped-volume-workspace-passed');}finally{await workspaces.onApplicationShutdown();}
  `]);
  assert.match(workspaceEvidence,/scoped-volume-workspace-passed/);
  console.log('Persistent execution workspace passed using the real production data volume.');
  let cookie = "";
  async function api(path, method = "GET", body) {
    const r = await fetch(base + "/api" + path, {
      method,
      headers: {
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        cookie,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const content = await r.json();
    assert.ok(r.ok, JSON.stringify(content));
    return { r, content };
  }
  const registered = await api("/auth/register", "POST", {
    email: "production@verify.test",
    password: "Disposable-test-account-2026",
    name: "Production QA",
  });
  const session = registered.r.headers.get("set-cookie");
  assert.match(session, /Secure/i);
  assert.match(session, /HttpOnly/i);
  cookie = session.split(";")[0];
  const assistant = (await api('/assistant/initialize', 'POST', {})).content;
  // Seed durable cloud work without invoking an external model or sending any
  // third-party event. The isolated service is deliberately paused first.
  await api('/assistant/actions', 'POST', { action: 'pause', version: assistant.version });
  const responsibility = (await api('/assistant/work', 'POST', { key: randomUUID(), value: { title: 'Production continuity', goal: 'Preserve this goal through restart and restore', criteria: 'The same goal and main conversation are present' } })).content;
  await api('/assistant/followups', 'POST', { key: randomUUID(), value: { responsibilityId: responsibility.id, responsibilityVersion: responsibility.version, reason: 'Check continuity', timing: { frequency: '每天', time: '09:00', timezone: 'Asia/Shanghai' } } });
  assert.equal((await api('/assistant/work')).content.followups.length, 1);
  const pluginWorkspace=(await api('/workspaces')).content.find(space=>space.is_default);
  const install=(await api(`/workspaces/${pluginWorkspace.id}/plugins`,'POST',{action:'install',source:'npm:is-number@7.0.0',idempotencyKey:randomUUID()})).content;
  let installedPlugin;
  await wait(async()=>{const state=(await api(`/workspaces/${pluginWorkspace.id}/plugins`)).content;if(state.operation.status==='failed')throw Error(state.operation.error);installedPlugin=state.packages.find(item=>item.id===install.packageId);return state.operation.status==='completed'&&installedPlugin;},'Native plugin installation in production volume');
  assert.equal(installedPlugin.enabled,true);
  const recovery = (await api('/auth/recovery-code', 'POST', { password:'Disposable-test-account-2026' })).content;
  assert.ok(recovery.code.length > 40);
  assert.equal((await api('/auth/recovery-code')).content.configured, true);
  const project = (
    await api("/projects", "POST", { title: "Persistent production project" })
  ).content;
  const core = imageProfile !== 'full';
  let job, fileId;
  if (!core) {
    job = (
      await api("/jobs", "POST", {
        kind: "pdf",
        request: {
          title: "中文生产验收",
          prompt: "PostgreSQL 与 Linux 中文字体验收。",
        },
      })
    ).content;
    let result;
    await wait(async () => {
      result = (await api("/jobs/" + job.id)).content;
      return result.status === "completed";
    }, "PDF generation");
    fileId = result.result.files[0].id;
    const document = (await api("/files/" + fileId + "/content")).content;
    assert.equal(document.totalPages, 1);
    assert.match(document.content, /中文生产验收/);
    await wait(async () => (await api('/search?q=' + encodeURIComponent('PostgreSQL 与 Linux'))).content.items.some(r => r.id === fileId), 'Document body index');
    assert.equal((await api("/capabilities")).content.sandbox.available, true);
    const png = await docker([
      "exec",
      application,
      "node",
      "--input-type=module",
      "-e",
      // Use a named bundled font: LibreOffice adds symbol fonts that can win
      // Skia's generic fallback, turning the OCR fixture into missing glyphs.
      "import {createCanvas} from '@napi-rs/canvas'; const c=createCanvas(650,140),x=c.getContext('2d');x.fillStyle='white';x.fillRect(0,0,650,140);x.fillStyle='black';x.font='48px Liberation Sans';x.fillText('ZELOS DOCUMENT 2026',20,85);console.log(c.toBuffer('image/png').toString('base64'));",
    ]);
    const upload = new FormData();
    upload.append(
      "file",
      new Blob([Buffer.from(png, "base64")], { type: "image/png" }),
      "scan.png",
    );
    const uploaded = await fetch(base + "/api/files", {
      method: "POST",
      headers: { cookie },
      body: upload,
    });
    assert.ok(uploaded.ok);
    const scan = await uploaded.json();
    const recognition = (
      await api("/jobs", "POST", {
        kind: "ocr",
        request: { fileId: scan.id, language: "eng" },
      })
    ).content;
    await wait(async () => {
      result = (await api("/jobs/" + recognition.id)).content;
      return result.status === "completed";
    }, "Linux OCR");
    assert.match(result.result.text, /ZELOS DOCUMENT 2026/i);
    assert.equal((await api("/jobs")).content.length, 2);
  } else {
    const upload = new FormData();
    upload.append('file', new Blob(['中文生产验收：PostgreSQL 与 Linux 核心服务文件持久化。'], {type:'text/plain'}), '中文生产验收.txt');
    const response = await fetch(base + '/api/files', {method:'POST',headers:{cookie},body:upload});
    assert.ok(response.ok, await response.clone().text());
    fileId = (await response.json()).id;
    assert.match((await api('/files/' + fileId + '/content')).content.content, /中文生产验收/);
    const caps = (await api('/capabilities')).content;
    assert.equal(caps.sandbox.available, true);
    assert.equal(caps.ocr, false); assert.equal(caps.pdf, false);
    const rejected = await fetch(base + '/api/jobs', {method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({kind:'pdf',request:{title:'optional',prompt:'optional'}})});
    assert.equal(rejected.status, 503);
    await wait(async () => (await api('/search?q=' + encodeURIComponent('PostgreSQL 与 Linux'))).content.items.some(r => r.id === fileId), 'Text body index');
  }
  const usage = (await api("/usage")).content;
  assert.ok(Array.isArray(usage.models));
  assert.ok(Array.isArray(usage.trend));
  assert.ok(!('jobs' in usage), 'Usage contains model calls only');
  const notices = (await api("/notifications")).content;
  assert.equal(notices.unread, core ? 0 : 2);
  if (!core) await api(`/notifications/${notices.items[0].id}/read`, "POST");
  assert.equal((await api("/notifications?unread=true")).content.unread, core ? 0 : 1);
  assert.equal(
    (await api("/search?q=Persistent")).content.items[0].id,
    project.id,
  );
  assert.ok(
    (
      await api("/search?q=" + encodeURIComponent("中文生产验收"))
    ).content.items.some((r) => r.id === fileId),
  );
  const preview = (
    await api("/schedules/preview", "POST", {
      frequency: "每周",
      time: "09:30",
      timezone: "Asia/Shanghai",
      weekdays: [1, 3, 5],
    })
  ).content;
  assert.equal(preview.occurrences.length, 5);
  await docker(["restart", application]);
  // Docker can assign a different ephemeral host port after restarting.
  base = "http://" + (await docker(["port", application, "3100/tcp"]));
  await wait(
    () => fetch(base + "/api/health").then((r) => r.ok),
    "Application restart",
  );
  assert.equal(
    (await api("/projects/" + project.id)).content.title,
    "Persistent production project",
  );
  if (job) assert.equal((await api("/jobs/" + job.id)).content.status, "completed");
  assert.equal((await api('/assistant')).content.main_task_id, assistant.main_task_id);
  assert.equal((await api('/assistant/work')).content.responsibilities[0].id, responsibility.id);
  assert.ok((await api(`/workspaces/${pluginWorkspace.id}/plugins`)).content.packages.some(item=>item.id===installedPlugin.id&&item.enabled));
  const pdf = Buffer.from(
    await fetch(base + "/api/files/" + fileId + "/download", {
      headers: { cookie },
    }).then((r) => r.arrayBuffer()),
  );
  if (core) assert.match(pdf.toString(), /中文生产验收/);
  else assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  // A real offline round trip through the image's operator CLI and PostgreSQL.
  await docker(["stop", application]);
  const archivePassword = "production-backup-" + randomUUID();
  const backupCommand = (command, volume, dbName = "zelos") =>
    docker([
      "run",
      "--rm",
      "--network",
      network,
      "-v",
      `${volume}:/app/data`,
      "-v",
      `${archiveVolume}:/backup`,
      "-e",
      `DATABASE_URL=postgresql://zelos:${password}@${database}:5432/${dbName}`,
      "-e",
      `ENCRYPTION_KEY=${key}`,
      "-e",
      `ZELOS_BACKUP_PASSPHRASE=${archivePassword}`,
      appImage,
      "node",
      "dist/backup-cli.js",
      command,
      "/backup/production.zelos",
    ]);
  await backupCommand("create", dataVolume);
  assert.equal(
    JSON.parse(await backupCommand("verify", dataVolume)).valid,
    true,
  );
  await docker(["exec", database, "createdb", "-U", "zelos", "restored"]);
  assert.equal(
    JSON.parse(await backupCommand("restore", restoredVolume, "restored"))
      .accounts,
    1,
  );
  const restoredApp = `${network}-restored-app`;
  await docker([
    "run",
    "-d",
    "--name",
    restoredApp,
    "--network",
    network,
    "-p",
    "127.0.0.1::3100",
    "-v",
    `${restoredVolume}:/app/data`,
    "-e",
    `DATABASE_URL=postgresql://zelos:${password}@${database}:5432/restored`,
    "-e",
    `ENCRYPTION_KEY=${key}`,
    "-e",
    "WEB_ORIGINS=https://verify.zelos.test",
    "-e", `SANDBOX_IMAGE=${runtimeImage}`,
    appImage,
  ]);
  resources.push(["rm", "-fv", restoredApp]);
  base = "http://" + (await docker(["port", restoredApp, "3100/tcp"]));
  await wait(
    () => fetch(base + "/api/health").then((r) => r.ok),
    "Restored app",
  );
  assert.equal(
    (await fetch(base + "/api/projects", { headers: { cookie } })).status,
    401,
  );
  const restoredLogin = await api("/auth/login", "POST", {
    email: "production@verify.test",
    password: "Disposable-test-account-2026",
  });
  cookie = restoredLogin.r.headers.get("set-cookie").split(";")[0];
  const restoredAssistant = (await api('/assistant')).content;
  assert.equal(restoredAssistant.main_task_id, assistant.main_task_id);
  assert.equal(restoredAssistant.state, 'paused');
  const restoredWork = (await api('/assistant/work')).content;
  assert.equal(restoredWork.responsibilities[0].id, responsibility.id);
  assert.equal(restoredWork.followups.length, 0, 'restored recurring work stays disabled');
  const restoredPlugin=(await api(`/workspaces/${pluginWorkspace.id}/plugins`)).content.packages.find(item=>item.id===installedPlugin.id);
  assert.equal(restoredPlugin.enabled,false);assert.equal(restoredPlugin.metadata.restoreRequired,true);
  assert.equal((await api('/auth/recovery-code')).content.configured, true);
  assert.ok((await api('/search?q=' + encodeURIComponent('PostgreSQL 与 Linux'))).content.items.some(r => r.id === fileId));
  assert.equal(
    (await api("/projects/" + project.id)).content.title,
    "Persistent production project",
  );
  assert.match(
    (await api("/files/" + fileId + "/content")).content.content,
    /中文生产验收/,
  );
  if (job) assert.equal((await api("/jobs/" + job.id)).content.status, "completed");
  const restoredNotices = (await api("/notifications")).content;
  assert.equal(restoredNotices.items.length, core ? 0 : 2);
  assert.equal(restoredNotices.unread, core ? 0 : 1);
  if (!core) assert.ok(
    restoredNotices.items.find((n) => n.id === notices.items[0].id).read_at,
  );
  assert.equal(
    (await api("/search?q=Persistent")).content.items[0].id,
    project.id,
  );
  console.log(
    `PASS: ${imageProfile}, ${core ? 'text artifacts and optional-tool errors' : 'Chinese PDF and Linux OCR'}, PostgreSQL, static web, usage, search, notifications, schedule preview, native plugin installation/restart, persistent assistant goals, and encrypted CLI backup/restore with paused assistant and disabled followups.`,
  );
} catch (error) {
  const logs = await docker(["logs", "--tail", "35", application]).catch(
    () => "",
  );
  console.error(
    logs.replaceAll(password, "[redacted]").replaceAll(key, "[redacted]"),
  );
  throw error;
} finally {
  for (const args of resources.reverse())
    await docker(args).catch((error) =>
      console.error("Cleanup:", error.message),
    );
}
