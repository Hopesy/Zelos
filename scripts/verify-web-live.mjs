// Real public endpoints, opt-in; never uses the user's account or credentials.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { WebToolsService } from '../apps/server/dist/web-tools.js';
import { SandboxService } from '../apps/server/dist/sandbox.js';

assert.ok(process.argv.includes('--live-public-web'), 'Explicit --live-public-web required');
const directory = await mkdtemp(join(tmpdir(), 'zelos-public-web-'));
const reportPath = resolve('logs', 'web-live-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json');
const report = { started: new Date().toISOString(), rounds: [] };
const content = result => result.content.filter(part => part.type === 'text').map(part => part.text).join('\n');
const makeWeb = () => new WebToolsService({ list: async () => [] }, { dataDir: directory });
let web = makeWeb(); const sandbox = new SandboxService();
try {
  for (let round = 1; round <= 3; round++) {
    if (round === 2) { await web.onModuleDestroy(); web = makeWeb(); }
    // Rounds 2/3 reuse the same MCP process and cache; round 2 recreates it.
    const scope = round === 1 ? 'first-process' : 'recreated-process';
    const row = { round, recreatedService: round === 2, started: new Date().toISOString() };
    report.rounds.push(row);
    const search = await web.call('isolated-probe', scope, 'web_search', {
      query: 'Python json JSONDecodeError documentation', domainFilter: ['docs.python.org'], numResults: 3,
    }, AbortSignal.timeout(60000));
    assert.ok(!search.isError, content(search)); assert.match(content(search), /https:\/\/docs\.python\.org/);
    const fetched = await web.call('isolated-probe', scope, 'fetch_content', { url: 'https://docs.python.org/3/library/json.html' }, AbortSignal.timeout(60000));
    assert.ok(!fetched.isError, content(fetched));
    const id = content(fetched).match(/responseId:\s*"([A-Za-z0-9_-]+)"/)?.[1]; assert.ok(id, 'Paged fetch result required');
    const page = await web.call('isolated-probe', scope, 'get_search_content', { responseId: id, findText: 'JSONDecodeError' }, AbortSignal.timeout(30000));
    assert.ok(!page.isError, content(page)); assert.match(content(page), /JSONDecodeError/);
    Object.assign(row, { passed: true, searchChars: content(search).length, fetchedChars: content(fetched).length,
      continuationChars: content(page).length, finished: new Date().toISOString() });
    console.log(JSON.stringify(row));
  }
  const browser = await sandbox.run({ kind: 'browser', url: 'https://docs.python.org/3/library/json.html' }, AbortSignal.timeout(60000));
  assert.match(browser.result.text, /JSONDecodeError/);
  assert.ok(browser.files.some(file => file.name.endsWith('.png') && Buffer.from(file.data, 'base64').length > 1000));
  report.browser = { title: browser.result.title, textChars: browser.result.text.length,
    files: browser.files.map(file => ({ name: file.name, bytes: Buffer.from(file.data, 'base64').length })), passed: true };
  report.passed = true;
} catch (error) { report.error = error.message; report.passed = false; process.exitCode = 1; }
finally {
  await web.onModuleDestroy(); await sandbox.onApplicationShutdown();
  const inside = relative(resolve(tmpdir()), resolve(directory));
  assert.ok(inside.startsWith('zelos-public-web-') && !inside.startsWith('..') && !isAbsolute(inside));
  await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  report.finished = new Date().toISOString(); await mkdir(resolve('logs'), { recursive: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: report.passed, reportPath, error: report.error }));
}
