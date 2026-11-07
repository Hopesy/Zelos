import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, rm, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { respond } from './mcp-fixture.mjs';

test('official MCP OAuth: browser callback, PKCE, encrypted grants, refresh, logout and local private transport', { timeout: 150000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-mcp-oauth-'));
  const metadataRequests=[];
  const codes = new Map(), refreshTokens = new Map(), accessTokens = new Map(), secrets = [], events = [];
  let origin, registrations = 0, tokenRequests = 0, refreshes = 0, effects = 0, minted = 0, rejectRefresh = false, requireExtra = false, worker, cimd = false, issuerParameter = true;
  const json = (res, value, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
  const issuer = createServer(async (req, res) => {
    let raw = ''; for await (const part of req) raw += part;
    if (req.url === '/custom-resource-metadata') return json(res, { resource: origin + '/mcp', authorization_servers: [origin], scopes_supported: ['docs.read', 'offline_access'] });
    if(req.url==='/custom-authorization-metadata')metadataRequests.push(req.url);
    if (req.url === '/.well-known/oauth-authorization-server'||req.url==='/custom-authorization-metadata') return json(res, { issuer: origin, authorization_endpoint: origin + '/authorize', token_endpoint: origin + '/token', registration_endpoint: origin + '/register',
      response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'], authorization_response_iss_parameter_supported: issuerParameter, client_id_metadata_document_supported: cimd });
    if (req.url === '/register') {
      const metadata = JSON.parse(raw), clientSecret = 'client-secret-' + ++registrations; secrets.push(clientSecret);
      return json(res, { ...metadata, client_id: 'fixture-client-' + registrations, client_secret: clientSecret }, 201);
    }
    if (req.url.startsWith('/authorize?')) {
      const input = new URL(req.url, origin).searchParams, code = randomUUID();
      assert.equal(input.get('code_challenge_method'), 'S256');
      codes.set(code, { challenge: input.get('code_challenge'), redirect: input.get('redirect_uri'), scope: input.get('scope') });
      assert.equal(input.get('resource'), origin + '/mcp', 'custom resource metadata from the challenge is used');
      const callback = new URL(input.get('redirect_uri')); callback.searchParams.set('code', code); callback.searchParams.set('state', input.get('state')); if(issuerParameter)callback.searchParams.set('iss', origin);
      res.writeHead(302, { location: callback.href }); res.end(); return;
    }
    if (req.url === '/token') {
      tokenRequests++;
      const input = new URLSearchParams(raw);
      let scope;
      if (input.get('grant_type') === 'authorization_code') {
        const entry = codes.get(input.get('code'));
        if (!entry || entry.redirect !== input.get('redirect_uri') || entry.challenge !== createHash('sha256').update(input.get('code_verifier') || '').digest('base64url')) return json(res, { error: 'invalid_grant' }, 400);
        scope = entry.scope; codes.delete(input.get('code'));
      } else {
        refreshes++;
        if (rejectRefresh || !refreshTokens.has(input.get('refresh_token'))) return json(res, { error: 'invalid_grant' }, 400);
        scope = refreshTokens.get(input.get('refresh_token')); refreshTokens.delete(input.get('refresh_token'));
      }
      const access_token = 'access-secret-' + ++minted, refresh_token = 'refresh-secret-' + minted;
      secrets.push(access_token, refresh_token); accessTokens.set(access_token, scope); refreshTokens.set(refresh_token, scope);
      return json(res, { access_token, refresh_token, token_type: 'Bearer', expires_in: 3600, scope });
    }
    if (req.url === '/mcp') {
      const token = req.headers.authorization?.replace(/^Bearer /, '');
      if (!accessTokens.has(token)) { res.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${origin}/custom-resource-metadata"` }); res.end(); return; }
      if (requireExtra && !accessTokens.get(token)?.includes('docs.write')) { res.writeHead(403, { 'www-authenticate': `Bearer error="insufficient_scope", scope="docs.write", resource_metadata="${origin}/custom-resource-metadata"` }); res.end(); return; }
      if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
      const message = JSON.parse(raw); events.push(message);
      if (message.method === 'tools/call') effects++;
      const result = message.method === 'tools/call' && message.params.arguments?.text === 'echo credential'
        ? { jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: token }] } } : await respond(message);
      return json(res, result, result ? 200 : 202);
    }
    res.writeHead(404); res.end();
  });
  await new Promise(done => issuer.listen(0, '127.0.0.1', done)); origin = `http://127.0.0.1:${issuer.address().port}`;
  Object.assign(process.env, { DATA_DIR: directory, ZELOS_HOME:directory,HOME:directory,USERPROFILE:directory,DATABASE_URL: '', NODE_ENV: 'test', ZELOS_TEST_ALLOW_LOOPBACK: 'true', ALLOW_REGISTRATION: 'true', AGENT_MODEL: '', AGENT_API_KEY: '', PI_OFFLINE: '1' });
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js'), { McpService } = await import('../dist/mcp.js'), { DeviceExecution } = await import('../dist/device-execution.js'), { Config } = await import('../dist/config.js');
  const {SandboxService}=await import('../dist/sandbox.js'),{WorkspacesService}=await import('../dist/workspaces.js'),{PluginPackages}=await import('../dist/plugin-packages.js');
  for(const Type of [SandboxService,WorkspacesService,PluginPackages])t.mock.method(Type.prototype,'onApplicationBootstrap',async()=>{});
  t.mock.method(McpService.prototype,'recoverContainers',async()=>{});
  const app = await createApp(true); await app.listen(0, '127.0.0.1');
  const http = app.getHttpAdapter().getInstance(), db = app.get(Database), service = app.get(McpService), devices = app.get(DeviceExecution), config = app.get(Config), appOrigin = await app.getUrl();
  let cookie, owner, cloud;
  const api = async (method, path, payload, auth = cookie) => {
    const res = await http.inject({ method, url: '/api' + path, payload, headers: { host: new URL(appOrigin).host, origin: appOrigin, ...(auth ? { cookie: auth } : {}) } });
    return { status: res.statusCode, data: res.headers['content-type']?.includes('json') ? res.json() : res.body, cookie: res.headers['set-cookie']?.split(';')[0] };
  };
  const ok = (res, status = 200) => { assert.equal(res.status, status, JSON.stringify(res.data)); return res.data; };
  const latest = async row => ok(await api('GET', '/mcp')).find(item => item.id === row.id);
  const login = async row => ok(await api('POST', `/mcp/${row.id}/oauth/login`, { version: row.version }), 201);
  const redirect = async auth => (await fetch(auth.authorizationUrl, { redirect: 'manual' })).headers.get('location');
  const callback = async url => http.inject({ method: 'GET', url: new URL(url).pathname + new URL(url).search });
  const complete = async row => { const auth = await login(row), url = await redirect(auth); assert.equal((await callback(url)).statusCode, 200); return { row: await latest(row), url }; };
  const wait = async fn => { for (let n = 0; n < 300; n++) { const result = await fn(); if (result) return result; await delay(20); } throw Error('Timed out'); };
  const call = async (row, text = 'ok') => {
    const task = { id: randomUUID(), owner_id: owner.id, workspace_id: row.workspaceId };
    try { return await service.tools(task, 'oauth-test').find(tool => tool.name === 'mcp_call').execute(randomUUID(), { serverId: row.id, tool: 'echo', args: { text } }); }
    finally { await service.finish(task); }
  };
  try {
    const user = await api('POST', '/auth/register', { email: 'oauth@zelos.test', password: randomUUID(), name: 'OAuth' }); owner = ok(user, 201); cookie = user.cookie;
    const other = await api('POST', '/auth/register', { email: 'oauth-other@zelos.test', password: randomUUID(), name: 'Other' }, '');
    cloud = ok(await api('POST', '/mcp', { name: 'OAuth documents', target: 'cloud', connection: { transport: 'http', url: origin + '/mcp' } }), 201);
    await t.test('a 401 is sign-in required, owner-only login uses PKCE, and the callback is one-time and independent of application cookies', async () => {
      assert.equal((await api('POST', `/mcp/${cloud.id}/probe`, { version: cloud.version })).status, 400);
      cloud = await latest(cloud); assert.equal(cloud.oauth.status, 'required'); assert.equal(effects, 0);
      assert.equal((await api('POST', `/mcp/${cloud.id}/oauth/login`, { version: cloud.version }, other.cookie)).status, 404);
      const { row, url } = await complete(cloud); cloud = row;
      assert.equal(cloud.oauth.status, 'connected'); assert.ok(cloud.checkedAt); assert.equal(cloud.error, null);
      const count = tokenRequests; assert.equal((await callback(url)).statusCode, 400); assert.equal(tokenRequests, count);
      cloud = ok(await api('PATCH', `/mcp/${cloud.id}/enabled`, { version: cloud.version, enabled: true }));
      assert.equal((await call(cloud)).content[0].text, 'ok');
      assert.equal((await call(cloud, 'echo credential')).content[0].text, '[已隐藏]');
      const publicValue = JSON.stringify(await api('GET', '/mcp')), stored = await db.one('SELECT secret FROM mcp_oauth WHERE server_id=$1', [cloud.id]);
      for (const secret of secrets) { assert.ok(!publicValue.includes(secret)); assert.ok(!stored.secret.includes(secret)); }
      assert.ok(config.decrypt(stored.secret).includes('refresh-secret-'));
    });
    await t.test('resource-bound MCP uses the live OAuth grant, refreshes and checks the authorization endpoint identity',async()=>{
      const {ServiceResources}=await import('../dist/service-resources.js'),profiles=app.get(ServiceResources);
      await profiles.capture(owner.id,{name:'oauth-resource',expectedRevision:0,execution:{kind:'isolated'},mcp:[{id:cloud.id,version:cloud.version}]});
      const selected=await profiles.select(owner.id,{name:'oauth-resource',revision:1}),task={id:randomUUID(),owner_id:owner.id};
      assert.equal(selected.metadata.mcp[0].oauth,true,'implicit MCP OAuth grants are recognized');
      await db.transaction(async tx=>{await tx.query("INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES($1,$2,'OAuth resource','Fixture','completed')",[task.id,owner.id]);await profiles.bind(tx,owner.id,task.id,selected);});
      accessTokens.clear();const before=refreshes;
      try{
        const execute=()=>service.tools(task,'bound-oauth').find(tool=>tool.name==='mcp_call').execute(randomUUID(),{serverId:cloud.id,tool:'echo',args:{text:'resource oauth receipt'}});
        assert.equal((await execute()).content[0].text,'resource oauth receipt');assert.equal(refreshes,before+1);
        cloud=await service.probe(owner.id,cloud.id,{version:cloud.version});await profiles.assertAuthorized(owner.id,task.id);
        assert.equal((await execute()).content[0].text,'resource oauth receipt','catalog probes preserve OAuth authorization identity');
        const original=await db.one('SELECT connection FROM mcp_servers WHERE id=$1',[cloud.id]);
        const modified=JSON.parse(config.decrypt(original.connection));modified.url=origin+'/other-environment';
        try{await db.query('UPDATE mcp_servers SET connection=$2 WHERE id=$1',[cloud.id,config.encrypt(JSON.stringify(modified))]);
          await assert.rejects(profiles.assertAuthorized(owner.id,task.id),/授权配置已变化/);
        }finally{await db.query('UPDATE mcp_servers SET connection=$2 WHERE id=$1',[cloud.id,original.connection]);}
      }finally{await service.finish(task);}
    });
    await t.test('concurrent conversations share one refresh after token rejection, and a new service reads the durable grant', async () => {
      accessTokens.clear(); const count = refreshes;
      const results = await Promise.all([call(cloud, 'first'), call(cloud, 'second')]);
      assert.deepEqual(results.map(result => result.content[0].text), ['first', 'second']); assert.equal(refreshes, count + 1);
      const restarted = new McpService(db, config, devices);
      try { assert.equal((await restarted.loginStatus(owner.id, cloud.id)).status, 'connected'); }
      finally { await restarted.onModuleDestroy(); }
      const row = await db.one('SELECT * FROM mcp_oauth WHERE server_id=$1', [cloud.id]), value = JSON.parse(config.decrypt(row.secret));
      value.state.tokensExpireAt = Date.now() - 1;
      await db.query('UPDATE mcp_oauth SET secret=$2 WHERE server_id=$1', [cloud.id, config.encrypt(JSON.stringify(value))]);
      const before = refreshes; await call(cloud); assert.equal(refreshes, before + 1, 'expiry refresh happens before the request');
    });
    await t.test('wrong state, wrong issuer, old login attempts, cancellation and config replacement cannot install credentials', async () => {
      const first = await login(cloud), old = await redirect(first), second = await login(cloud), url = new URL(await redirect(second));
      assert.equal((await callback(old)).statusCode, 400);
      const wrong = new URL(url); wrong.searchParams.set('state', 'f'.repeat(64));
      assert.equal((await callback(wrong.href)).statusCode, 400);
      const count = tokenRequests; url.searchParams.set('iss', 'https://wrong.example');
      assert.equal((await callback(url.href)).statusCode, 400); assert.equal(tokenRequests, count);
      assert.equal((await service.loginStatus(owner.id, cloud.id)).status, 'required');
      const pending = await login(cloud), denied = new URL(pending.authorizationUrl).searchParams.get('state');
      assert.equal((await http.inject({ method: 'GET', url: `/api/mcp/oauth/callback?state=${denied}&error=access_denied` })).statusCode, 400);
      const again = await login(cloud), cancelled = await redirect(again);
      assert.equal((await api('DELETE', `/mcp/${cloud.id}/oauth`, undefined, other.cookie)).status, 404);
      cloud = ok(await api('DELETE', `/mcp/${cloud.id}/oauth`));
      assert.equal(cloud.oauth.status, 'signed_out'); assert.equal(cloud.enabled, false);
      assert.equal((await callback(cancelled)).statusCode, 400);
      const editing = await login(cloud), stale = await redirect(editing);
      cloud = ok(await api('PATCH', `/mcp/${cloud.id}`, { version: cloud.version, name: 'Changed', target: 'cloud' }));
      assert.equal((await callback(stale)).statusCode, 400);
    });
    await t.test('a scope challenge asks for consent again and retains earlier scopes rather than silently refreshing the old grant', async () => {
      cloud = (await complete(cloud)).row;
      cloud = ok(await api('PATCH', `/mcp/${cloud.id}/enabled`, { version: cloud.version, enabled: true }));
      requireExtra = true; const count = refreshes, before = effects;
      await assert.rejects(call(cloud), error => error.code === 'MCP_AUTH_REQUIRED');
      assert.equal(refreshes, count); assert.equal(effects, before);
      const auth = await login(cloud), scope = new URL(auth.authorizationUrl).searchParams.get('scope');
      assert.ok(scope.includes('docs.write')); assert.ok(scope.includes('docs.read')); assert.ok(scope.includes('offline_access'));
      assert.equal((await callback(await redirect(auth))).statusCode, 200);
      cloud = await latest(cloud); assert.equal((await call(cloud)).content[0].text, 'ok'); requireExtra = false;
    });
    await t.test('a revoked refresh grant requires new login and never executes a protected tool', async () => {
      cloud = (await complete(cloud)).row;
      cloud = ok(await api('PATCH', `/mcp/${cloud.id}/enabled`, { version: cloud.version, enabled: true }));
      accessTokens.clear(); rejectRefresh = true; const count = effects;
      await assert.rejects(call(cloud), error => error.code === 'MCP_AUTH_REQUIRED');
      assert.equal(effects, count); assert.equal((await service.loginStatus(owner.id, cloud.id)).status, 'required');
      rejectRefresh = false;
    });
    await t.test('desktop HTTP OAuth runs on the approved device with no secret in local or cloud execution receipts', async () => {
      const device = await devices.register(owner.id, { name: 'OAuth local', platform: process.platform }), workspace = await devices.bind(owner.id, device.id, { id: randomUUID(), name: 'Local OAuth' });
      const root = join(directory, 'local-root'), stateDir = join(directory, 'local-state'); await mkdir(root);
      worker = spawn(process.execPath, [fileURLToPath(new URL('../dist/executor/worker.js', import.meta.url))], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
      worker.send({ type: 'start', settings: { origin: appOrigin, token: device.token, stateDir, grants: [{ id: workspace.id, root, name: 'Local OAuth' }] } });
      await wait(() => devices.online(device.id));
      let local = ok(await api('POST', '/mcp', { name: 'Local OAuth service', target: 'desktop', workspaceId: workspace.id, connection: { transport: 'http', url: origin + '/mcp' } }), 201);
      assert.equal(local.oauth.status, 'signed_out', 'same URL does not share another server grant');
      local = (await complete(local)).row;
      local = ok(await api('PATCH', `/mcp/${local.id}/enabled`, { version: local.version, enabled: true }));
      assert.equal((await call(local, 'echo credential')).content[0].text, '[已隐藏]');
      accessTokens.clear(); const before = refreshes;
      assert.equal((await call(local, 'after local refresh')).content[0].text, 'after local refresh'); assert.equal(refreshes, before + 1);
      const persisted = JSON.stringify(await db.rows('SELECT * FROM execution_calls'));
      const receipts = await readdir(join(stateDir, 'receipts'));
      const localText = (await Promise.all(receipts.map(name => readFile(join(stateDir, 'receipts', name), 'utf8')))).join('\n');
      for (const secret of secrets) { assert.ok(!persisted.includes(secret), 'cloud receipt leaked credential'); assert.ok(!localText.includes(secret), 'local receipt leaked credential'); }
      ok(await api('DELETE', `/mcp/${local.id}/oauth`));
      assert.equal(await db.one('SELECT * FROM mcp_oauth WHERE server_id=$1', [local.id]), undefined);
    });
    await t.test('CIMD uses a Zelos metadata identity, has a server-bound callback without iss and never falls back to DCR', async()=>{
      let row=ok(await api('POST','/mcp',{name:'CIMD',target:'cloud',connection:{transport:'http',url:origin+'/mcp',oauth:{clientRegistration:'cimd',clientMetadataUrl:'https://zelos.test/client.json',authServerMetadataUrl:origin+'/custom-authorization-metadata',clientName:'Scoped Zelos'}}}),201);
      const count=registrations;
      assert.equal((await api('POST',`/mcp/${row.id}/oauth/login`,{version:row.version})).status,400);
      assert.equal(registrations,count);
      cimd=true; issuerParameter=false;
      const auth=await login(row),url=new URL(auth.authorizationUrl);
      assert.equal(url.searchParams.get('client_id'),'https://zelos.test/client.json');assert.ok(metadataRequests.length>0,'explicit authorization metadata endpoint is used');
      assert.equal(new URL(url.searchParams.get('redirect_uri')).pathname,`/api/mcp/oauth/callback/${row.id}`);
      const back=new URL(await redirect(auth)),wrong=new URL(back);wrong.pathname='/api/mcp/oauth/callback/wrong-server';
      assert.equal((await callback(wrong.href)).statusCode,400);
      assert.equal((await callback(back.href)).statusCode,200);assert.equal((await callback(back.href)).statusCode,400);
      row=await latest(row); assert.equal(row.oauth.status,'connected'); assert.equal(registrations,count);
      cimd=false; issuerParameter=true;
      assert.equal((await api('POST','/mcp',{name:'Invalid CIMD',target:'cloud',connection:{transport:'http',url:origin+'/mcp',oauth:{clientRegistration:'cimd',clientMetadataUrl:'http://invalid/client.json'}}})).status,400);
    });
    await t.test('per-tool policies are owner checked, versioned, retained across probes and enforced against raw calls',async()=>{
      cloud=(await complete(cloud)).row;cloud=ok(await api('PATCH',`/mcp/${cloud.id}/enabled`,{version:cloud.version,enabled:true}));
      const path=`/mcp/${cloud.id}/tools`,before=effects,oldVersion=cloud.version;
      assert.equal((await api('PATCH',path,{version:oldVersion,toolExposure:{echo:'hidden'}},other.cookie)).status,404);
      assert.equal((await api('PATCH',path,{version:oldVersion,toolExposure:{missing:'direct'}})).status,400);
      cloud=ok(await api('PATCH',path,{version:oldVersion,toolExposure:{echo:'hidden'}}));assert.equal(cloud.enabled,true);
      assert.equal((await api('PATCH',path,{version:oldVersion,toolExposure:{}})).status,409);
      await assert.rejects(call(cloud),/不存在|未启用/);assert.equal(effects,before);
      cloud=ok(await api('POST',`/mcp/${cloud.id}/probe`,{version:cloud.version}),201);assert.equal(cloud.toolExposure.echo,'hidden');
      cloud=ok(await api('PATCH',path,{version:cloud.version,toolExposure:{echo:'direct'}}));assert.equal((await call(cloud)).content[0].text,'ok');
    });
    if (process.env.MCP_OAUTH_UI === '1') {
      ok(await api('DELETE', `/mcp/${cloud.id}/oauth`));
      cloud = ok(await api('GET', '/mcp')).find(row => row.id === cloud.id);
      let stop; const stopped = new Promise(done => stop = done);
      const control = createServer((req, res) => {
        if (req.url === '/__fixture') { res.writeHead(302, { 'Set-Cookie': cookie + '; Path=/; HttpOnly; SameSite=Strict', location: appOrigin + '/#/settings/mcp' }); res.end(); }
        else if (req.url === '/__stop') { res.end('ok'); stop(); }
        else { res.writeHead(404); res.end(); }
      });
      await new Promise(done => control.listen(0, '127.0.0.1', done));
      const controlUrl = `http://127.0.0.1:${control.address().port}`;
      console.log(JSON.stringify({ origin: appOrigin, fixtureUrl: controlUrl + '/__fixture', controlUrl, serverId: cloud.id, serverName: cloud.name }));
      await stopped; control.closeAllConnections(); await new Promise(done => control.close(done));
    }
  } finally {
    if (worker?.connected) { const exited = new Promise(done => worker.once('exit', done)); worker.send({ type: 'shutdown' }); await exited; }
    await app.close(); issuer.closeAllConnections(); await new Promise(done => issuer.close(done));
    const inside = relative(resolve(tmpdir()), resolve(directory)); assert.ok(inside.startsWith('zelos-mcp-oauth-') && !inside.startsWith('..') && !isAbsolute(inside));
    await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});
