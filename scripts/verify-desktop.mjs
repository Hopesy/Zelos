import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, mkdir, readdir, stat, unlink } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

const root = fileURLToPath(new URL('../', import.meta.url));
const exe = resolve(process.argv[2] || join(root, 'release', 'win-unpacked', 'Zelos.exe'));
const resources = join(dirname(exe), 'resources');
const qaRoot = join(root, 'desktop', '.qa');
await mkdir(qaRoot, { recursive: true });
const profile = await mkdtemp(join(qaRoot, 'package-'));
const checks = [];
const checked = message => { checks.push(message); console.log('PASS', message); };
let instance, cloud, cookie = '', base;
function launch(userData, serverUrl = '') {
  const env = { ...process.env, ZELOS_USER_DATA: userData, ZELOS_SERVER_URL: serverUrl, ZELOS_SMOKE_TEST: '1', ZELOS_SMOKE_KEEP_OPEN: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  const child = spawn(exe, [], {
    cwd: qaRoot, windowsHide: false,
    env,
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  const output = [];
  child.stderr.on('data', data => output.push(data.toString()));
  return { child, userData, output, closed: new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal }))) };
}
async function ready(target) {
  for (let i = 0; i < 120; i++) {
    if (target.child.exitCode !== null) throw new Error(`Desktop exited (${target.child.exitCode}): ${target.output.join('')}`);
    try { return JSON.parse(await readFile(join(target.userData, 'smoke-result.json'), 'utf8')); } catch {}
    await delay(500);
  }
  throw new Error(`Desktop startup timed out. See ${join(target.userData, 'logs', 'desktop.log')}`);
}
async function stop(target) {
  if (!target || target.child.exitCode !== null) return;
  if (target.child.connected) target.child.send({ type: 'smoke-stop' });
  const result = await Promise.race([target.closed, delay(20_000).then(() => null)]);
  if (!result) { target.child.kill(); throw new Error('Desktop did not stop gracefully'); }
  assert.equal(result.code, 0, JSON.stringify(result));
}
async function api(path, method = 'GET', body) {
  const response = await fetch(base + '/api' + path, {
    method, headers: { ...(cookie ? { cookie } : {}), ...(body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}) },
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await response.text();
  assert.ok(response.ok, `${method} ${path}: ${response.status} ${text}`);
  if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
  try { return JSON.parse(text); } catch { return text; }
}

// A local deterministic model exercises the packaged Pi SDK and real file tools.
// This is a packaging check, not a claim about external model quality or availability.
const model = createServer(async (request, response) => {
  try {
    let raw = ''; for await (const chunk of request) raw += chunk;
    const input = JSON.parse(raw);
    const called = input.messages.flatMap(message => message.tool_calls || []).map(call => call.function.name);
    const call = (name, args) => ({ role: 'assistant', tool_calls: [{ index: 0, id: 'call_' + randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
    const delta = !called.includes('write_file') ? call('write_file', { path: 'desktop-proof.md', content: '# Desktop verification\n\nPi package tools work.\n' })
      : !called.includes('read_file') ? call('read_file', { path: 'desktop-proof.md' })
      : !called.includes('finish_task') ? call('finish_task', { outcome: 'completed', summary: 'Desktop package verified.', checks: [{ label: 'Read back file', passed: true, evidence: 'read_file returned Pi package tools work.' }] })
      : { role: 'assistant', content: 'Desktop package verified.' };
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.end('data: ' + JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'desktop-fixture', choices: [{ index: 0, delta, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } }) + '\n\ndata: [DONE]\n\n');
  } catch (error) { response.writeHead(500); response.end(error.message); }
});
await new Promise(resolve => model.listen(0, '127.0.0.1', resolve));
try {
  assert.ok((await stat(exe)).size > 1_000_000);
  const service = join(resources, 'service');
  const names = await readdir(service);
  assert.ok(!names.includes('.env') && !names.includes('data') && !names.includes('.encryption-key'));
  const bundled = spawnSync(join(resources, 'runtime', 'node.exe'), ['--input-type=module', '-e',
    "import {createCanvas} from '@napi-rs/canvas'; import {createAgentSession} from '@earendil-works/pi-coding-agent'; import {PGlite} from '@electric-sql/pglite'; if(!createCanvas(10,10).toBuffer('image/png').length || typeof createAgentSession !== 'function' || typeof PGlite !== 'function') process.exit(1); console.log(process.version);"],
  { cwd: service, encoding: 'utf8', windowsHide: true, env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '' } });
  assert.equal(bundled.status, 0, bundled.stderr);
  checked('Bundled Node, native canvas, Pi SDK and PGlite load without system dependencies');
  checked('Package excludes source .env, credentials and user database');
  instance = launch(profile);
  const first = await ready(instance); base = first.origin;
  assert.equal(first.setupRequired, true);
  assert.match(await (await fetch(base)).text(), /<div id="app">/);
  checked('Packaged executable starts its backend and serves the built frontend');
  const account = { email: 'desktop-test@example.test', password: randomUUID(), name: 'Desktop QA' };
  const user = await api('/auth/register', 'POST', account);
  const workspace = await api('/workspaces', 'POST', { name: 'Desktop smoke workspace' });
  const project = await api('/projects', 'POST', { title: 'Desktop smoke project' });
  const form = new FormData(); form.append('file', new Blob(['Desktop upload proof']), 'desktop-upload.txt');
  const file = await api('/files?projectId=' + project.id, 'POST', form);
  assert.equal(await api(`/files/${file.id}/download`), 'Desktop upload proof');
  checked('Account creation, workspace, project, file upload and download work');
  await api('/models', 'POST', { provider: 'openai-completions', model: 'desktop-fixture', baseUrl: `http://127.0.0.1:${model.address().port}/v1`, apiKey: 'local-fixture-only' });
  const task = await api('/tasks', 'POST', { prompt: 'Write desktop-proof.md and read it back to verify the desktop package.', workspaceId: workspace.id });
  let result;
  for (let i = 0; i < 120; i++) {
    result = await api('/tasks/' + task.id);
    if (!['running', 'queued'].includes(result.status)) break;
    await delay(500);
  }
  assert.equal(result.status, 'completed', JSON.stringify({ status: result.status, error: result.error }));
  assert.ok(result.events.some(event => event.type === 'tool_end' && event.data.name === 'read_file' && JSON.stringify(event).includes('Pi package tools work.')));
  assert.match(await readFile(join(profile, 'data', 'workspaces', user.id, workspace.id, 'desktop-proof.md'), 'utf8'), /Pi package tools work/);
  checked('Packaged Pi agent calls real write/read tools and completes a persisted task using a local protocol fixture');
  assert.ok(result.events.some(event => event.type === 'artifact_present' && event.data.fileIds.includes(result.files[0].id)));
  assert.equal(result.files[0].relative_path, 'desktop-proof.md');
  const location = await api(`/files/${result.files[0].id}/location`);
  assert.ok(location.workspacePath.endsWith('/desktop-proof.md'));
  assert.equal((await api(`/files/${result.files[0].id}/shares`)).available, false);
  checked('Artifact delivery events, exact local file locations and local-only share availability work in the package');
  cloud = launch(await mkdtemp(join(qaRoot, 'cloud-')), base);
  const cloudReady = await ready(cloud);
  assert.equal(cloudReady.origin, base); assert.equal(cloudReady.backendPid, undefined);
  assert.equal(cloudReady.setupRequired, false);
  await stop(cloud); cloud = null;
  checked('Cloud client mode connects to the configured service without starting another backend');
  await stop(instance); instance = null;
  assert.equal(await stat(join(profile, 'data', '.zelos.lock')).catch(() => null), null);
  await assert.rejects(fetch(base + '/api/health', { signal: AbortSignal.timeout(1500) }));
  checked('Exit shuts down the child process and releases the database lock');
  await unlink(join(profile, 'smoke-result.json'));
  instance = launch(profile);
  const reopened = await ready(instance); base = reopened.origin;
  assert.equal(reopened.setupRequired, false); cookie = '';
  await api('/auth/login', 'POST', account);
  assert.ok((await api('/workspaces')).some(item => item.id === workspace.id));
  assert.equal((await api('/tasks/' + task.id)).status, 'completed');
  assert.equal(await api(`/files/${file.id}/download`), 'Desktop upload proof');
  checked('Immediate restart preserves account, workspaces, files and completed agent tasks');
  await stop(instance); instance = null;
  const report = { ok: true, testedAt: new Date().toISOString(), exe, checks };
  await writeFile(join(qaRoot, 'verification.json'), JSON.stringify(report, null, 2));
  console.log(`Desktop verification passed (${checks.length} checks). Report: desktop/.qa/verification.json`);
} finally {
  await stop(cloud).catch(console.error);
  await stop(instance).catch(console.error);
  await new Promise(resolve => model.close(resolve));
}
