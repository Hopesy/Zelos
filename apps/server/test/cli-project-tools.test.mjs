import { localDatabase } from '../dist/local-database.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, copyFile, rm } from 'node:fs/promises';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';

test('CLI uses project MCP, hooks and scripts with no bundled business resources', { timeout: 150000 }, async t => {
  const base = await mkdtemp(join(tmpdir(), 'zelos-cli-project-')), cwd = join(base, '项目 空格');
  const node = process.env.ZELOS_TEST_CLI_NODE || process.execPath;
  const entry = process.env.ZELOS_TEST_CLI_ENTRY || fileURLToPath(new URL('../../../scripts/zelos.mjs', import.meta.url));
  await mkdir(join(cwd, '.claude'), { recursive: true });
  await copyFile(new URL('./mcp-fixture.mjs', import.meta.url), join(cwd, 'project-mcp.mjs'));
  await writeFile(join(cwd, '.mcp.json'), JSON.stringify({ mcpServers: { project: { command: node, args: [join(cwd, 'project-mcp.mjs'), '--stdio'], env: { MCP_FIXTURE_COUNTER: join(cwd, 'mcp-called.txt') } } } }));
  await writeFile(join(cwd, 'hook.cjs'), "let input='';process.stdin.on('data',chunk=>input+=chunk);process.stdin.on('end',()=>{require('node:fs').appendFileSync('hook-called.txt',input+'\\n');console.log(JSON.stringify({continue:!['Notification','StopFailure'].includes(JSON.parse(input).hook_event_name)}));});");
  await writeFile(join(cwd, 'workflow.cjs'), "require('node:fs').writeFileSync('project-result.txt','PROJECT_TOOL_RESULT'); console.log('PROJECT_TOOL_RESULT');");
  const hook={type:'command',command:'node hook.cjs',timeout:615,statusMessage:'项目配置兼容验收'};
  await writeFile(join(cwd, '.claude/settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash|powershell', hooks: [hook] }],Notification:[{matcher:'idle_prompt',hooks:[hook]}],StopFailure:[{hooks:[hook]}],Elicitation:[{hooks:[hook]}] } }));
  let failModel=false;
  const errors = [], requests = [];
  const remote = createServer(async (req, res) => {
    try {
      let raw = ''; for await (const part of req) raw += part;
      const body = JSON.parse(raw); if (answerTitleRequest(body, res)) return;
      if(failModel){res.writeHead(400,{'content-type':'application/json'});res.end(JSON.stringify({error:{message:'HOOK_LIFECYCLE_MODEL_FAILURE'}}));return;}
      requests.push(body);
      const tools = body.messages.filter(m => m.role === 'tool'), wire = JSON.stringify(tools);
      const names = (body.tools || []).map(t => t.function?.name);
      for (const name of ['create_pdf', 'ocr_file', 'read_file', 'run_skill', 'render_artifact']) assert.ok(!names.includes(name), name);
      const prompt = JSON.stringify(body.messages);
      assert.doesNotMatch(prompt, /<name>(?:digitize-drawing|extract-terminal-strip-drawings)<\/name>/);
      let name, args;
      if (!tools.length) { name = 'tool_search'; args = { query: 'echo', limit: 8 }; }
      else if (tools.length === 1) {
        name = wire.match(/mcp__[a-zA-Z0-9_]+__echo/)?.[0]; assert.ok(name, wire);
        args = { text: 'PROJECT_MCP_RESULT' };
      } else if (tools.length === 2) {
        assert.match(wire, /PROJECT_MCP_RESULT/);
        name = process.platform === 'win32' ? 'powershell' : 'bash'; args = { command: 'node workflow.cjs' };
      } else if (tools.length === 3) {
        assert.match(wire, /PROJECT_TOOL_RESULT/);
        name = 'finish_task'; args = { outcome: 'completed', summary: 'Project tools verified', checks: [{ label: 'project MCP and script', passed: true, evidence: 'PROJECT_MCP_RESULT and PROJECT_TOOL_RESULT' }] };
      }
      const delta = name ? { role: 'assistant', tool_calls: [{ index: 0, id: randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } }] } : { role: 'assistant', content: 'Project workflow completed' };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: ' + JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: body.model,
        choices: [{ index: 0, delta, finish_reason: name ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } }) + '\n\ndata: [DONE]\n\n');
    } catch (error) { errors.push(error); res.writeHead(500); res.end('Fixture assertion failed'); }
  });
  await new Promise(done => remote.listen(0, '127.0.0.1', done));
  let child;
  t.after(async () => {
    if (child?.exitCode === null) child.kill();
    remote.closeAllConnections(); await new Promise(done => remote.close(done));
    const rel = relative(resolve(tmpdir()), resolve(base)); assert.ok(rel.startsWith('zelos-cli-project-') && !isAbsolute(rel));
    await rm(base, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
  });
  const run=async()=>{
  child = spawn(node, [entry, 'exec', '--cwd', cwd, '--home', join(base, 'sessions'), '--permission-mode', 'full', '--no-user-resources', '--json', 'Use existing project MCP and workflow.'], {
    cwd, windowsHide: true, env: { ...process.env, ZELOS_HOME: join(base, 'home'), DATABASE_URL: '',
      AGENT_PROVIDER: 'openai-completions', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'local-fixture', AGENT_BASE_URL: `http://127.0.0.1:${remote.address().port}/v1`, PI_OFFLINE: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '', stderr = ''; child.stdout.on('data', c => stdout += c); child.stderr.on('data', c => stderr += c);
  const code = await new Promise((done, reject) => { child.on('error', reject); child.on('close', done); });
  return {code,stdout,stderr};
  };
  const {code,stdout,stderr}=await run();
  assert.equal(errors.length, 0, errors.map(e => e.stack).join('\n'));
  assert.equal(code, 0, stdout + stderr); assert.ok(requests.length >= 4);
  assert.equal(await readFile(join(cwd, 'project-result.txt'), 'utf8'), 'PROJECT_TOOL_RESULT');
  assert.equal((await readFile(join(cwd, 'mcp-called.txt'), 'utf8')).trim(), 'echo');
  const receipts=async()=>(await readFile(join(cwd,'hook-called.txt'),'utf8')).trim().split('\n').map(line=>JSON.parse(line));
  const successHooks=await receipts();
  assert.equal(successHooks.filter(item=>item.hook_event_name==='Notification'&&item.notification_type==='idle_prompt').length,1);
  assert.ok(successHooks.some(item=>item.hook_event_name==='PreToolUse'));
  assert.ok(successHooks.every(item=>!['Elicitation','StopFailure'].includes(item.hook_event_name)));
  const result = JSON.parse(stdout.trim().split('\n').at(-1));
  assert.equal(result.status, 'completed');
  const { PGlite } = await import('@electric-sql/pglite');
  const db = await localDatabase(join(base,'sessions'),'cli_'+result.session_id.replaceAll('-',''));
  try {
    const connectors = (await db.query('SELECT name FROM mcp_servers WHERE enabled=true')).rows;
    assert.ok(connectors.some(row => row.name.includes('project')), JSON.stringify(connectors));
    assert.ok(!connectors.some(row => ['PDF 文档', 'CAD 图纸'].includes(row.name)), JSON.stringify(connectors));
    const resources = (await db.query("SELECT data FROM events WHERE type='resources_ready'")).rows;
    assert.ok(resources.length > 0);
    assert.ok(resources.every(row => !row.data.skills?.some(skill => skill.source === 'builtin')));
  } finally { await db.close(); }
  failModel=true;const failure=await run();assert.notEqual(failure.code,0,failure.stdout+failure.stderr);
  assert.match(failure.stdout+failure.stderr,/HOOK_LIFECYCLE_MODEL_FAILURE/);
  const allHooks=await receipts(),failures=allHooks.filter(item=>item.hook_event_name==='StopFailure');
  assert.equal(failures.length,1);assert.equal(failures[0].error,'model_error');assert.match(failures[0].error_details,/HOOK_LIFECYCLE_MODEL_FAILURE/);
  assert.equal(allHooks.filter(item=>item.hook_event_name==='Notification').length,1);
});
