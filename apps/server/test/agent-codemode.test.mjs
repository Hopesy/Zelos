import test from 'node:test';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID,createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createCanvas,loadImage } from '@napi-rs/canvas';
import { taskWorkspaceRoot } from '../dist/workspace-catalog.js';

test('real Pi codemode preserves nested permissions, cancellation, results and persistent script state', { timeout: 180000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-codemode-'));
  let requests = [], effects = [], code = '', blocked = false, slow = false, prepareInputs=async()=>{},ownerCookie;
  const remote = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const payload = JSON.parse(raw); if (answerTitleRequest(payload, res)) return;
    requests.push(payload);
    const count = requests.length;
    if(count===1)await prepareInputs();
    const call = (name, args, id) => ({ role: 'assistant', tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
    const delta = count === 1 ? call('codemode', { code }, 'script') : count === 2 ? call('finish_task', {
      outcome: blocked ? 'blocked' : 'completed', summary: blocked ? '许可被拒绝' : '验证完成',
      checks: [{ label: '实际结果', passed: !blocked, evidence: blocked ? '用户拒绝了工具调用' : '已核对脚本与子工具结果' }],
    }, 'finish') : { role: 'assistant', content: '检查完成' };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 } })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(done => remote.listen(0, '127.0.0.1', done));
  Object.assign(process.env, { DATA_DIR: directory, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_PROVIDER: 'openai-completions', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'codemode-secret-key', AGENT_BASE_URL: `http://127.0.0.1:${remote.address().port}/v1`, AGENT_HEADERS_JSON: '{}', AGENT_CONCURRENCY: '1', PI_OFFLINE: '1' });
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js'), { McpService } = await import('../dist/mcp.js'), { AgentService } = await import('../dist/agent.js');
  const { Type } = await import('typebox');
  const app = await createApp(true), http = app.getHttpAdapter().getInstance(), db = app.get(Database), agent = app.get(AgentService), mcp = app.get(McpService);
  mcp.available = async () => [{ id: 'fixture', name: '测试服务', version: 1, timeout_ms: 5000, target: 'cloud', catalog: [{ name: 'action', title: '执行操作', inputSchema: { type: 'object', properties: { value: { type: 'number' } }, required: ['value'] } }] }];
  mcp.finish = async () => {};
  mcp.tools = () => [{ name: 'mcp_call', label: 'Fixture', description: 'Fixture mutation', parameters: Type.Object({ serverId: Type.String(), tool: Type.String(), args: Type.Object({ value: Type.Number() }) }), execute: async (id, args, signal) => {
    if (slow) await delay(5000, undefined, { signal });
    signal?.throwIfAborted(); effects.push({ id, value: args.args.value });
    return { content: [{ type: 'text', text: `effect:${args.args.value}` }], details: {} };
  } }];
  const api = async (method, path, body, cookie) => {
    const result = await http.inject({ method, url: '/api' + path, payload: body, headers: cookie ? { cookie } : {} });
    return { status: result.statusCode, data: result.json(), cookie: result.cookies.map(c => `${c.name}=${c.value}`).join('; ') };
  };
  const wait = async (id, predicate = row => !['running', 'queued'].includes(row.status)) => {
    const deadline=Date.now()+45000;
    while(Date.now()<deadline) { const row = await db.one('SELECT * FROM tasks WHERE id=$1', [id]); if (await predicate(row)) return row;
      if (['completed','failed','blocked'].includes(row.status)) throw Error('Task settled before expected state: ' + JSON.stringify(await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='tool_end'", [id])));
      await delay(20); }
    const state=await db.one('SELECT status,agent_state,error FROM tasks WHERE id=$1',[id]);
    if(['running','queued','waiting'].includes(state.status))await api('POST',`/tasks/${id}/cancel`,{},ownerCookie);
    throw Error('Unexpected state: ' + JSON.stringify(state));
  };
  const events = id => db.rows('SELECT type,data FROM events WHERE task_id=$1 ORDER BY id', [id]);
  const output = async id => (await events(id)).find(e => e.type === 'tool_end' && e.data.name === 'codemode')?.data.output.text;
  try {
    const owner = await api('POST', '/auth/register', { email: 'codemode@test.example', name: 'Owner', password: randomUUID() });
    ownerCookie=owner.cookie;
    const start = async (source, permissionMode = 'default',prepare=async()=>{}) => {
      requests = []; effects = []; code = source;prepareInputs=prepare;
      const created = await api('POST', '/tasks', { prompt: '验证代码工具', permissionMode }, owner.cookie); assert.equal(created.status, 201); return created.data.id;
    };
    const question = (id, previous) => wait(id, row => row.agent_state?.question?.kind === 'permission' && row.agent_state.question.id !== previous);
    const answer = (row, value) => api('POST', `/tasks/${row.id}/answer`, { questionId: row.agent_state.question.id, answer: value }, owner.cookie);
    const tool = 'tools.mcp__z_fixture__action';
    await t.test('native read and host view_image forward actual pixels through Pi codemode image()',async()=>{
      const canvas=createCanvas(48,32);canvas.getContext('2d').fillRect(2,3,30,20);const png=canvas.toBuffer('image/png');
      const id=await start(`image(await tools.read({path:'probe.png'})); image(await tools.view_image({path:'probe.png'}));
        const cropped=await tools.view_image({path:'probe.png',region:{x:1,y:2,width:8,height:7}});text(cropped.note);image(cropped);
        const rotated=await tools.view_image({path:'probe.png',region:{x:1,y:2,width:8,height:7},rotate:90});text(rotated.note);image(rotated);`,'full',async()=>{
        const task=await db.one("SELECT * FROM tasks WHERE owner_id=$1 AND status='running'",[owner.data.id]);
        const root=taskWorkspaceRoot(directory,task);await mkdir(root,{recursive:true});await writeFile(join(root,'probe.png'),png);
      });
      assert.equal((await wait(id)).status,'completed');
      const result=(await events(id)).find(e=>e.type==='tool_end'&&e.data.name==='codemode');
      assert.equal(result.data.error,false,result.data.output.text);
      const images=requests[1].messages.flatMap(m=>Array.isArray(m.content)?m.content:[]).filter(p=>p.type==='image_url');
      assert.equal(images.length,4,'full images, crop and rotated crop reach the next actual provider request');
      for(const part of images.slice(0,2))assert.equal(part.image_url.url,`data:image/png;base64,${png.toString('base64')}`);
      const cropBytes=Buffer.from(images[2].image_url.url.split(',')[1],'base64'),decoded=await loadImage(cropBytes);
      assert.equal(decoded.width,8);assert.equal(decoded.height,7);
      const cropCanvas=createCanvas(8,7);cropCanvas.getContext('2d').drawImage(decoded,0,0);
      assert.deepEqual(cropCanvas.getContext('2d').getImageData(0,0,8,7).data,canvas.getContext('2d').getImageData(1,2,8,7).data);
      const observed=(await events(id)).find(e=>e.type==='visual_observation'&&e.data.region?.width===8)?.data;
      assert.ok(observed,'crop provenance reaches the durable visual observation event');
      assert.equal(observed.sha256,createHash('sha256').update(png).digest('hex'));
      assert.equal(observed.imageSha256,createHash('sha256').update(cropBytes).digest('hex'));
      assert.deepEqual(observed.region,{x:1,y:2,width:8,height:7});
      assert.deepEqual(observed.imageToSource,[1,0,1,0,1,2]);
      const rotatedBytes=Buffer.from(images[3].image_url.url.split(',')[1],'base64'),rotated=await loadImage(rotatedBytes);
      assert.equal(rotated.width,7);assert.equal(rotated.height,8);
      const rotatedCanvas=createCanvas(7,8);rotatedCanvas.getContext('2d').drawImage(rotated,0,0);
      const rotatedPixels=rotatedCanvas.getContext('2d').getImageData(0,0,7,8).data,cropPixels=cropCanvas.getContext('2d').getImageData(0,0,8,7).data;
      for(let v=0;v<8;v++)for(let u=0;u<7;u++)assert.deepEqual(rotatedPixels.slice((v*7+u)*4,(v*7+u)*4+4),cropPixels.slice(((6-u)*8+v)*4,((6-u)*8+v)*4+4));
      const rotatedObservation=(await events(id)).find(e=>e.type==='visual_observation'&&e.data.rotation===90)?.data;
      assert.ok(rotatedObservation);assert.equal(rotatedObservation.sha256,createHash('sha256').update(png).digest('hex'));
      assert.equal(rotatedObservation.imageSha256,createHash('sha256').update(rotatedBytes).digest('hex'));
      assert.deepEqual(rotatedObservation.imageToSource,[0,1,1,-1,0,9]);
      const texts=requests[1].messages.flatMap(m=>typeof m.content==='string'?[m.content]:Array.isArray(m.content)?m.content.filter(p=>p.type==='text').map(p=>p.text):[]).join('\n');
      assert.equal(texts.includes(png.toString('base64')),false,'pixels stay in image blocks instead of JSON/base64 text');
      assert.ok(texts.includes('原始 48×32')&&texts.includes('imageToSource=[1,0,1,0,1,2]')&&texts.includes('imageToSource=[0,1,1,-1,0,9]'),'source frame and rotations accompany pixels at the provider: '+texts.slice(-3000));
    });
    await t.test('scripts discover deferred MCP tools, inspect their schema and execute the discovered name', async () => {
      const id = await start(`const matches = await searchTools('action');
        const match = matches.find(tool => tool.name === 'mcp__z_fixture__action');
        if (!match) throw Error('Deferred MCP action missing');
        text(await describeTool(match.name));
        text(await tools[match.name]({value:42}));`, 'full');
      assert.equal((await wait(id)).status, 'completed');
      assert.deepEqual(effects.map(effect => effect.value), [42]);
      assert.match(await output(id), /value.*number/s);
      assert.match(await output(id), /effect:42/);
      const description = requests[0].tools.find(tool => tool.function?.name === 'codemode')?.function.description;
      assert.match(description, /await searchTools\(query\)/);
      assert.match(description, /await describeTool\(name\)/);
      assert.match(description, /tool_search is a standalone model tool/);
      assert.match(description, /read_harness_docs/);
      assert.doesNotMatch(description, /codemode\.md|"timeout_ms": 60000/);
    });
    await t.test('parallel script calls serialize approvals, keep child IDs and return MCP objects', async () => {
      const id = await start(`// @options: {"timeout_ms": 50}\ntext(await Promise.all([${tool}({value:1}), ${tool}({value:2})]));`);
      const first = await question(id); assert.equal(requests.length, 1); assert.equal(effects.length, 0);
      await delay(150); assert.equal(agent.hasPendingPermission(id, first.agent_state.question.id), true, 'approval waits must not consume a script deadline');
      assert.equal((await answer(first, '允许本次操作')).status, 201);
      const second = await question(id, first.agent_state.question.id); assert.equal(effects.length, 1);
      assert.equal((await answer(second, '总是允许')).status, 201);
      const done = await wait(id); assert.equal(done.status, 'completed', done.error);
      assert.deepEqual(effects.map(effect=>({...effect,id:effect.id.replace(/^[^:]+:/,'')})), [{ id: 'script/1', value: 1 }, { id: 'script/2', value: 2 }]);
      const history = await events(id), ends = history.filter(e => e.type === 'tool_end');
      const parent=history.find(e=>e.type==='tool_start'&&e.data.name==='codemode');
      const children = history.filter(e => e.type === 'tool_start' && e.data.parentToolCallId === parent.data.id);
      assert.equal(children.length, 2); assert.ok(children.every(e => e.data.label === '执行操作'));
      assert.ok(ends.findIndex(e => e.data.name === 'codemode') > ends.findIndex(e => e.data.id === children[1].data.id));
      assert.match(await output(id), /effect:1/); assert.match(await output(id), /effect:2/);
      const modelResult = requests[1].messages.find(message => message.role === 'tool' && message.tool_call_id === 'script');
      assert.match(JSON.stringify(modelResult), /isError/);
      assert.ok(!JSON.stringify(requests).includes('codemode-secret-key'));
      assert.equal(history.filter(e => e.type === 'tool_receipt' && e.data.status === 'completed').length, 2);
    });
    await t.test('always allow covers subsequent nested calls while denial executes nothing', async () => {
      const id = await start(`for (const value of [1,2,3]) text(await ${tool}({value}));`);
      assert.equal((await answer(await question(id), '总是允许')).status, 201);
      assert.equal((await wait(id)).status, 'completed'); assert.equal(effects.length, 3);
      assert.equal((await events(id)).filter(e => e.type === 'question').length, 1);
      blocked = true;
      const denied = await start(`text(await ${tool}({value:1}));`);
      assert.equal((await answer(await question(denied), '拒绝本次操作')).status, 201);
      assert.equal((await wait(denied)).status, 'blocked'); assert.equal(effects.length, 0);
      assert.match(await output(denied), /拒绝/); blocked = false;
    });
    await t.test('stop cancels the awaiting child and CPU-bound scripts without later effects', async () => {
      const id = await start(`text(await ${tool}({value:1}));`), pending = await question(id);
      assert.equal((await api('POST', `/tasks/${id}/cancel`, {}, owner.cookie)).status, 201);
      assert.equal((await wait(id)).status, 'cancelled'); assert.equal(effects.length, 0);
      assert.equal((await answer(pending, '允许本次操作')).status, 409);
      assert.equal(agent.hasPendingPermission(id, pending.agent_state.question.id), false);
      const cpu = await start('while (true) {}', 'full');
      await wait(cpu, async () => (await events(cpu)).some(e => e.type === 'tool_start' && e.data.name === 'codemode'));
      await delay(80);
      assert.equal((await api('POST', `/tasks/${cpu}/cancel`, {}, owner.cookie)).status, 201);
      assert.equal((await wait(cpu)).status, 'cancelled'); assert.equal(requests.length, 1);
    });
    await t.test('partial failures retain successful effects and unawaited calls finish cleanup before their parent', async () => {
      const id = await start(`text(await ${tool}({value:7})); throw Error('fixture script failure');`, 'full');
      assert.equal((await wait(id)).status, 'completed'); assert.equal(effects.length, 1);
      assert.match(await output(id), /fixture script failure/); assert.match(await output(id), /effect:7/);
      slow = true;
      const abandoned = await start(`${tool}({value:8}); text('returned early');`, 'full');
      assert.equal((await wait(abandoned)).status, 'completed'); assert.equal(effects.length, 0); slow = false;
      const ends = (await events(abandoned)).filter(e => e.type === 'tool_end');
      assert.ok(ends.findIndex(e => e.data.id.endsWith(':script/1')) >= 0);
      assert.ok(ends.findIndex(e => e.data.name === 'codemode') > ends.findIndex(e => e.data.id.endsWith(':script/1')));
    });
    await t.test('script store survives native transcript reload and sandbox exposes models without host/network globals', async () => {
      const id = await start(`store('answer', {value:42}); text([typeof process, typeof require, typeof fetch, typeof models]);`, 'full');
      assert.equal((await wait(id)).status, 'completed'); assert.match(await output(id), /undefined/);
      assert.match(await output(id), /object/);
      await agent.runtimes.drop(id);
      requests = []; code = `text(load('answer'));`;
      assert.equal((await api('POST', `/tasks/${id}/messages`, { prompt: '读取前一轮保存的值', idempotencyKey: randomUUID() }, owner.cookie)).status, 201);
      assert.equal((await wait(id)).status, 'completed');
      const results = (await events(id)).filter(e => e.type === 'tool_end' && e.data.name === 'codemode');
      assert.match(results.at(-1).data.output.text, /42/);
    });
    await t.test('long output becomes an owned downloadable artifact without leaking an SDK temporary path', async () => {
      const id = await start(`// @options: {"max_output_tokens": 10}\ntext('codemode-secret-key' + 'x'.repeat(1000));`, 'full');
      assert.equal((await wait(id)).status, 'completed');
      const files = await db.rows('SELECT * FROM files WHERE task_id=$1', [id]); assert.equal(files.length, 1);
      const download = await http.inject({ method: 'GET', url: `/api/files/${files[0].id}/download`, headers: { cookie: owner.cookie } });
      assert.equal(download.statusCode, 200); assert.ok(download.body.endsWith('x'.repeat(1000))); assert.ok(!download.body.includes('codemode-secret-key'));
      const result = await output(id); assert.match(result, /完整输出已保存/); assert.ok(!result.includes('pi-codemode-')); assert.ok(!result.includes('fullOutputPath'));
      assert.equal((await http.inject({ method: 'GET', url: `/api/files/${files[0].id}/download` })).statusCode, 401);
    });
  } finally {
    await app.close(); remote.closeAllConnections(); await new Promise(done => remote.close(done));
    const inside = relative(resolve(tmpdir()), resolve(directory)); assert.ok(inside.startsWith('zelos-codemode-') && !inside.startsWith('..') && !isAbsolute(inside));
    await rm(directory, { recursive: true, force: true });
  }
});
