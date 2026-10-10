import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

test('Windows backend finds bundled fd/rg offline without the desktop executor environment', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-backend-search-'));
  try {
    const root = join(directory, 'workspace'); await mkdir(join(root, 'src', 'nested'), { recursive: true });
    await writeFile(join(root, 'src', '中文.spec.ts'), 'bundled-search-proof');
    await writeFile(join(root, 'src', 'nested', 'child.spec.ts'), 'child');
    const env = { ...process.env, PI_OFFLINE: '1', PI_CODING_AGENT_DIR: join(directory, 'empty-pi-home') };
    for (const key of Object.keys(env)) if (key.toLowerCase() === 'path') delete env[key];
    env.PATH = join(process.env.SystemRoot, 'System32');
    const source = `
      import assert from 'node:assert/strict';
      import { CloudFileTools } from ${JSON.stringify(new URL('../dist/cloud-file-tools.js', import.meta.url).href)};
      const tools = new CloudFileTools().create({ root: ${JSON.stringify(root)}, taskId: 'fixture', runId: 'fixture', save: async () => {}, emit: async () => {} });
      const run = (name, args) => tools.find(tool => tool.name === name).execute(name, args, new AbortController().signal, undefined, {});
      const found = await run('find', { pattern: 'src/**/*.spec.ts' });
      assert.match(found.content[0].text, /中文.spec.ts/);
      assert.match(found.content[0].text, /child.spec.ts/);
      const searched = await run('grep', { pattern: 'bundled-search-proof' });
      assert.match(searched.content[0].text, /中文.spec.ts:1: bundled-search-proof/);
      assert.equal(process.env.PI_CODING_AGENT_DIR, ${JSON.stringify(env.PI_CODING_AGENT_DIR)});
      console.log('BACKEND_SEARCH_OK');
    `;
    const result = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', source], {
      cwd: directory, env, windowsHide: true, timeout: 15000,
    });
    assert.match(result.stdout, /BACKEND_SEARCH_OK/);
  } finally {
    const inside = relative(resolve(tmpdir()), resolve(directory));
    assert.ok(inside.startsWith('zelos-backend-search-') && !inside.startsWith('..') && !isAbsolute(inside));
    await rm(directory, { recursive: true, force: true });
  }
});
