import { createInterface } from 'node:readline';
import { appendFile } from 'node:fs/promises';
const tools = [
  { name: 'echo', description: 'Echo a test value', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
  { name: 'slow', description: 'Wait until cancellation', inputSchema: { type: 'object', properties: {} } },
  { name: 'failure', description: 'Return an MCP tool error', inputSchema: { type: 'object', properties: {} } },
];
let sessionCount = 0;
export async function respond(message) {
  if (!('id' in message)) return;
  const { method, id, params } = message;
  let result;
  if (method === 'initialize') result = { protocolVersion: '2025-11-25', capabilities: { ...(process.argv.includes('--resources-only') ? {} : { tools: {} }), resources: {} }, serverInfo: { name: 'zelos-test', version: '1.0' } };
  else if (method === 'ping') result = {};
  else if (method === 'tools/list') result = { tools };
  else if (method === 'resources/list') result = params?.cursor === 'next'
    ? { resources: [{ uri: 'fixture://files/report.bin', name: 'report.bin', mimeType: 'application/octet-stream' }] }
    : { resources: [{ uri: 'fixture://files/report.txt', name: 'report.txt', mimeType: 'text/plain' }, { uri: 'ui://widget', name: 'UI only' }], nextCursor: 'next' };
  else if (method === 'resources/templates/list') result = { resourceTemplates: [{ uriTemplate: 'fixture://files/{name}', name: 'Fixture files' }] };
  else if (method === 'resources/read') {
    if (params.uri === 'fixture://slow') await new Promise(done => setTimeout(done, 120000).unref());
    result = { contents: params.uri.endsWith('.bin')
      ? [{ uri: params.uri, mimeType: 'application/octet-stream', blob: Buffer.from('MCP binary resource').toString('base64') }]
      : [{ uri: params.uri, mimeType: 'text/plain', text: 'MCP 资源正文' }] };
  }
  else if (method === 'prompts/list') result = { prompts: [] };
  else if (method === 'tools/call') {
    if (process.env.MCP_FIXTURE_COUNTER) await appendFile(process.env.MCP_FIXTURE_COUNTER, params.name + '\n');
    if (params.name === 'slow') await new Promise(done => setTimeout(done, 120000).unref());
    result = { content: [{ type: 'text', text: params.name === 'echo' ? params.arguments.text === '__session__' ? `${process.pid}:${++sessionCount}` : String(params.arguments.text) : 'fixture failure' }], ...(params.name === 'failure' ? { isError: true } : {}) };
    if(params.name==='echo'&&params.arguments.text==='__large__')result={content:[{type:'text',text:'x'.repeat(100020)}],structuredContent:{value:'y'.repeat(100020)}};
    if(params.name==='echo'&&params.arguments.text==='__environment__')result={content:[{type:'text',text:JSON.stringify({inherited:Boolean(process.env.ZELOS_MCP_TEST_HOST_SECRET),explicit:Boolean(process.env.ZELOS_MCP_TEST_EXPLICIT),temp:process.env.TEMP,tmp:process.env.TMP,tmpdir:process.env.TMPDIR})}]};
  } else return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Unknown method' } };
  return { jsonrpc: '2.0', id, result };
}
if (process.argv.includes('--stdio')) createInterface({ input: process.stdin }).on('line', async line => {
  const result = await respond(JSON.parse(line)); if (result) process.stdout.write(JSON.stringify(result) + '\n');
});
