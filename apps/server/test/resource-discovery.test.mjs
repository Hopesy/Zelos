import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DefaultResourceLoader, SettingsManager } from '@earendil-works/pi-coding-agent';
import { readWorkspaceResources, compileWorkspaceResources } from '../dist/workspace-resources.js';
import { SkillPackagesService } from '../dist/skill-packages.js';
import { LocalExecutor } from '../dist/executor/local.js';
import { localSkillExpander } from '../dist/local-skills.js';
import { workspacePath } from '../dist/workspace.js';
import { builtinSkillNames } from '../dist/builtin-skills.js';

const skill = (name, body = name, manual = false) => `---\n${name ? 'name: ' + name + '\n' : ''}description: Inspect ${name || 'fallback'}\n${manual ? 'disable-model-invocation: true\n' : ''}---\n${body}`;
function discoveredSkills(loaded) {
  assert.deepEqual(loaded.bundles.filter(item => item.builtin).map(item => item.name).sort(), [...builtinSkillNames].sort());
  for (const name of builtinSkillNames) assert.equal(loaded.skills.filter(item => item.name === name).length, 1);
  return loaded.skills.filter(item => !builtinSkillNames.includes(item.name));
}
async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), 'zelos-discovery-')), root = join(base, 'repo'), home = join(base, '.zelos'), outputs = join(base, 'outputs');
  await mkdir(root); await mkdir(home); await mkdir(outputs);
  const write = async (path, text) => { const target = join(base, path); await mkdir(join(target, '..'), { recursive: true }); await writeFile(target, text); };
  const executors = [];
  t.after(async () => { await Promise.all(executors.map(executor => executor.close())); const path = relative(resolve(tmpdir()), resolve(base)); assert.ok(path.startsWith('zelos-discovery-') && !path.startsWith('..') && !isAbsolute(path)); await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const packages = new SkillPackagesService({ rows: async () => [] }, { dataDir: base });
  const compiled = async (cwd = root, boundary = root) => compileWorkspaceResources(await readWorkspaceResources(path => workspacePath(cwd, path), undefined, home,
    { cwd, boundary, guard: async path => path === boundary ? boundary : workspacePath(boundary, relative(boundary, path).replaceAll('\\', '/')) }, join(base, '.agents')), 'desktop');
  const native = async cwd => { const loader = new DefaultResourceLoader({ cwd, agentDir: home, settingsManager: SettingsManager.inMemory({}, { projectTrusted: true }), noExtensions: true, noThemes: true }); await loader.reload(); return loader; };
  return { base, root, home, outputs, write, packages, compiled, native, executors };
}

test('skill discovery preserves Pi/agents markdown rules with Zelos directory precedence and inherited Git boundary', async t => {
  const f = await fixture(t);
  await f.write('repo/.git/HEAD', 'ref: refs/heads/main\n');
  await f.write('repo/apps/work/.pi/skills/flat.md', skill('flat-pi'));
  await f.write('repo/apps/work/.pi/skills/nested/readme.md', skill('not-pi-nested'));
  await f.write('repo/apps/work/.pi/skills/priority/SKILL.md', skill('priority', 'PROJECT_SHADOWED'));
  await f.write('repo/apps/work/.agents/skills/flat.md', skill('not-agents-root'));
  await f.write('repo/apps/work/.agents/skills/nested/readme.md', skill('agents-markdown'));
  await f.write('repo/apps/work/.agents/skills/group/fallback/SKILL.md', skill('', 'FALLBACK_PARENT', true));
  await f.write('repo/apps/.agents/skills/priority/SKILL.md', skill('priority', 'ANCESTOR_SHADOWED'));
  await f.write('repo/.agents/skills/repo-skill/SKILL.md', skill('repo-skill'));
  await f.write('.agents/skills/outside-repo/SKILL.md', skill('user-agents'));
  await f.write('.zelos/skills/priority/SKILL.md', skill('priority', 'PERSONAL_FIRST'));
  const cwd = join(f.root, 'apps/work'), resources = await f.compiled(cwd, f.base);
  const actual = await f.packages.forTask('test', f.outputs, randomUUID(), resources.discoveredSkills), expected = (await f.native(cwd)).getSkills().skills.filter(skill => skill.filePath.startsWith(f.base));
  // The fixture's sibling .agents is our explicit personal root; Pi's actual
  // OS home is outside this isolated fixture and is deliberately not copied.
  const selected = discoveredSkills(actual).filter(item => item.name !== 'user-agents').map(item => item.name);
  assert.deepEqual([...selected].sort(), expected.map(item => item.name).sort());
  assert.deepEqual(selected, ['priority', 'fallback', 'agents-markdown', 'flat-pi', 'repo-skill']);
  assert.equal(actual.skills.find(item => item.name === 'fallback').disableModelInvocation, true);
  // Personal skills precede project skills; discovery membership still matches Pi.
  assert.match(await readFile(actual.skills.find(item => item.name === 'priority').filePath, 'utf8'), /PERSONAL_FIRST/);
  assert.ok(actual.diagnostics.some(item => item.path.startsWith('../') && item.message.includes('同名技能')));
  assert.ok(resources.metadata.skills.some(item => item.name === 'repo-skill' && item.source === 'ancestor'));
  assert.ok(resources.metadata.skills.some(item => item.name === 'user-agents' && item.source === 'user'));
  assert.ok(!JSON.stringify(resources.metadata).includes('FALLBACK_PARENT'));
});

test('ignore files, nested rule prefixes and root SKILL.md short-circuit match native discovery; references remain complete and immutable', async t => {
  const f = await fixture(t);
  await f.write('repo/.pi/skills/.gitignore', 'ignored/\n*.md\n!top.md\n');
  await f.write('repo/.pi/skills/top.md', skill('top'));
  await f.write('repo/.pi/skills/skip.md', skill('skip'));
  await f.write('repo/.pi/skills/ignored/SKILL.md', skill('ignored'));
  await f.write('repo/.agents/skills/.fdignore', 'skip/\n');
  await f.write('repo/.agents/skills/skip/SKILL.md', skill('skip-agents'));
  await f.write('repo/.agents/skills/outer/.ignore', 'excluded/\n');
  await f.write('repo/.agents/skills/outer/excluded/SKILL.md', skill('excluded'));
  await f.write('repo/.agents/skills/outer/valid/SKILL.md', skill('valid', 'Read references/note.txt then scripts/check.js'));
  await f.write('repo/.agents/skills/outer/valid/references/note.txt', 'REFERENCE_ORIGINAL');
  await f.write('repo/.agents/skills/outer/valid/scripts/check.js', 'console.log("SCRIPT_ORIGINAL")');
  await f.write('repo/.agents/skills/outer/valid/nested/SKILL.md', skill('nested-not-discovered'));
  await f.write('repo/.pi/prompts/.ignore', 'ignored.md\n'); await f.write('repo/.pi/prompts/ignored.md', 'SKIP'); await f.write('repo/.pi/prompts/visible.md', 'KEEP');
  const resources = await f.compiled(), loader = await f.native(f.root), snapshot = await f.packages.forTask('test', f.outputs, randomUUID(), resources.discoveredSkills);
  const selected = discoveredSkills(snapshot).map(item => item.name);
  assert.deepEqual([...selected].sort(), loader.getSkills().skills.filter(item => item.filePath.startsWith(f.base)).map(item => item.name).sort());
  assert.deepEqual(selected, ['valid', 'top']);
  assert.deepEqual(resources.prompts.map(item => item.name), ['visible']);
  const valid = snapshot.skills.find(item => item.name === 'valid'); assert.ok(valid);
  await f.write('repo/.agents/skills/outer/valid/references/note.txt', 'REFERENCE_CHANGED');
  assert.equal(await readFile(join(valid.baseDir, 'references/note.txt'), 'utf8'), 'REFERENCE_ORIGINAL');
  assert.equal(await readFile(join(valid.baseDir, 'scripts/check.js'), 'utf8'), 'console.log("SCRIPT_ORIGINAL")');
  const next = await f.packages.forTask('test', f.outputs, randomUUID(), (await f.compiled()).discoveredSkills);
  assert.notEqual(next.skills.find(item => item.name === 'valid').baseDir, valid.baseDir);
});

test('automatic local snapshots preserve standalone entrypoints, references, command approval and tamper/revoke checks', async t => {
  const f = await fixture(t);
  await f.write('repo/.agents/skills/review/notes.md', skill('review', 'Read refs.txt and run check.js', true));
  await f.write('repo/.agents/skills/review/refs.txt', 'REFERENCE_LOCAL'); await f.write('repo/.agents/skills/review/check.js', 'console.log("AUTO_SCRIPT_LOCAL")');
  const grant = { id: randomUUID(), root: f.root, name: 'Local' }, state = join(f.base, 'state'), taskId = randomUUID(), runId = randomUUID(); let approvals = 0;
  const executor = new LocalExecutor(state, [grant], async () => ++approvals > 1, { userHome: f.home, userAgentsHome: join(f.base, '.agents') }); f.executors.push(executor);
  const call = (tool, args = {}) => ({ version: 2, id: randomUUID(), workspaceId: grant.id, taskId, runId, tool, args, deadline: null });
  const response = await executor.execute(call('workspace_resources')); assert.equal(response.status, 'completed', JSON.stringify(response.error));
  const resources = compileWorkspaceResources(response.result, 'desktop'), packages = await f.packages.forTask('test', f.outputs, runId, resources.discoveredSkills);
  const bundle = packages.bundles[0], installed = await executor.execute(call('install_skill', bundle)); assert.equal(installed.status, 'completed', JSON.stringify(installed.error));
  assert.ok(installed.result.filePath.endsWith('notes.md')); assert.equal(approvals, 0);
  const expand = localSkillExpander([{ ...packages.skills[0], ...installed.result }], new Map([['review', Buffer.from(bundle.files.find(file => file.path === bundle.entryPath).data, 'base64').toString('utf8')]]));
  assert.match(expand('/skill:review inspect'), /Read refs.txt and run check.js/);
  const read = await executor.execute(call('read', { path: join(installed.result.baseDir, 'refs.txt') })); assert.match(JSON.stringify(read), /REFERENCE_LOCAL/);
  const quote = text => "'" + text.replaceAll("'", process.platform === 'win32' ? "''" : "'\\''") + "'";
  const command = `${process.platform === 'win32' ? '& ' : ''}${quote(process.execPath)} ${quote(join(installed.result.baseDir, 'check.js'))}`;
  const tool = process.platform === 'win32' ? 'powershell' : 'bash';
  assert.match((await executor.execute(call(tool, { command }))).error.message, /拒绝/);
  assert.match(JSON.stringify(await executor.execute(call(tool, { command }))), /AUTO_SCRIPT_LOCAL/); assert.equal(approvals, 2);
  assert.match((await executor.execute(call('write', { path: installed.result.filePath, content: 'overwrite' }))).error.message, /只读/);
  await writeFile(join(installed.result.baseDir, 'check.js'), 'tampered');
  assert.match((await executor.execute(call(tool, { command }))).error.message, /缺失或被修改/); assert.equal(approvals, 2);
  executor.setGrants([]); assert.equal((await executor.execute(call('workspace_resources'))).status, 'failed');
});

test('broken UTF-8, unsafe snapshots and links produce diagnostics without copying outside files', async t => {
  const f = await fixture(t); await f.write('repo/.agents/skills/broken/SKILL.md', Buffer.from([0xff]));
  await f.write('private/secret.txt', 'PRIVATE_NEVER_COPY'); await mkdir(join(f.root, '.pi/skills'), { recursive: true });
  await symlink(join(f.base, 'private'), join(f.root, '.pi/skills/link'), process.platform === 'win32' ? 'junction' : 'dir');
  let value = await f.compiled(); assert.ok(value.metadata.diagnostics.some(item => item.path.includes('broken'))); assert.ok(value.metadata.diagnostics.some(item => item.path.includes('link'))); assert.ok(!JSON.stringify(value).includes('PRIVATE_NEVER_COPY'));
  await f.write('repo/.agents/skills/valid/SKILL.md', skill('valid'));
  const raw = await readWorkspaceResources(path => workspacePath(f.root, path)); raw.skills[0].path = '../.agents/skills/valid/SKILL.md';
  assert.throws(() => compileWorkspaceResources(raw, 'cloud'), /路径无效/);
  raw.skills[0].path = '.agents/skills/valid/SKILL.md'; raw.skills[0].entryPath = '../SKILL.md'; assert.throws(() => compileWorkspaceResources(raw, 'cloud'), /路径无效/);
  raw.skills[0].entryPath = 'SKILL.md'; raw.skills[0].files[0].data = Buffer.from([0xff]).toString('base64'); assert.throws(() => compileWorkspaceResources(raw, 'cloud'), /encoded data|UTF-8/);
  await f.write('repo/.agents/skills/valid/ref.txt', 'REFERENCE');
  const changed = await readWorkspaceResources(async path => {
    if (path.endsWith('/ref.txt')) throw Object.assign(Error('removed during scan'), { code: 'ENOENT' });
    return workspacePath(f.root, path);
  });
  assert.ok(changed.diagnostics.some(item => item.path.includes('valid') && item.message.includes('变化')));
  assert.ok(!changed.skills.some(item => item.path.includes('valid')));
});
