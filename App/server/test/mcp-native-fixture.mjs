import { createInterface } from 'node:readline';
import { appendFileSync } from 'node:fs';

const send = value => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...value }) + '\n');
const tool = name => ({ name, inputSchema: { type: 'object', properties: {} } });
let extended = false, count = 0;
createInterface({ input: process.stdin }).on('line', line => {
  const request = JSON.parse(line), { id, method, params } = request;
  appendFileSync(process.env.MCP_TEST_LOG, JSON.stringify({ ...request, fixturePid: process.pid }) + '\n');
  if (id === undefined) return;
  if (method === 'initialize' && process.argv.includes('--hang-init')) {
    setInterval(() => {}, 1000);
    return;
  }
  let result;
  if (method === 'initialize') result = { protocolVersion: '2025-11-25', capabilities: { tools: { listChanged: true } }, serverInfo: { name: 'native-fixture', version: '1' } };
  else if (method === 'tools/list') result = params?.cursor === 'page-2'
    ? { tools: [tool('slow'), tool('drop'), ...(extended ? [tool('added')] : [])] }
    : { tools: [tool('inspect'), { ...tool('content'), description: extended ? 'updated definition' : 'original definition' }, tool('extend')], nextCursor: 'page-2' };
  else if (method === 'tools/call') {
    const name = params.name, args = params.arguments || {};
    if (name === 'content' && args.kind === 'protocol-error') return send({ id, error: { code: args.code, message: 'Request rejected by service' } });
    if (name === 'content' && args.kind === 'malformed') return send({ id, result: { content: 'invalid result' } });
    if (name === 'drop') return process.exit(0);
    if (name === 'slow') {
      send({ method: 'notifications/progress', params: { progressToken: params._meta.progressToken, progress: 1, total: 3, message: 'started' } });
      return;
    }
    if (name === 'extend') {
      const change = () => {
        extended = true;
        send({ method: 'notifications/tools/list_changed' });
        appendFileSync(process.env.MCP_TEST_LOG, JSON.stringify({ fixtureNotification: true }) + '\n');
      };
      if (args.deferred) setTimeout(change, 40); else change();
    }
    if (name === 'inspect') result = { structuredContent: { pid: process.pid, count: ++count, inheritedProvider: !!process.env.AGENT_API_KEY, configured: !!process.env.MCP_CONFIGURED, cwd: process.cwd() } };
    else if (name === 'content' && args.kind === 'structured') result = { structuredContent: { value: 42 } };
    else if (name === 'content' && args.kind === 'image-geometry') result = { content: [{ type: 'image', data: 'aGVsbG8=', mimeType: 'image/png' }], structuredContent: { renderedRegion: { min: [-4, -9], max: [218, 306] }, width: 1600, height: 2263, warnings: ['font fallback'] } };
    else if (name === 'content' && args.kind === 'image') result = { content: [{ type: 'image', data: 'aGVsbG8=', mimeType: 'image/png' }, { type: 'resource', resource: { uri: 'file:///fixture', text: 'embedded text' } }, { type: 'resource_link', name: 'report', uri: 'https://example.com/report' }] };
    else if (name === 'content' && args.kind === 'long') result = { content: [{ type: 'text', text: 'x'.repeat(100020) }] };
    else result = { content: [{ type: 'text', text: name }], ...(args.kind === 'error' ? { isError: true } : {}) };
  } else return send({ id, error: { code: -32601, message: 'Unknown method' } });
  send({ id, result });
});
