import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,relative,resolve,isAbsolute } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { LocalExecutor } from '../dist/executor/local.js';
import { skillChecksum } from '../dist/skill-bundle.js';
import { localSkillExpander } from '../dist/local-skills.js';
import { formatSkillsForPrompt } from '@earendil-works/pi-coding-agent';

const file = (path, text) => ({ path, data: Buffer.from(text).toString('base64') });
const files = [file('SKILL.md', '---\nname: verify-local\ndescription: Verify local reports\n---\nRead references/check.md then run scripts/check.js.'), file('references/check.md', 'local-reference-927'), file('scripts/check.js', 'console.log("local-script-927")')];
const bundle = (input = files) => ({ name: 'verify-local', files: input, checksum: skillChecksum(input) });
test('identical skill versions keep one path across concurrent runs and changed versions stay separate', async t => {
  const { executor, call, restart } = await fixture(t);
  const peer = restart();
  const runs = await Promise.all([executor, peer].map(instance => instance.execute({ ...call('install_skill', bundle()), runId: randomUUID(), taskId: randomUUID() })));
  for (const item of runs) assert.equal(item.status, 'completed', JSON.stringify(item.error));
  assert.equal(runs[0].result.filePath, runs[1].result.filePath);
  const changed = await executor.execute({ ...call('install_skill', bundle([...files, file('version.txt', 'new')])), runId: randomUUID() });
  assert.equal(changed.status, 'completed', JSON.stringify(changed.error));
  assert.notEqual(changed.result.filePath, runs[0].result.filePath);
});
test('compact Skill cache keeps Python sibling imports usable at desktop state depth', {skip:process.platform !== 'win32'}, async t => {
  const dir=await mkdtemp(join(tmpdir(),'skill-'));
  const root=join(dir,'workspace'),state=join(dir,'state','executors',randomUUID());await mkdir(root);
  const grant={id:randomUUID(),name:'native path',root},executor=new LocalExecutor(state,[grant],async()=>false);
  t.after(async()=>{await executor.close();await rm(dir,{recursive:true,force:true});});
  const source=[file('SKILL.md','---\nname: terminal-strip\ndescription: Native path regression\n---\nRun scripts/runtime.py.'),file('scripts/runtime.py','from runtime_support import value\nprint(value)'),file('scripts/runtime_support.py','value = "native-sibling-import-ok"')];
  const call={version:1,id:randomUUID(),taskId:randomUUID(),runId:randomUUID(),workspaceId:grant.id,tool:'install_skill',args:{name:'terminal-strip',files:source,checksum:skillChecksum(source)},deadline:Date.now()+20000};
  const installed=await executor.execute(call);assert.equal(installed.status,'completed',JSON.stringify(installed.error));
  const script=join(installed.result.baseDir,'scripts/runtime.py');
  assert.ok(script.length<250,script);
  const result=await promisify(execFile)(process.env.ZELOS_TEST_PYTHON||'python',[script],{windowsHide:true,timeout:20000});
  assert.match(result.stdout,/native-sibling-import-ok/);
  await writeFile(join(installed.result.baseDir,'.zelos-skill-identity.json'),'wrong identity');
  const collision=await executor.execute({...call,id:randomUUID(),runId:randomUUID()});
  assert.match(collision.error.message,/缓存标识冲突/);
});
async function fixture(t, approve = async () => false) {
  const dir = await mkdtemp(join(tmpdir(), 'zelos-local-skills-'));
  const root = join(dir, 'workspace'); await mkdir(root);
  const grant = { id: randomUUID(), name: 'local', root }, taskId = randomUUID(), runId = randomUUID(), state = join(dir, 'state');
  const executor = new LocalExecutor(state, [grant], approve);
  const instances=[executor];
  const restart=(approval=async()=>false)=>{const peer=new LocalExecutor(state,[grant],approval);instances.push(peer);return peer;};
  t.after(async()=>{
    await Promise.all(instances.map(instance=>instance.close()));
    const part=relative(resolve(tmpdir()),resolve(dir));assert.ok(part.startsWith('zelos-local-skills-')&&!part.startsWith('..')&&!isAbsolute(part));
    await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  });
  const call = (tool, args = {}, extra = {}) => ({ version: 1, id: randomUUID(), taskId, runId, workspaceId: grant.id, tool, args, deadline: Date.now() + 20000, ...extra });
  return { dir, root, grant, state, executor, call, restart };
}
test('skill snapshot crosses to local files, stays read-only and survives executor restart', async t => {
  const { root, state, executor, call, restart } = await fixture(t);
  const installed = await executor.execute(call('install_skill', bundle()));
  assert.equal(installed.status, 'completed', JSON.stringify(installed));
  assert.equal(installed.result.checksum, skillChecksum(files));
  assert.ok(installed.result.baseDir.startsWith(state));
  assert.ok(!installed.result.baseDir.startsWith(root));
  const path = join(installed.result.baseDir, 'references/check.md');
  const restarted = restart();
  assert.match(JSON.stringify(await restarted.execute(call('read', { path }))), /local-reference-927/);
  assert.match((await restarted.execute(call('write', { path, content: 'changed' }))).error.message, /只读/);
  assert.equal(await readFile(path, 'utf8'), 'local-reference-927');
});
test('updates use a new run; replays and changed bundles cannot overwrite pinned resources', async t => {
  const { executor, call } = await fixture(t), request = call('install_skill', bundle());
  const installed = await executor.execute(request);
  const changed = files.map(f => f.path === 'references/check.md' ? file(f.path, 'updated') : f);
  assert.match((await executor.execute(call('install_skill', bundle(changed)))).error.message, /版本已固定/);
  assert.deepEqual(await executor.execute(request), installed);
  const next = await executor.execute(call('install_skill', bundle(changed), { runId: randomUUID() }));
  assert.equal(next.status, 'completed');
  assert.notEqual(next.result.baseDir, installed.result.baseDir);
  assert.equal(await readFile(join(installed.result.baseDir, 'references/check.md'), 'utf8'), 'local-reference-927');
  assert.equal(await readFile(join(next.result.baseDir, 'references/check.md'), 'utf8'), 'updated');
});
test('tampering or removing resources stops subsequent calls even after a completed install receipt replay', async t => {
  const { executor, call, restart } = await fixture(t), request = call('install_skill', bundle());
  const installed = await executor.execute(request), path = join(installed.result.baseDir, 'scripts/check.js');
  await writeFile(path, 'changed');
  assert.equal((await executor.execute(request)).status, 'completed');
  const restarted = restart(async () => { assert.fail('changed script must not reach approval'); });
  assert.match((await restarted.execute(call('bash', { command: 'echo wrong' }))).error.message, /缺失或被修改/);
  await rm(path);
  assert.match((await restarted.execute(call('read', { path: installed.result.filePath }))).error.message, /缺失或被修改/);
});
test('invalid paths, encodings, hash and junctions are rejected without escaping grant', async t => {
  const { executor, call, root, dir } = await fixture(t);
  for (const input of [[...files, file('../escape', 'bad')], [...files, file('Skill.md', 'duplicate')], [...files, file('references', 'conflict')], [...files, file('nested/skill.md', 'nested')], [...files, { path: 'bad.txt', data: '!' }]]) {
    assert.equal((await executor.execute(call('install_skill', bundle(input)))).status, 'failed');
  }
  assert.match((await executor.execute(call('install_skill', { ...bundle(), checksum: 'wrong' }))).error.message, /校验失败/);
  const outside = join(dir, 'outside'); await mkdir(outside);
  await symlink(outside, join(root, '.zelos'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.match((await executor.execute(call('install_skill', bundle()))).error.message, /链接|联接/);
});
test('skill scripts still require native command approval and run only on acceptance', async t => {
  const approvals = [];
  const { executor, call, root } = await fixture(t, async request => { approvals.push(request.args.command); return approvals.length > 1; });
  const installed = await executor.execute(call('install_skill', bundle()));
  const script = join(installed.result.baseDir, 'scripts/check.js');
  const tool = process.platform === 'win32' ? 'powershell' : 'bash';
  const quote = value => "'" + value.replaceAll("'", process.platform === 'win32' ? "''" : "'\\''") + "'";
  const command = `${process.platform === 'win32' ? '& ' : ''}${quote(process.execPath)} ${quote(script)}`;
  assert.match((await executor.execute(call(tool, { command }))).error.message, /拒绝/);
  assert.match(JSON.stringify(await executor.execute(call(tool, { command }))), /local-script-927/);
  assert.equal(approvals.length, 2);
});
test('slash expansion uses Pi frontmatter and desktop paths, including manual-only skills and newline arguments', () => {
  const skill = { name: 'verify-local', filePath: 'C:\\Local\\SKILL.md', baseDir: 'C:\\Local', description: 'Verify', disableModelInvocation: true };
  const expand = localSkillExpander([skill], new Map([['verify-local', Buffer.from(files[0].data, 'base64').toString()]]));
  assert.equal(formatSkillsForPrompt([skill]), '');
  for (const text of ['/skill:verify-local', '/skill:verify-local\n核对', '/skill:verify-local 核对']) {
    const result = expand(text); assert.match(result, /References are relative to C:\\Local/); assert.match(result, /Read references/); assert.ok(!result.includes('description:')); assert.ok(!result.includes('/skill:verify-local'));
  }
  assert.equal(expand('/skill:unknown 原样'), '/skill:unknown 原样');
  assert.equal(skillChecksum(files), skillChecksum([...files].reverse().map(f => ({ data: f.data, path: f.path }))));
});
