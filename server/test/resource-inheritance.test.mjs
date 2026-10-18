import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { DefaultResourceLoader, SettingsManager } from '@earendil-works/pi-coding-agent';
import { readWorkspaceResources, compileWorkspaceResources } from '../dist/workspace-resources.js';
import { LocalExecutor } from '../dist/executor/local.js';
import { workspacePath } from '../dist/workspace.js';

const sdk = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
const { loadProjectContextFiles } = await import(pathToFileURL(join(sdk, 'core/resource-loader.js')).href);
const git = (cwd, ...args) => promisify(execFile)('git', ['-c', 'core.hooksPath=disabled-fixture-hooks', '-c', 'user.name=Resource Test', '-c', 'user.email=resource@test.example', ...args], { cwd, windowsHide: true });
const textFile = (path, content) => ({ path, content, hash: createHash('sha256').update(content).digest('hex') });
async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), 'zelos-inheritance-')), root = join(base, 'repo'), home = join(base, 'home'), executors = [];
  await mkdir(root); await mkdir(home);
  t.after(async () => {
    await Promise.all(executors.map(executor => executor.close()));
    const path = relative(resolve(tmpdir()), resolve(base)); assert.ok(path.startsWith('zelos-inheritance-') && !path.startsWith('..') && !isAbsolute(path));
    await rm(base, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  const executor = (grants, userHome = home) => { const value = new LocalExecutor(join(base, 'state-' + randomUUID()), grants, async () => { throw Error('Resources must not request shell approval'); }, { userHome, userAgentsHome: join(base, '.agents') }); executors.push(value); return value; };
  const read = async (cwd = root, boundary = cwd) => {
    const child = { id: randomUUID(), name: 'Child', root: cwd }, parent = { id: randomUUID(), name: 'Parent', root: boundary };
    const value = executor([child, parent]);
    const result = await value.execute({ version: 2, id: randomUUID(), taskId: randomUUID(), runId: randomUUID(), workspaceId: child.id, tool: 'workspace_resources', args: {}, deadline: null });
    assert.equal(result.status, 'completed', JSON.stringify(result.error)); return compileWorkspaceResources(result.result, 'desktop');
  };
  const nativeRules = cwd => loadProjectContextFiles({ cwd, agentDir: home }).filter(file => !relative(base, file.path).startsWith('..')).map(file => file.content);
  return { base, root, home, read, executor, nativeRules };
}

test('authorized ancestors and personal rule precedence match the installed Pi loader', async t => {
  const f = await fixture(t), child = join(f.root, 'packages', 'app'); await mkdir(child, { recursive: true });
  await writeFile(join(f.home, 'AGENTS.override.md'), 'PERSONAL_OVERRIDE'); await writeFile(join(f.home, 'AGENTS.md'), 'PERSONAL_SHADOWED');
  await writeFile(join(f.root, 'AGENTS.md'), 'REPO_RULE'); await writeFile(join(f.root, 'packages', 'CLAUDE.md'), 'PACKAGE_RULE');
  await writeFile(join(child, 'AGENTS.override.md'), 'APP_OVERRIDE'); await writeFile(join(child, 'AGENTS.md'), 'APP_SHADOWED');
  const value = await f.read(child, f.root);
  assert.deepEqual(value.agentsFiles.map(file => file.content), f.nativeRules(child));
  assert.deepEqual(value.agentsFiles.map(file => file.path), ['$ZELOS_HOME/AGENTS.override.md', '../../AGENTS.md', '../CLAUDE.md', 'AGENTS.override.md']);
  assert.deepEqual(value.metadata.agents.map(file => file.source), ['user', 'ancestor', 'ancestor', 'project']);
  const scoped = await f.read(child); assert.deepEqual(scoped.agentsFiles.map(file => file.content), ['PERSONAL_OVERRIDE', 'APP_OVERRIDE']);
  await writeFile(join(child, 'AGENTS.override.md'), 'CHANGED'); assert.equal(value.agentsFiles.at(-1).content, 'APP_OVERRIDE');
});

test('resource inheritance does not widen ordinary file access and stops after parent grant revocation', async t => {
  const f = await fixture(t), child = join(f.root, 'child'); await mkdir(child); await writeFile(join(f.root, 'AGENTS.md'), 'PARENT'); await writeFile(join(child, 'AGENTS.md'), 'CHILD');
  const own = { id: randomUUID(), root: child, name: 'Child' }, parent = { id: randomUUID(), root: f.root, name: 'Parent' }, executor = f.executor([own, parent]);
  const call = (tool = 'workspace_resources', args = {}) => executor.execute({ version: 2, id: randomUUID(), taskId: randomUUID(), runId: randomUUID(), workspaceId: own.id, tool, args, deadline: null });
  assert.deepEqual(compileWorkspaceResources((await call()).result, 'desktop').agentsFiles.map(file => file.content), ['PARENT', 'CHILD']);
  const denied = await call('read', { path: '../AGENTS.md' }); assert.equal(denied.status, 'failed'); assert.match(denied.error.message, /授权目录/);
  executor.revokeGrant(parent.id); assert.deepEqual(compileWorkspaceResources((await call()).result, 'desktop').agentsFiles.map(file => file.content), ['CHILD']);
  executor.revokeGrant(own.id); assert.equal((await call()).status, 'failed');
});

test('real nested and sibling Git worktrees follow Pi context shadowing and filename semantics', async t => {
  const f = await fixture(t); await git(f.root, 'init', '-q'); await git(f.root, 'commit', '--allow-empty', '-m', 'fixture');
  const tree = join(f.root, 'trees', 'feature'), child = join(tree, 'src');
  await git(f.root, 'worktree', 'add', '-q', '-b', 'feature', tree); await mkdir(child);
  await writeFile(join(f.root, 'AGENTS.md'), 'MAIN_RULE'); await writeFile(join(tree, 'AGENTS.md'), 'WORKTREE_RULE'); await writeFile(join(child, 'CLAUDE.md'), 'SUBDIR_RULE');
  let value = await f.read(child, f.root);
  assert.deepEqual(value.agentsFiles.map(file => file.content), f.nativeRules(child)); assert.deepEqual(value.agentsFiles.map(file => file.content), ['WORKTREE_RULE', 'SUBDIR_RULE']);
  await rm(join(tree, 'AGENTS.md')); await writeFile(join(tree, 'CLAUDE.md'), 'DIFFERENT_BASENAME');
  value = await f.read(child, f.root); assert.deepEqual(value.agentsFiles.map(file => file.content), f.nativeRules(child)); assert.equal(value.agentsFiles[0].content, 'MAIN_RULE');
  await rm(join(tree, 'CLAUDE.md')); value = await f.read(child, f.root); assert.deepEqual(value.agentsFiles.map(file => file.content), f.nativeRules(child));
  const sibling = join(f.base, 'sibling'); await git(f.root, 'worktree', 'add', '-q', '-b', 'sibling', sibling);
  await writeFile(join(f.base, 'AGENTS.md'), 'COMMON_PARENT'); await writeFile(join(sibling, 'AGENTS.md'), 'SIBLING_RULE');
  value = await f.read(sibling, f.base); assert.deepEqual(value.agentsFiles.map(file => file.content), f.nativeRules(sibling)); assert.deepEqual(value.agentsFiles.map(file => file.content), ['COMMON_PARENT', 'SIBLING_RULE']);
});

test('out-of-bound worktree metadata cannot suppress authorized parent instructions', async t => {
  const f = await fixture(t), tree = join(f.root, 'tree'), metadata = join(f.base, 'private-git'); await mkdir(tree); await mkdir(metadata);
  await writeFile(join(f.root, 'AGENTS.md'), 'KEEP_PARENT'); await writeFile(join(tree, 'AGENTS.md'), 'TREE');
  await writeFile(join(tree, '.git'), 'gitdir: ' + metadata); await writeFile(join(metadata, 'commondir'), join(f.root, '.git')); await mkdir(join(f.root, '.git'));
  assert.deepEqual((await f.read(tree, f.root)).agentsFiles.map(file => file.content), ['KEEP_PARENT', 'TREE']);
  // A bare common directory is not the main checkout, even when nested.
  const bare = join(f.root, '.bare'), entry = join(bare, 'worktrees', 'fixture'); await mkdir(entry, { recursive: true });
  await writeFile(join(tree, '.git'), 'gitdir: ' + entry); await writeFile(join(entry, 'commondir'), '../..');
  assert.deepEqual((await f.read(tree, f.root)).agentsFiles.map(file => file.content), ['KEEP_PARENT', 'TREE']);
});

test('system slots match native Pi discovery and template collisions follow personal-before-project precedence', async t => {
  const f = await fixture(t); await mkdir(join(f.home, 'prompts')); await mkdir(join(f.root, '.pi', 'prompts'), { recursive: true });
  await writeFile(join(f.home, 'SYSTEM.md'), 'USER_SYSTEM'); await writeFile(join(f.home, 'APPEND_SYSTEM.md'), 'USER_APPEND');
  await writeFile(join(f.root, '.pi', 'SYSTEM.md'), 'PROJECT_SYSTEM');
  await writeFile(join(f.home, 'prompts', 'review.md'), '---\ndescription: Personal review command\n---\nUser review $1'); await writeFile(join(f.root, '.pi', 'prompts', 'review.md'), 'Project review $1');
  await writeFile(join(f.root, '.pi', 'prompts', 'local.md'), 'Local $1');
  const native = new DefaultResourceLoader({ cwd: f.root, agentDir: f.home, settingsManager: SettingsManager.inMemory({}, { projectTrusted: true }), noExtensions: true, noSkills: true, noThemes: true });
  await native.reload(); let value = await f.read();
  assert.equal(value.systemPrompt.content, native.getSystemPrompt()); assert.deepEqual([value.appendSystemPrompt.content], native.getAppendSystemPrompt());
  assert.deepEqual(value.prompts.map(({ name, content }) => ({ name, content })), [{ name: 'review', content: 'User review $1' }, { name: 'local', content: 'Local $1' }]);
  assert.deepEqual(value.prompts.map(prompt => prompt.name).sort(), native.getPrompts().prompts.map(prompt => prompt.name).sort());
  assert.equal(value.metadata.diagnostics[0].severity, 'warning');
  assert.doesNotMatch(JSON.stringify(value.metadata), /PROJECT_SYSTEM|USER_APPEND|User review/);
  await writeFile(join(f.root, '.pi', 'APPEND_SYSTEM.md'), 'PROJECT_APPEND'); await rm(join(f.root, '.pi', 'SYSTEM.md')); await native.reload(); value = await f.read();
  assert.equal(value.systemPrompt.content, native.getSystemPrompt()); assert.deepEqual([value.appendSystemPrompt.content], native.getAppendSystemPrompt());
  assert.equal(value.systemPrompt.content, 'USER_SYSTEM'); assert.equal(value.appendSystemPrompt.content, 'PROJECT_APPEND');
});

test('invalid project system files and linked personal resources never silently choose a fallback', async t => {
  const f = await fixture(t); await mkdir(join(f.root, '.pi')); await writeFile(join(f.home, 'SYSTEM.md'), 'USER_FALLBACK');
  await writeFile(join(f.root, '.pi', 'SYSTEM.md'), Buffer.from([0xff, 0xfe]));
  let value = await f.read(); assert.equal(value.systemPrompt, undefined); assert.ok(value.metadata.diagnostics.some(item => item.path === '.pi/SYSTEM.md'));
  await rm(join(f.root, '.pi', 'SYSTEM.md')); await rm(join(f.home, 'SYSTEM.md'));
  const outside = join(f.base, 'private'); await mkdir(outside); await writeFile(join(outside, 'secret.md'), 'DO_NOT_READ');
  await symlink(outside, join(f.home, 'prompts'), process.platform === 'win32' ? 'junction' : 'dir');
  value = await f.read(); assert.equal(value.prompts.length, 0); assert.ok(value.metadata.diagnostics.some(item => item.path === '$ZELOS_HOME/prompts'));
  assert.doesNotMatch(JSON.stringify(value), /DO_NOT_READ/);
  const cloud = compileWorkspaceResources(await readWorkspaceResources(path => workspacePath(f.root, path)), 'cloud'); assert.equal(cloud.agentsFiles.length, 0);
});

test('snapshot validation rejects forged scope, slots, duplicated rules, NUL and tampered hashes; old executors remain readable', () => {
  const empty = { version: 2, agents: [], templates: [], diagnostics: [] };
  assert.throws(() => compileWorkspaceResources({ ...empty, agents: [textFile('../AGENTS.md', 'parent')] }, 'cloud'), /路径无效/);
  assert.throws(() => compileWorkspaceResources({ ...empty, agents: [textFile('../secrets.txt', 'secret')] }, 'desktop'), /路径无效/);
  assert.throws(() => compileWorkspaceResources({ ...empty, agents: [textFile('AGENTS.md', 'a'), textFile('CLAUDE.md', 'b')] }, 'desktop'), /路径无效/);
  assert.throws(() => compileWorkspaceResources({ ...empty, systemPrompt: textFile('.pi/APPEND_SYSTEM.md', 'wrong slot') }, 'desktop'), /路径无效/);
  assert.throws(() => compileWorkspaceResources({ ...empty, systemPrompt: textFile('.pi/SYSTEM.md', 'bad\0text') }, 'desktop'), /大小无效/);
  assert.throws(() => compileWorkspaceResources({ ...empty, appendSystemPrompt: { ...textFile('.pi/APPEND_SYSTEM.md', 'original'), content: 'tampered' } }, 'desktop'), /校验失败/);
  assert.throws(() => compileWorkspaceResources({ ...empty, version: 1, agents: [textFile('../AGENTS.md', 'parent')] }, 'desktop'), /路径无效/);
  const legacy = compileWorkspaceResources({ ...empty, version: 1, agents: [textFile('$ZELOS_HOME/AGENTS.md', 'user'), textFile('AGENTS.md', 'project')] }, 'desktop');
  assert.deepEqual(legacy.agentsFiles.map(file => file.content), ['user', 'project']);
});
