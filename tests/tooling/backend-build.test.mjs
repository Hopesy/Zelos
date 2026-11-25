import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backendManifest, compareBackendBuilds, verifyBackendBuild } from '../../scripts/verify-backend-build.mjs';

test('an unchanged entry point does not conceal outdated agent modules or missing collaboration tools', () => {
  assert.deepEqual(compareBackendBuilds(
    { 'dist/main.js': 'same', 'dist/agent.js': 'new', 'dist/agent-coordination.js': 'added' },
    { 'dist/main.js': 'same', 'dist/agent.js': 'old', 'dist/obsolete.js': 'removed' },
  ), [
    { path: 'dist/agent-coordination.js', kind: 'missing' },
    { path: 'dist/agent.js', kind: 'changed' },
    { path: 'dist/obsolete.js', kind: 'extra' },
  ]);
});

test('the container probe hashes the same complete build as the host', async () => {
  const root = await mkdtemp(join(tmpdir(), 'zelos-build-check-'));
  try {
    const server = join(root, 'apps/server');
    await mkdir(join(server, 'dist', 'builtin-skills'), { recursive: true });
    for (const file of ['package.json', 'runtime-home.cjs', 'local-resources.cjs', 'release-runtime.cjs',
      'storage-layout.cjs', 'credential-store.cjs', 'model-configuration.cjs',
      'dist/main.js', 'dist/agent.js', 'dist/builtin-skills/terminal-strip.json']) await writeFile(join(server, file), file);
    const deployed = await backendManifest(server), calls = [];
    const check = () => verifyBackendBuild({ root, container: 'fixture', docker: async args => {
      calls.push(args); return JSON.stringify(deployed);
    } });
    assert.deepEqual(await check(), { files: 10, differences: [] });
    await writeFile(join(server, 'dist/builtin-skills/terminal-strip.json'), 'updated skill');
    assert.deepEqual((await check()).differences, [{ path: 'dist/builtin-skills/terminal-strip.json', kind: 'changed' }]);
    assert.deepEqual(calls[0].slice(0, 4), ['exec', 'fixture', 'node', '-e']);
    assert.match(calls[0][4], /walk\('dist'\)/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
