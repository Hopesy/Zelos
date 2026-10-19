import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DefaultResourceLoader, SettingsManager } from '@earendil-works/pi-coding-agent';
import { readWorkspaceResources, compileWorkspaceResources } from '../dist/workspace-resources.js';
import { SkillPackagesService } from '../dist/skill-packages.js';
import { LocalExecutor } from '../dist/executor/local.js';
import { workspacePath } from '../dist/workspace.js';
import { builtinSkillNames } from '../dist/builtin-skills.js';

const definition = (name, source = name) => `---\nname: ${name}\ndescription: ${source}\n---\nBODY_${source}`;
async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), 'zelos-resource-settings-')), cwd = join(base, 'repo'), home = join(base, '.zelos'), agents = join(base, '.agents');
  await mkdir(cwd); await mkdir(home); await mkdir(agents);
  const write = async (path, value) => { const target = join(base, path); await mkdir(join(target, '..'), { recursive: true }); await writeFile(target, typeof value === 'object' && !Buffer.isBuffer(value) ? JSON.stringify(value) : value); };
  const executors = [];
  t.after(async () => { await Promise.all(executors.map(item => item.close())); const rel = relative(resolve(tmpdir()), resolve(base)); assert.ok(rel.startsWith('zelos-resource-settings-') && !rel.startsWith('..') && !isAbsolute(rel)); await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const snapshot = () => readWorkspaceResources(path => workspacePath(cwd, path), undefined, home, undefined, agents);
  const actual = async (rows = []) => {
    const value = compileWorkspaceResources(await snapshot(), 'desktop');
    const packages = new SkillPackagesService({ rows: async () => rows }, { dataDir: base });
    return { ...value, loaded: await packages.forTask('test', join(base, 'output'), randomUUID(), value.discoveredSkills) };
  };
  const native = async () => {
    const loader = new DefaultResourceLoader({ cwd, agentDir: home, settingsManager: SettingsManager.create(cwd, home, { projectTrusted: true }), noExtensions: true, noThemes: true });
    await loader.reload();
    return { skills: loader.getSkills().skills.filter(item => item.filePath.startsWith(base)), prompts: loader.getPrompts().prompts.filter(item => item.filePath.startsWith(base)) };
  };
  return { base, cwd, home, agents, write, snapshot, actual, native, executors };
}
const skills = values => values.map(({ name, description }) => ({ name, description }));
const prompts = values => values.map(({ name, content }) => ({ name, content }));
function configuredSkills(loaded) {
  assert.deepEqual(loaded.bundles.filter(item => item.builtin).map(item => item.name).sort(), [...builtinSkillNames].sort());
  for (const name of builtinSkillNames) assert.equal(loaded.skills.filter(item => item.name === name).length, 1);
  return loaded.skills.filter(item => !builtinSkillNames.includes(item.name));
}

test('configured sources retain Pi discovery with documented personal-before-project precedence', async t => {
  const f = await fixture(t);
  await f.write('repo/.pi/settings.json', {
    skills: ['../extra', '../standalone/notes.md', 'skills/disabled/SKILL.md', '!blocked', '+../extra/blocked', '-../extra/blocked', '!skills/disabled'],
    prompts: ['../prompt-extra', '../prompt-single/single.md', 'prompts/disabled.md', '!disabled.md', '!skip.md', '+../prompt-extra/deep/skip.md', '-../prompt-extra/deep/skip.md'],
    packages: [join(f.base, 'package')],
  });
  await f.write('.zelos/settings.json', { skills: ['extra'], prompts: ['extra-prompts'], desktop: { serverUrl: 'http://unrelated.invalid', token: 'DO_NOT_FORWARD' } });
  const sources = [
    ['repo/extra/priority/SKILL.md', 'priority', 'PROJECT_EXPLICIT'], ['repo/.pi/skills/priority/SKILL.md', 'priority', 'PROJECT_AUTO_SHADOWED'],
    ['repo/.pi/skills/project-auto/SKILL.md', 'project-auto', 'PROJECT_AUTO'], ['.zelos/extra/project-auto/SKILL.md', 'project-auto', 'USER_EXPLICIT_SHADOWED'],
    ['.zelos/extra/user-explicit/SKILL.md', 'user-explicit', 'USER_EXPLICIT'], ['.zelos/skills/user-explicit/SKILL.md', 'user-explicit', 'USER_AUTO_SHADOWED'],
    ['.zelos/skills/user-auto/SKILL.md', 'user-auto', 'USER_AUTO'], ['repo/standalone/notes.md', 'standalone', 'STANDALONE'],
    ['repo/extra/blocked/SKILL.md', 'blocked', 'BLOCKED'], ['repo/.pi/skills/disabled/SKILL.md', 'disabled', 'DISABLED'],
    ['package/skills/user-auto/SKILL.md', 'user-auto', 'PACKAGE_SHADOWED'], ['package/skills/package-only/SKILL.md', 'package-only', 'PACKAGE'],
  ];
  for (const [path, name, source] of sources) await f.write(path, definition(name, source));
  await f.write('repo/standalone/reference.txt', 'STANDALONE_REFERENCE');
  for (const [path, text] of [
    ['repo/prompt-extra/review.md', 'PROJECT_EXPLICIT $1'], ['repo/prompt-extra/deep/nested.md', 'RECURSIVE $1'],
    ['repo/prompt-extra/deep/skip.md', 'BLOCKED'], ['repo/.pi/prompts/review.md', 'PROJECT_AUTO_SHADOWED'],
    ['repo/.pi/prompts/disabled.md', 'DISABLED'], ['repo/.pi/prompts/default.md', 'PROJECT_AUTO'],
    ['repo/.pi/prompts/deep/nondefault.md', 'DO_NOT_RECURSE_DEFAULTS'], ['repo/prompt-single/single.md', 'SINGLE $1'],
    ['.zelos/extra-prompts/default.md', 'USER_EXPLICIT_SHADOWED'], ['.zelos/extra-prompts/personal.md', 'USER_EXPLICIT'],
    ['.zelos/prompts/personal.md', 'USER_AUTO_SHADOWED'], ['.zelos/prompts/personal-auto.md', 'USER_AUTO'],
  ]) await f.write(path, text);
  const rows = ['user-auto', 'package-only'].map(name => ({ name, package_files: [{ path: 'SKILL.md', data: Buffer.from(definition(name, name === 'user-auto' ? 'PACKAGE_SHADOWED' : 'PACKAGE')).toString('base64') }] }));
  const actual = await f.actual(rows), expected = await f.native();
  const byName=(a,b)=>a.name.localeCompare(b.name);
  // Zelos intentionally follows Claude's personal > project selection rather
  // than Pi's project > personal order; discovery/filter membership still agrees.
  assert.deepEqual(skills(configuredSkills(actual.loaded)).sort(byName), skills(expected.skills).map(item=>item.name==='project-auto'?{...item,description:'USER_EXPLICIT_SHADOWED'}:item).sort(byName));
  assert.deepEqual(configuredSkills(actual.loaded).slice(0,3).map(item=>item.name),['project-auto','user-explicit','user-auto']);
  assert.deepEqual(prompts(actual.prompts).sort(byName), prompts(expected.prompts).map(item=>item.name==='default'?{...item,content:'USER_EXPLICIT_SHADOWED'}:item).sort(byName));
  assert.ok(actual.loaded.diagnostics.some(item => item.path === 'package:user-auto'));
  assert.equal(actual.metadata.skills.find(item => item.name === 'user-explicit').source, 'user');
  assert.equal(await readFile(join(actual.loaded.skills.find(item => item.name === 'standalone').baseDir, 'reference.txt'), 'utf8'), 'STANDALONE_REFERENCE');
  assert.doesNotMatch(JSON.stringify(actual.metadata), /DO_NOT_FORWARD|unrelated\.invalid|BODY_|BLOCKED|DISABLED/);
  const before = await f.snapshot();
  await f.write('.zelos/settings.json', { skills: ['extra'], prompts: ['extra-prompts'], desktop: { windowWidth: 1234 } });
  assert.equal(compileWorkspaceResources(await f.snapshot(), 'desktop').metadata.version, compileWorkspaceResources(before, 'desktop').metadata.version);
});

test('glob filters, exact override order, per-scope rules and ignored explicit files follow native settings semantics', async t => {
  const f = await fixture(t);
  for (const name of ['keep', 'drop', 'blocked']) {
    await f.write(`repo/extra/${name}/SKILL.md`, definition(name));
    await f.write(`repo/.pi/skills/${name}-auto/SKILL.md`, definition(name + '-auto'));
    await f.write(`.zelos/skills/${name}-user/SKILL.md`, definition(name + '-user'));
  }
  await f.write('repo/.pi/skills/.ignore', 'keep-auto/\n');
  await f.write('repo/.pi/prompts/.ignore', 'ignored.md\n');
  await f.write('repo/.pi/prompts/ignored.md', 'EXPLICIT_BYPASSES_DISCOVERY_IGNORE');
  await f.write('repo/.pi/prompts/auto.md', 'AUTO_PROMPT');
  const combinations = [
    ['../extra', '*keep*'],
    ['../extra', '!*', '+../extra/keep', '+skills/drop-auto', '-skills/drop-auto'],
    ['../extra', '-../extra/blocked', '!blocked', '+../extra/blocked'],
    ['../extra', '!keep', '+keep'], // A basename is not an exact parent path.
    ['skills/keep-auto/SKILL.md', '!keep-auto', '+./skills/keep-auto/SKILL.md'],
    ['../extra', '!keep', '+' + join(f.cwd, 'extra', 'keep')],
    ...(process.platform === 'win32' ? [['skills/keep-auto/skill.md']] : []),
  ];
  for (const configured of combinations) {
    await f.write('repo/.pi/settings.json', { skills: configured, prompts: ['prompts/ignored.md'] });
    await f.write('.zelos/settings.json', { skills: ['!drop-user'] });
    const actual = await f.actual(), expected = await f.native();
    assert.deepEqual(skills(configuredSkills(actual.loaded)).sort((a,b)=>a.name.localeCompare(b.name)), skills(expected.skills).sort((a,b)=>a.name.localeCompare(b.name)), JSON.stringify(configured));
    assert.deepEqual(prompts(actual.prompts), prompts(expected.prompts));
  }
  // An automatic .agents root has its own baseDir, independent of .pi.
  await f.write('repo/.agents/skills/agents-keep/SKILL.md', definition('agents-keep'));
  await f.write('repo/.agents/skills/agents-drop/SKILL.md', definition('agents-drop'));
  await f.write('repo/.pi/settings.json', { skills: ['!agents-*', '+skills/agents-keep'] });
  const selected = configuredSkills((await f.actual()).loaded), expected = (await f.native()).skills;
  const byName = (a, b) => a.name.localeCompare(b.name);
  assert.deepEqual(skills([...selected].sort(byName)), skills([...expected].sort(byName)));
  assert.deepEqual(selected.map(item => item.name), ['blocked-user', 'keep-user', 'agents-keep', 'blocked-auto', 'drop-auto']);
});

test('absolute and tilde paths reuse existing grants; cloud escape, symlinks, malformed settings and revoked grants never read outside resources', async t => {
  const f = await fixture(t);
  await f.write('external/skill/SKILL.md', definition('external', 'EXTERNAL_SECRET'));
  await f.write('external/prompts/extra.md', 'EXTERNAL_PROMPT');
  await f.write('repo/.pi/skills/default/SKILL.md', definition('default'));
  await f.write('repo/.pi/settings.json', { skills: [join(f.base, 'external/skill')], prompts: [join(f.base, 'external/prompts')] });
  let value = await f.actual(); assert.deepEqual(configuredSkills(value.loaded).map(item => item.name), ['default']); assert.equal(value.metadata.diagnostics.length, 2);
  assert.doesNotMatch(JSON.stringify(value), /EXTERNAL_SECRET|EXTERNAL_PROMPT/);
  const primary = { id: randomUUID(), root: f.cwd, name: 'Project' }, external = { id: randomUUID(), root: join(f.base, 'external'), name: 'Shared' };
  const executor = new LocalExecutor(join(f.base, 'state'), [primary, external], async () => { throw Error('Reading resources never asks to run code'); }, { userHome: f.home, userAgentsHome: f.agents }); f.executors.push(executor);
  const call = () => ({ version: 2, id: randomUUID(), taskId: randomUUID(), workspaceId: primary.id, runId: randomUUID(), tool: 'workspace_resources', args: {}, deadline: null });
  let receipt = await executor.execute(call()); assert.equal(receipt.status, 'completed', JSON.stringify(receipt));
  value = compileWorkspaceResources(receipt.result, 'desktop'); assert.ok(value.metadata.skills.some(item => item.name === 'external')); assert.equal(value.prompts[0].content, 'EXTERNAL_PROMPT');
  executor.setGrants([primary]); receipt = await executor.execute(call()); value = compileWorkspaceResources(receipt.result, 'desktop');
  assert.ok(value.metadata.diagnostics.length >= 2); assert.doesNotMatch(JSON.stringify(value), /EXTERNAL_SECRET|EXTERNAL_PROMPT/);
  await f.write('.zelos/extra/tilde/SKILL.md', definition('tilde'));
  await f.write('.zelos/settings.json', { skills: ['~/.zelos/extra/tilde'] });
  await f.write('repo/.pi/settings.json', { skills: ['../../external', '~/external', join(f.base, 'external')], prompts: ['../../external/prompts'] });
  const cloud = compileWorkspaceResources(await readWorkspaceResources(path => workspacePath(f.cwd, path)), 'cloud');
  assert.ok(cloud.metadata.diagnostics.length >= 4); assert.doesNotMatch(JSON.stringify(cloud), /EXTERNAL_SECRET|EXTERNAL_PROMPT|tilde/);
  await f.write('repo/.pi/settings.json', { skills: [] }); assert.ok((await f.actual()).loaded.skills.some(item => item.name === 'tilde'));
  await symlink(join(f.base, 'external'), join(f.cwd, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  await f.write('repo/.pi/settings.json', { skills: ['../linked'] }); assert.doesNotMatch(JSON.stringify(await f.actual()), /EXTERNAL_SECRET/);
  await f.write('repo/.pi/settings.json', { skills: false }); value = await f.actual();
  assert.ok(!value.loaded.skills.some(item => item.name === 'default'), 'Invalid rules must not silently re-enable all project resources');
  assert.ok(value.metadata.diagnostics.some(item => item.path === '.pi/settings.json'));
  await f.write('repo/.pi/settings.json', Buffer.from([0xff, 0xfe])); assert.ok((await f.actual()).metadata.diagnostics.length);
  const snapshot = await f.snapshot(); snapshot.skills[0].path = '$USER_RESOURCES/0123456789abcdef/extra/../SKILL.md';
  assert.throws(() => compileWorkspaceResources(snapshot, 'desktop'), /路径无效/);
});

test('disabled resources are filtered before reading their definitions or references, and configuration revisions alter the snapshot', async t => {
  const f = await fixture(t);
  await f.write('repo/.pi/skills/broken/SKILL.md', Buffer.from([0xff, 0xfe]));
  await f.write('repo/.pi/prompts/broken.md', Buffer.from([0xff, 0xfe]));
  await f.write('repo/.pi/settings.json', { skills: ['!broken'], prompts: ['!broken.md'] });
  const value = await f.actual(); assert.deepEqual(value.metadata.diagnostics, []); assert.deepEqual(configuredSkills(value.loaded), []);
  await f.write('repo/.pi/settings.json', { skills: ['!broken', '+skills/broken'], prompts: ['!broken.md', '+prompts/broken.md'] });
  const next = await f.actual(); assert.notEqual(next.metadata.version, value.metadata.version); assert.ok(next.metadata.diagnostics.length >= 2);
  await f.write('repo/.pi/settings.json', { skills: ['!broken', '-skills/broken'], prompts: ['!broken.md', '-prompts/broken.md'] });
  assert.deepEqual((await f.actual()).metadata.diagnostics, []);
});
