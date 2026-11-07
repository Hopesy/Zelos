// Uses the actual source Electron entry and existing runtime cache. No installer.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { prepareDesktopShell } from './prepare-desktop-shell.mjs';

const root = resolve(import.meta.dirname, '..');
const profile = await mkdtemp(join(tmpdir(), 'zelos-source-smoke-'));
const executable = await prepareDesktopShell();
const children = [];
const observations = [];
function start() {
  const env = { ...process.env, ZELOS_HOME: profile, ZELOS_USER_DATA: profile, ZELOS_DEV_NODE: process.execPath,
    ZELOS_SMOKE_TEST: '1', ZELOS_SMOKE_KEEP_OPEN: '1' };
  for (const key of ['ELECTRON_RUN_AS_NODE', 'ZELOS_SERVER_URL', 'NODE_OPTIONS']) delete env[key];
  const child = spawn(executable, ['.'], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  child.messages = []; child.output = ''; child.failure = undefined;
  child.on('message', value => child.messages.push(value));
  child.on('error', error => { child.failure = error; });
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { child.output = (child.output + data).slice(-6000); });
  children.push(child); return child;
}
async function wait(check, child, timeout = 90000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await check(); if (result) return result;
    if (child?.failure) throw child.failure;
    if (child && (child.exitCode !== null || child.signalCode !== null)) throw Error('Source desktop exited: ' + child.output);
    await delay(100);
  }
  throw Error('Source verification timed out: ' + (child?.output || ''));
}
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
try {
  const desktop = start();
  const first = await wait(() => desktop.messages.find(value => value.type === 'zelos-launcher-ready'), desktop);
  let smoke = await wait(async () => readFile(join(profile, 'smoke-result.json'), 'utf8').then(JSON.parse).catch(() => null), desktop);
  assert.ok(smoke.backendPid); assert.equal(smoke.setupRequired, true);
  assert.equal((await fetch(first.origin + '/api/health')).status, 200);
  observations.push('fresh local source startup with isolated profile');
  const duplicate = start();
  await wait(() => duplicate.messages.find(value => value.type === 'zelos-launcher-existing'), duplicate);
  await wait(() => duplicate.exitCode !== null, undefined, 10000);
  assert.equal(duplicate.exitCode, 0); assert.ok(alive(smoke.backendPid));
  observations.push('duplicate activation keeps the original backend');
  const oldPid = smoke.backendPid;
  process.kill(oldPid);
  await wait(() => desktop.messages.filter(value => value.type === 'zelos-launcher-ready').length > 1, desktop);
  smoke = await wait(async () => { const value = await readFile(join(profile, 'smoke-result.json'), 'utf8').then(JSON.parse).catch(() => null); return value?.backendPid !== oldPid && value; }, desktop);
  assert.equal((await fetch(smoke.origin + '/api/health')).status, 200);
  observations.push('unexpected backend exit reconnects to a new local port');
  const ended = once(desktop, 'exit'); desktop.send({ type: 'zelos-launcher-stop' }); await ended;
  await wait(() => !alive(smoke.backendPid), undefined, 15000);
  assert.equal(desktop.exitCode, 0);
  observations.push('launcher shutdown reclaims the backend');
  const orphan = start();
  const resumed = await wait(() => orphan.messages.find(value => value.type === 'zelos-launcher-ready'), orphan);
  const resumedSmoke = await wait(async () => { const value = await readFile(join(profile, 'smoke-result.json'), 'utf8').then(JSON.parse).catch(() => null); return value?.origin === resumed.origin && value.backendPid !== smoke.backendPid && value; }, orphan);
  const disconnected = once(orphan, 'exit'); orphan.disconnect(); await disconnected;
  await wait(() => !alive(resumedSmoke.backendPid), undefined, 15000);
  assert.equal(orphan.exitCode, 0);
  observations.push('lost launcher IPC closes the desktop and its backend');
  console.log(JSON.stringify({ ok: true, observations, electron: smoke.electron }, null, 2));
} finally {
  for (const child of children) if (child.exitCode === null && child.signalCode === null) {
    const ended = once(child, 'exit');
    if (child.connected) child.send({ type: 'zelos-launcher-stop' }, () => {}); else child.kill();
    const force = setTimeout(() => child.kill(), 15000);
    try { await ended; } finally { clearTimeout(force); }
  }
  assert.ok(profile.startsWith(join(tmpdir(), 'zelos-source-smoke-')));
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
