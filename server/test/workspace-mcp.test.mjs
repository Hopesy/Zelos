import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, relative, isAbsolute, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { readWorkspaceResources, compileWorkspaceResources } from '../dist/workspace-resources.js';
import { workspacePath } from '../dist/workspace.js';
import { LocalExecutor } from '../dist/executor/local.js';
import { skillChecksum } from '../dist/skill-bundle.js';

async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), 'zelos-mcp-targeted-'));
  const root = join(base, 'repo'), home = join(base, 'home', '.zelos'), agents = join(base, 'home', '.agents');
  await mkdir(root, { recursive: true }); await mkdir(home, { recursive: true }); await mkdir(agents);
  const executors = [];
  t.after(async () => {
    for (const executor of executors) await executor.close();
    const rel = relative(resolve(tmpdir()), resolve(base));
    assert.ok(rel.startsWith('zelos-mcp-targeted-') && !isAbsolute(rel) && !rel.startsWith('..'));
    await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const write = async (path, value) => { const dest = join(base, path); await mkdir(dirname(dest), { recursive: true }); await writeFile(dest, typeof value === 'string' ? value : JSON.stringify(value)); };
  const read = async (cwd = root, boundary = root, cloud = false) => {
    const ancestry = cloud ? undefined : { cwd, boundary, guard: p => p === boundary ? Promise.resolve(p) : workspacePath(boundary, relative(boundary, p).replaceAll('\\', '/')) };
    return readWorkspaceResources(p => workspacePath(cwd, p), undefined, cloud ? undefined : home, ancestry, agents);
  };
  const server = label => ({ type: 'http', url: `https://${label}.example/mcp` });
  return { base, root, home, agents, write, read, server, executors };
}

test('MCP local/project/user precedence and later explicit list entries', async t => {
  const f = await fixture(t);
  await f.write('repo/.zelos/settings.json', { mcp: ['../cfg/first.json', '../cfg/second.json'] });
  for (const [path, label] of [['repo/.zelos/mcp.local.json','local'],['repo/cfg/first.json','first'],['repo/cfg/second.json','second'],['repo/.zelos/mcp.json','project'],['home/.zelos/mcp.json','user']]) await f.write(path, { mcpServers: { shared: f.server(label), [label]: f.server(label) } });
  let snapshot = await f.read();
  assert.equal(snapshot.mcp.find(x => x.name === 'shared').config.url, 'https://local.example/mcp');
  assert.ok(snapshot.mcp.some(x => x.scope === 'user'));
  await f.write('repo/.zelos/mcp.local.json', { mcpServers: {} });
  snapshot = await f.read();
  assert.equal(snapshot.mcp.find(x => x.name === 'shared').config.url, 'https://second.example/mcp');
  assert.ok(snapshot.diagnostics.some(x => x.message.includes('shared')));
  compileWorkspaceResources(snapshot, 'desktop');
});

test('authorized ancestor MCP nearest wins, cloud ignores ancestors and user config', async t => {
  const f = await fixture(t); const child = join(f.root, 'sub'); await mkdir(child);
  await f.write('repo/.mcp.json', { mcpServers: { shared: f.server('parent'), inherited: f.server('inherited') } });
  await f.write('repo/sub/.mcp.json', { mcpServers: { shared: f.server('child') } });
  await f.write('home/.zelos/mcp.json', { mcpServers: { personal: f.server('personal') } });
  const desktop = await f.read(child, f.root);
  assert.equal(desktop.mcp.find(x => x.name === 'shared').config.url, 'https://child.example/mcp');
  assert.equal(desktop.mcp.find(x => x.name === 'inherited').path, '../.mcp.json');
  compileWorkspaceResources(desktop, 'desktop');
  assert.deepEqual((await f.read(child, child, true)).mcp.map(x => x.name), ['shared']);
});

test('Claude MCP discovery expands device environment and omits connection config from metadata', async t => {
  const f = await fixture(t);
  await f.write('home/.claude.json', { mcpServers: { personal: f.server('personal') }, projects: { [f.root]: { mcpServers: { local: f.server('local') } } } });
  await f.write('repo/.mcp.json', { mcpServers: { variable: { type:'http', url:'https://${ZELOS_TEST_MCP_HOST:-fallback}.example/mcp', headers: { Authorization: 'Bearer fake-test-secret' } }, missing: {type:'stdio', command:'${ZELOS_TEST_MISSING_VAR}'}, unsupported: { type:'sse', url:'https://sse.example/mcp' } } });
  const before = process.env.ZELOS_TEST_MCP_HOST, beforeMissing = process.env.ZELOS_TEST_MISSING_VAR;
  process.env.ZELOS_TEST_MCP_HOST = 'desktop'; delete process.env.ZELOS_TEST_MISSING_VAR;
  try {
    const snapshot = await f.read();
    assert.deepEqual(snapshot.mcp.map(x=>x.name).sort(), ['local','personal','variable']);
    assert.equal(snapshot.mcp.find(x=>x.name==='variable').config.url, 'https://desktop.example/mcp');
    assert.ok(snapshot.diagnostics.some(x=>x.message.includes('missing')));
    assert.ok(snapshot.diagnostics.some(x=>x.message.includes('unsupported')));
    assert.doesNotMatch(JSON.stringify(compileWorkspaceResources(snapshot, 'desktop').metadata), /fake-test-secret|Bearer/);
    assert.equal((await f.read(f.root, f.root, true)).mcp.find(x=>x.name==='variable').config.url, 'https://fallback.example/mcp');
  } finally {
    if (before === undefined) delete process.env.ZELOS_TEST_MCP_HOST; else process.env.ZELOS_TEST_MCP_HOST = before;
    if (beforeMissing === undefined) delete process.env.ZELOS_TEST_MISSING_VAR; else process.env.ZELOS_TEST_MISSING_VAR = beforeMissing;
  }
});

test('new Zelos/Claude skill roots discover without exposing runtime cache copies', async t => {
  const f = await fixture(t);
  const skill = name => `---\nname: ${name}\ndescription: Test ${name}\n---\nFixture body`;
  await f.write('repo/.zelos/skills/zelos/SKILL.md', skill('zelos'));
  await f.write('repo/.claude/skills/claude/SKILL.md', skill('claude'));
  await f.write('repo/.zelos/cache/skills/runtime/SKILL.md', skill('runtime'));
  await f.write('home/.claude/skills/personal/SKILL.md', skill('personal'));
  for (const folder of ['.zelos', '.claude', '.agents', '.pi']) await f.write(`repo/${folder}/skills/priority/SKILL.md`, skill('priority'));
  const resources = compileWorkspaceResources(await f.read(), 'desktop');
  assert.deepEqual(resources.metadata.skills.map(x=>x.name).sort(), ['claude','personal','priority','zelos']);
  for (const folder of ['.zelos', '.claude', '.agents', '.pi']) {
    const current = compileWorkspaceResources(await f.read(), 'desktop');
    assert.equal(current.metadata.skills.find(item => item.name === 'priority').path, `${folder}/skills/priority/SKILL.md`);
    await rm(join(f.root, folder, 'skills/priority/SKILL.md'));
  }
});

test('project Zelos skills remain editable; installed snapshots and receipts stay separate', async t => {
  const f = await fixture(t);
  const grant={id:randomUUID(),root:f.root,name:'fixture'};
  const executor = new LocalExecutor(join(f.base,'state'),[grant],async()=>assert.fail('must not execute a command'),{userHome:f.home,userAgentsHome:f.agents}); f.executors.push(executor);
  const taskId=randomUUID(),runId=randomUUID();
  const call=(tool,args={})=>({version:2,id:randomUUID(),taskId,runId,workspaceId:grant.id,tool,args,deadline:null});
  const response=await executor.execute(call('write',{path:'.zelos/skills/user/SKILL.md',content:'---\nname: user\ndescription: User skill\n---\nEditable'}));
  assert.equal(response.status,'completed',JSON.stringify(response.error));
  const files=[{path:'SKILL.md',data:Buffer.from('---\nname: installed\ndescription: Installed\n---\nPinned').toString('base64')}];
  const installed=await executor.execute(call('install_skill',{name:'installed',files,checksum:skillChecksum(files)}));
  assert.equal(installed.status,'completed',JSON.stringify(installed.error));
  assert.match(installed.result.baseDir.replaceAll('\\','/'), /\.zelos\/cache\/skills\//);
  assert.equal((await executor.execute(call('write',{path:installed.result.filePath,content:'tamper'}))).status,'failed');
  await f.write('repo/.mcp.json',{mcpServers:{source:{...f.server('source'),headers:{Authorization:'Bearer fake-never-persist'}}}});
  assert.equal((await executor.execute(call('workspace_resources'))).status,'completed');
  const receipts=await readdir(join(f.base,'state','receipts'));
  for(const file of receipts) assert.doesNotMatch(await readFile(join(f.base,'state','receipts',file),'utf8'), /fake-never-persist/);
  assert.ok(!(await readdir(f.root)).includes('.zelos-input'));
  await f.write('repo/.zelos/inputs/source.txt', 'migrated input');
  assert.equal(await executor.path(grant, '.zelos-input/source.txt'), join(f.root, '.zelos/inputs/source.txt'));
  const legacySkillPath = relative(f.root, installed.result.filePath).replaceAll('\\','/').replace('.zelos/cache/skills/', '.zelos-input/skills/');
  assert.equal(await executor.path(grant, legacySkillPath), installed.result.filePath);
  await f.write('repo/.zelos-input/source.txt', 'existing legacy input');
  assert.equal(await executor.path(grant, '.zelos-input/source.txt'), join(f.root, '.zelos-input/source.txt'));
});
