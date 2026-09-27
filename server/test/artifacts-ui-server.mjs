// Isolated UI fixture; no production credentials or user data are loaded.
import { createServer } from 'node:http';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { artifactTurn } from './artifact-model.mjs';
const dataDir = await mkdtemp(join(tmpdir(), 'zelos-artifact-ui-'));
const model = createServer(async (request, response) => {
  let raw = ''; for await (const chunk of request) raw += chunk;
  const input = JSON.parse(raw); await delay(1400);
  const delta = artifactTurn(input);
  response.writeHead(200, { 'Content-Type': 'text/event-stream' });
  response.end('data: ' + JSON.stringify({ id: 'artifact-fixture', object: 'chat.completion.chunk', created: 1, model: 'artifact-fixture', choices: [{ index: 0, delta, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } }) + '\n\ndata: [DONE]\n\n');
});
await new Promise(resolve => model.listen(0, '127.0.0.1', resolve));
Object.assign(process.env, { DATA_DIR: dataDir, DATABASE_URL: '', NODE_ENV: 'test', PUBLIC_APP_URL: '', WEB_DIST: resolve('web/dist'), ALLOW_REGISTRATION: 'false', AGENT_PROVIDER: 'openai-completions', AGENT_MODEL: 'artifact-fixture', AGENT_API_KEY: 'local-fixture', AGENT_BASE_URL: `http://127.0.0.1:${model.address().port}/v1` });
const { createApp } = await import('../dist/app.js');
const app = await createApp(true), server = app.getHttpAdapter().getInstance();
const registration = await server.inject({ method: 'POST', url: '/api/auth/register', payload: { email: 'artifact@zelos.test', password: 'Artifact-local-test-2026', name: '成果验收' } });
if (registration.statusCode !== 201) throw Error(registration.body);
const cookie = registration.headers['set-cookie'].split(';')[0];
await app.listen(3055, '127.0.0.1');
await writeFile('desktop/.qa/artifacts-runtime.json', JSON.stringify({ origin: 'http://127.0.0.1:3055', dataDir, cookie }));
console.log('Artifact UI fixture ready: http://127.0.0.1:3055');
const stop = async () => { model.closeAllConnections(); model.close(); await app.close(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
