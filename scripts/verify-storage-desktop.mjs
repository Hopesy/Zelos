// Packaged desktop smoke check against an isolated AgentHome, including restart.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat, writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
const { values } = parseArgs({ options: { exe: { type: 'string' }, output: { type: 'string' } } });
if (!values.exe || !values.output) throw Error('Required: --exe <Zelos.exe> --output <report>');
const home = await mkdtemp(join(tmpdir(), 'zelos-storage-desktop-'));
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:ZELOS_.*|ELECTRON_.*|NODE_OPTIONS|DATABASE_URL|DATA_DIR|AGENT_.*|PI_.*)$/i.test(key)));
Object.assign(env, { ZELOS_USER_DATA: home, ZELOS_SMOKE_TEST: '1', ZELOS_SMOKE_KEEP_OPEN: '1', ZELOS_SERVER_URL: '' });
const account = { name: 'Storage smoke', email: 'storage-smoke@example.test', password: 'IsolatedStorage-2026-check' };
const rounds = [];
for (let round = 0; round < 2; round++) {
  await unlink(join(home, 'smoke-result.json')).catch(error => { if (error.code !== 'ENOENT') throw error; });
  const child = spawn(resolve(values.exe), [], { env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  let errors = ''; child.stderr.on('data', chunk => errors += chunk);
  const exited = new Promise(done => child.once('exit', (code, signal) => done({ code, signal })));
  try {
    let ready;
    for (let attempt = 0; attempt < 120; attempt++) {
      if (child.exitCode !== null) throw Error('Desktop exited: ' + errors.slice(-2500));
      ready = await readFile(join(home, 'smoke-result.json'), 'utf8').then(JSON.parse).catch(() => ({}));
      if (ready.ok) break;
      await delay(500);
    }
    assert.ok(ready?.ok, 'Desktop startup timed out: ' + errors.slice(-2500));
    assert.equal(ready.setupRequired, round === 0);
    const response = await fetch(ready.origin + '/api/auth/' + (round === 0 ? 'register' : 'login'), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(account), signal: AbortSignal.timeout(15000),
    });
    assert.ok(response.ok, 'Account persistence check: ' + response.status);
    const layout = JSON.parse(await readFile(join(home, 'state/layout.json'), 'utf8'));
    assert.equal(layout.version, 3); assert.equal(layout.scope, 'local');
    assert.ok((await stat(join(home, 'state/state.sqlite'))).isFile());
    rounds.push({ round, setupRequired: ready.setupRequired, account: round === 0 ? 'registered' : 'login-preserved', layout: 3 });
  } finally {
    if (child.connected) child.send({ type: 'smoke-stop' });
    const closed = await Promise.race([exited, delay(20000).then(() => null)]);
    if (!closed) { child.kill(); throw Error('Desktop did not stop gracefully'); }
    assert.equal(closed.code, 0, errors.slice(-2500));
  }
}
await writeFile(values.output, JSON.stringify({ ok: true, checkedAt: new Date().toISOString(), exe: resolve(values.exe), home, rounds }, null, 2) + '\n');
console.log('PASS packaged desktop uses SQLite v3 storage and preserves login across restart');
