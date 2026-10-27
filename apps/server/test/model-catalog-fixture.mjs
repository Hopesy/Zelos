import { createServer } from 'node:http';

// Local provider fixture; records actual model IDs without real credentials or billing.
export async function startModelCatalogFixture(host = '127.0.0.1') {
  const requests = [], titleRequests = [];
  const state = { mode: 'ok' };
  const server = createServer(async (req, res) => {
    if (req.url === '/__requests') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(requests)); return; }
    if (req.url === '/__stop' && req.method === 'POST') { res.end('{}'); server.close(); return; }
    let raw = ''; for await (const chunk of req) raw += chunk;
    const input = raw ? JSON.parse(raw) : undefined;
    // Naming is a separate non-reasoning request that can finish after the
    // answer. Keep both records so effort assertions inspect the actual reply.
    const naming = input?.messages?.some(message => ['system', 'developer'].includes(message.role) && JSON.stringify(message.content).includes('[ZELOS_SESSION_TITLE]'));
    (naming ? titleRequests : requests).push({ path: req.url, headers: req.headers, input });
    if (req.method === 'GET') {
      if (state.mode === 'redirect') { res.writeHead(302, { Location: '/forwarded' }); res.end(); return; }
      if (state.mode === 'unauthorized') { res.writeHead(401); res.end('sensitive-fixture-key'); return; }
      if (state.mode === 'unsupported') { res.writeHead(404); res.end(); return; }
      res.setHeader('Content-Type', 'application/json');
      res.end(state.mode === 'malformed' ? '<html>not-json</html>' : JSON.stringify({ data: state.mode === 'empty' ? [] : [
        {id:'deepseek-v4.1-flash',context_window:1048576,max_output_tokens:393216}, {id:'gpt-5'}, {id:'custom-model'}, {id:'deepseek-v4.1-flash'}, {id:''}, {name:'no-id'},
      ] })); return;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const chunk = (delta, finish_reason = null) => `data: ${JSON.stringify({id:'catalog',object:'chat.completion.chunk',created:1,model:input.model,choices:[{index:0,delta,finish_reason}]})}\n\n`;
    res.write(chunk({role:'assistant',content:`Reply from ${input.model}`}));
    res.end(chunk({}, 'stop') + 'data: [DONE]\n\n');
  });
  await new Promise(done => server.listen(0, host, done));
  const origin = `http://${host}:${server.address().port}`;
  return { origin, baseUrl: origin + '/v1', requests, titleRequests, state, close: async () => {
    server.closeAllConnections(); await new Promise(done => server.close(done));
  } };
}
