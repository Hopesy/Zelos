import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { Type } from 'typebox';
import { createReadToolDefinition, createEditToolDefinition, createBashToolDefinition } from '@earendil-works/pi-coding-agent';

// Resolve Pi's actual nested dependency, rather than accidentally testing a
// separately installed version of pi-agent-core. No provider/network is used.
const sdkEntry = fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent'));
const corePackage = createRequire(sdkEntry).resolve('@earendil-works/pi-agent-core/package.json');
const { runAgentLoop } = await import(pathToFileURL(join(dirname(corePackage), 'dist/agent-loop.js')).href);
const model = { id: 'fixture', name: 'fixture', api: 'openai-responses', provider: 'openai',
  baseUrl: 'https://example.invalid', reasoning: false, input: ['text'], contextWindow: 8192, maxTokens: 2048,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
const result = (text, details = undefined) => ({ content: [{ type: 'text', text }], details });
const tool = (name, execute, extra = {}) => ({ name, label: name, description: name, parameters: Type.Object({}), execute, ...extra });
const call = (name, args = {}, id = name) => ({ type: 'toolCall', id, name, arguments: args });
async function run(tools, calls, config = {}) {
  const events = [], requests = [];
  const streamFn = (_model, context) => {
    requests.push(structuredClone(context));
    assert.ok(requests.length <= 2, 'fixture must not loop beyond its final answer');
    const stopReason = requests.length === 1 ? 'toolUse' : 'stop';
    const message = { role: 'assistant', content: requests.length === 1 ? calls : [{ type: 'text', text: 'finished' }],
      api: model.api, provider: model.provider, model: model.id, timestamp: 0, stopReason,
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
    return {
      async *[Symbol.asyncIterator]() { yield { type: 'done', reason: stopReason, message }; },
      async result() { return message; },
    };
  };
  const messages = await runAgentLoop([{ role: 'user', content: 'fixture', timestamp: 0 }],
    { messages: [], tools }, { model, convertToLlm: messages => messages, ...config }, event => { events.push(event); },
    undefined, streamFn);
  return { events, requests, messages, results: messages.filter(message => message.role === 'toolResult') };
}

test('Pi defaults to parallel execution but commits tool results in call order', async () => {
  const order = [];
  const first = tool('first', async () => { order.push('first:start'); await delay(20); order.push('first:end'); return result('A'); });
  const second = tool('second', async () => { order.push('second:start'); order.push('second:end'); return result('B'); });
  const output = await run([first, second], [call('first'), call('second')]);
  assert.deepEqual(order, ['first:start', 'second:start', 'second:end', 'first:end']);
  assert.deepEqual(output.events.filter(e => e.type === 'tool_execution_end').map(e => e.toolCallId), ['second', 'first']);
  assert.deepEqual(output.results.map(e => e.toolCallId), ['first', 'second']);
});

test('native nonzero shell results mark streamed events and model history as errors', async () => {
  const shell = createBashToolDefinition(tmpdir(), { exposeSessionEnvironment: false, operations: {
    exec: async (_command, _cwd, { onData }) => { onData(Buffer.from('failed command')); return { exitCode: 2 }; },
  } });
  const observed = await run([shell], [call('bash', { command: 'fixture' })]);
  assert.equal(observed.results[0].isError, true);
  assert.equal(observed.events.find(event => event.type === 'tool_execution_end').isError, true);
  assert.match(observed.results[0].content[0].text, /Command exited with code 2/);
});

test('one sequential tool forces the entire batch to execute in call order', async () => {
  const order = [];
  const first = tool('first', async () => { order.push('first:start'); await delay(20); order.push('first:end'); return result('A'); });
  const second = tool('second', async () => { order.push('second'); return result('B'); }, { executionMode: 'sequential' });
  await run([first, second], [call('first'), call('second')]);
  assert.deepEqual(order, ['first:start', 'first:end', 'second']);
});

test('argument preparation and validation occur before hooks and execution', async () => {
  const order = [];
  const prepared = tool('prepared', async (_id, args) => { order.push('execute'); assert.equal(args.number, 42); return result('ok'); }, {
    parameters: Type.Object({ number: Type.Number() }),
    prepareArguments: input => { order.push('prepare'); return { number: Number(input.legacy) }; },
  });
  const output = await run([prepared], [call('prepared', { legacy: '42' })], {
    beforeToolCall: ({ args }) => { order.push('before'); assert.equal(args.number, 42); },
    afterToolCall: ({ args, isError }) => { order.push('after'); assert.equal(args.number, 42); assert.equal(isError, false); },
  });
  assert.deepEqual(order, ['prepare', 'before', 'execute', 'after']);
  assert.equal(output.results[0].isError, false);
});

test('Pi normalizes plain JSON Schema arguments before the host approves and executes the same values', async () => {
  const seen=[];
  const plain=tool('plain',async (_id,args)=>{seen.push(args);return result('ok');},{
    parameters:{type:'object',properties:{pages:{type:'array',items:{type:'integer'}}},required:['pages']},
  });
  const output=await run([plain],[call('plain',{pages:'3'})],{
    beforeToolCall:({args})=>{seen.push(structuredClone(args));},
  });
  assert.equal(output.results[0].isError,false);
  assert.deepEqual(seen,[{pages:[3]},{pages:[3]}]);
});

test('strict-provider optional nulls are removed before invoking native read', async t => {
  const root = await mkdtemp(join(tmpdir(), 'zelos-pi-pipeline-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'test.txt'), 'first\nsecond');
  const native = createReadToolDefinition(root);
  let received;
  const output = await run([{ ...native, execute: (...args) => { received = args[1]; return native.execute(...args); } }],
    [call('read', { path: 'test.txt', offset: null, limit: null })]);
  assert.deepEqual(received, { path: 'test.txt' });
  assert.equal(output.results[0].content[0].text, 'first\nsecond');
});

test('native edit argument preparation must survive a tool wrapper', async t => {
  const root = await mkdtemp(join(tmpdir(), 'zelos-pi-pipeline-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'test.txt'), 'old');
  const native = createEditToolDefinition(root);
  const output = await run([{ ...native, execute: (...args) => native.execute(...args) }],
    [call('edit', { path: 'test.txt', oldText: 'old', newText: 'new' })]);
  assert.equal(output.results[0].isError, false);
  assert.equal(await readFile(join(root, 'test.txt'), 'utf8'), 'new');
  assert.ok(output.results[0].details.patch);
});

test('invalid arguments and unknown tools become errors without executing code', async () => {
  let executed = false;
  const validated = tool('validated', async () => { executed = true; return result('unexpected'); }, {
    parameters: Type.Object({ required: Type.String() }),
  });
  const output = await run([validated], [call('validated', {}), call('unavailable')]);
  assert.equal(executed, false);
  assert.ok(output.results.every(r => r.isError));
  assert.match(output.results[0].content[0].text, /Validation failed/);
  assert.match(output.results[1].content[0].text, /not found/);
});

test('before hook can block effects; tool errors preserve their full message', async () => {
  let executed = false;
  const blocked = tool('blocked', async () => { executed = true; return result('unexpected'); });
  const output = await run([blocked], [call('blocked')], { beforeToolCall: () => ({ block: true, reason: 'not authorized' }) });
  assert.equal(executed, false);
  assert.equal(output.results[0].isError, true);
  assert.equal(output.results[0].content[0].text, 'not authorized');
  const failure = await run([tool('failure', async () => { throw Error('partial output\n\nFull output: device-log\nCommand aborted'); })], [call('failure')]);
  assert.equal(failure.results[0].isError, true);
  assert.equal(failure.results[0].content[0].text, 'partial output\n\nFull output: device-log\nCommand aborted');
});

test('streaming updates are snapshots; no post-completion update enters the transcript', async () => {
  let late;
  const streaming = tool('streaming', async (_id, _args, _signal, update) => {
    update(result('first'));
    update(result('first\nsecond', { fullOutputPath: 'device-log' }));
    late = () => update(result('late'));
    return result('final');
  });
  const output = await run([streaming], [call('streaming')]);
  late();
  assert.deepEqual(output.events.filter(e => e.type === 'tool_execution_update').map(e => e.partialResult.content[0].text), ['first', 'first\nsecond']);
  assert.equal(output.results.length, 1);
  assert.equal(output.results[0].content[0].text, 'final');
});

test('native result details and image blocks remain separate from display text', async () => {
  const image = { type: 'image', mimeType: 'image/png', data: 'fixture-base64' };
  const output = await run([tool('image', async () => ({ content: [{ type: 'text', text: 'image' }, image],
    details: { truncation: { outputLines: 2 }, fullOutputPath: 'device-log', patch: 'patch' } }))], [call('image')]);
  assert.deepEqual(output.results[0].content[1], image);
  assert.equal(output.results[0].details.fullOutputPath, 'device-log');
  assert.equal(output.results[0].details.patch, 'patch');
});

test('terminate only ends a batch when all finalized tool results request it', async () => {
  const stopping = tool('stopping', async () => ({ ...result('stop'), terminate: true }));
  const ordinary = tool('ordinary', async () => result('continue'));
  assert.equal((await run([stopping], [call('stopping')])).requests.length, 1);
  assert.equal((await run([stopping, ordinary], [call('stopping'), call('ordinary')])).requests.length, 2);
});
