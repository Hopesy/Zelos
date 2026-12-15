import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createCanvas } from '@napi-rs/canvas';
import { toolResultSummary } from '../dist/tool-summary.js';

process.env.PI_OFFLINE = '1';
const toolsDir = fileURLToPath(new URL('../../desktop/.stage/service/executor-tools', import.meta.url));
if (process.platform === 'win32' && await access(join(toolsDir, 'bin/fd.exe')).then(() => true, () => false)) process.env.PI_CODING_AGENT_DIR = toolsDir;
const { CloudFileTools } = await import('../dist/cloud-file-tools.js');
const { LocalExecutor } = await import('../dist/executor/local.js');

test('native cloud/local results describe actual ranges, images, search output and directory entries', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-tool-summary-')), root = join(directory, 'workspace'); await mkdir(root);
  const grant = { id: randomUUID(), root, name: 'Summary' }, taskId = randomUUID();
  const executor = new LocalExecutor(join(directory, 'state'), [grant], async () => true);
  t.after(async () => { await executor.close(); const inside = relative(resolve(tmpdir()), resolve(directory)); assert.ok(inside.startsWith('zelos-tool-summary-') && !isAbsolute(inside)); await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const host = { root, taskId, runId: 'summary', save: async () => ({ id: randomUUID() }), emit: async () => {} }, files = new CloudFileTools();
  const cloud = (name, args) => files.create(host).find(tool => tool.name === name).execute(randomUUID(), args, undefined, undefined, { cwd: root });
  const local = async (name, args) => { const receipt = await executor.execute({ version: 2, id: randomUUID(), taskId, runId: 'summary', workspaceId: grant.id, tool: name, args, deadline: null }); assert.equal(receipt.error, undefined, receipt.error?.message); return receipt.result; };
  await writeFile(join(root, 'read.txt'), 'first\nneedle 中文🙂\nthird\nfourth');
  await writeFile(join(root, 'empty.txt'), '');
  await writeFile(join(root, 'long.txt'), 'long\n'.repeat(2501));
  await writeFile(join(root, 'wide.txt'), 'x'.repeat(60000));
  await writeFile(join(root, 'notice.txt'), 'user text\n\n[999 more lines in file. Use offset=777 to continue.]');
  await writeFile(join(root, 'picture.png'), createCanvas(20, 20).toBuffer('image/png'));
  for (const [name, args, expected] of [
    ['read', { path: 'read.txt', offset: 2, limit: 1 }, '第 2 行 · 尚有后续'],
    ['read', { path: 'read.txt', offset: 3 }, '第 3–4 行'],
    ['read', { path: 'empty.txt' }, '空文件'],
    ['read', { path: 'long.txt' }, '第 1–2000 行 · 尚有后续 · 输出已截取'],
    ['read', { path: 'wide.txt' }, '单行过长 · 未返回文本'],
    ['read', { path: 'notice.txt' }, '第 1–3 行'],
    ['read', { path: 'picture.png' }, '已读取图片'],
    ['ls', {}, '列出 6 项'], ['ls', { limit: 2 }, '列出 2 项 · 尚有后续'],
    ['grep', { path: 'read.txt', pattern: 'needle', context: 1 }, '3 行结果'],
    ['grep', { path: 'read.txt', pattern: 'needle', limit: 1 }, '1 行结果'],
    ['grep', { path: 'long.txt', pattern: 'long', limit: 1 }, '命中至少 1 行 · 已达返回上限'],
    ['grep', { path: 'read.txt', pattern: 'not present' }, '未找到匹配'],
    ['find', { pattern: '*.txt', limit: 1 }, '结果至少 1 项 · 已达返回上限'],
    ['find', { pattern: '*.txt' }, '5 行结果'],
  ]) {
    const a = await cloud(name, args), b = await local(name, args);
    assert.equal(toolResultSummary(name, a), expected, JSON.stringify([name, args, a.details]));
    assert.equal(toolResultSummary(name, b), expected, JSON.stringify([name, args, b.details]));
  }
  for (const [name, args, expected] of [
    ['write', { path: 'new.txt', content: '中文🙂' }, '已写入 10 B'],
    ['edit', { path: 'new.txt', oldText: '中文🙂', newText: 'updated' }, '第 1 行起修改'],
  ]) assert.equal(toolResultSummary(name, await cloud(name, args)), expected);
  const written = await local('write', { path: 'local.txt', content: '中文🙂' }); assert.equal(toolResultSummary('write', written), '已写入 10 B');
  const shell = process.platform === 'win32' ? 'powershell' : 'bash';
  const ok = await local(shell, { command: process.platform === 'win32' ? "Write-Output 'Command exited with code 17'" : "printf 'Command exited with code 17'" });
  assert.equal(toolResultSummary(shell, ok), '退出码 0');
  const bad = await local(shell, { command: 'exit 17' }); assert.equal(bad.isError, true); assert.equal(toolResultSummary(shell, bad, true), '退出码 17');
});

test('summary never invents an exit code, parses arbitrary MCP text, or confuses context/notice lines with hits', () => {
  const result = (text, details = {}) => ({ content: [{ type: 'text', text }], details });
  assert.equal(toolResultSummary('bash', result('Command exited with code 0'), true), undefined);
  assert.equal(toolResultSummary('read', result('any text', { zelosRead: { start: 1, selectedLines: 9, totalLines: 9 } }), true), undefined);
  assert.equal(toolResultSummary('read', result('fake range')), undefined);
  assert.equal(toolResultSummary('mcp__server__bash', { ...result('{"exit_code":0}'), structuredContent: { exit_code: 0 } }), '含结构数据');
  assert.equal(toolResultSummary('grep', result('name-1- before\nname:2: needle\nname-3- after')), '3 行结果');
  assert.equal(toolResultSummary('ls', result('file\nname', { zelosEntries: 1 })), '列出 1 项');
  assert.equal(toolResultSummary('grep', result('ignored\n\n[notice]', { linesTruncated: true })), '1 行结果 · 长行已截取');
  assert.equal(toolResultSummary('grep', result('output\n\n[notice]', { matchLimitReached: 100, truncation: { truncated: true, content: 'output' } })), '命中至少 100 行 · 已达返回上限 · 输出已截取');
  assert.equal(toolResultSummary('find', result('No files found matching pattern')), undefined); // Also a legal file name: no invented count.
  assert.equal(toolResultSummary('workspace_exec', result('{"result":{"exitCode":23}}'), true), '退出码 23');
});
