// Also runs through stdin inside the deployed app; only Node built-ins are used
// until the optional probe imports that deployment's actual SandboxService.
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';
import { readFile } from 'node:fs/promises';

// Explicit CA trust plus ordinary TLS hostname verification, including when the
// diagnostic reaches the proxy by its Docker DNS name instead of the public IP.
export function trustedHttpsFetch({ ca, connectHost, connectPort } = {}) {
  return async (input, options = {}) => {
    const request = new Request(input, options), url = new URL(request.url);
    if (url.protocol !== 'https:') throw Error('HTTPS proxy checks require an https:// URL.');
    const body = ['GET', 'HEAD'].includes(request.method) ? undefined : Buffer.from(await request.arrayBuffer());
    return new Promise((accept, reject) => {
      const operation = httpsRequest({ hostname: connectHost || url.hostname, port: connectPort || url.port || 443,
        servername: url.hostname, path: url.pathname + url.search, method: request.method, ca,
        headers: { ...Object.fromEntries(request.headers), host: url.host }, signal: request.signal }, response => {
        const headers = new Headers();
        for (let index = 0; index < response.rawHeaders.length; index += 2) headers.append(response.rawHeaders[index], response.rawHeaders[index + 1]);
        accept(new Response([204, 205, 304].includes(response.statusCode) ? null : Readable.toWeb(response), { status: response.statusCode, headers }));
      });
      operation.on('error', reject);
      operation.end(body);
    });
  };
}

export async function checkDeployedService({ url = 'http://127.0.0.1:3100', runtime = false, proxy = false, fetcher = fetch, serverRoot = process.cwd(), timeout = 10000, log = () => {} } = {}) {
  const base = new URL(url.endsWith('/') ? url : url + '/');
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) throw Error('Provide an HTTP(S) service URL without credentials.');
  const checks = [];
  async function check(name, action) {
    const start = Date.now();
    try { const detail = await action(); checks.push({ name, ok: true, ms: Date.now() - start, detail }); }
    catch (error) { checks.push({ name, ok: false, ms: Date.now() - start, error: error.message }); }
    log(checks.at(-1));
  }
  async function request(path, options) {
    const response = await fetcher(new URL(path, base), { ...options, signal: AbortSignal.timeout(timeout) });
    if (!response.ok) { await response.body?.cancel(); throw Error(`${path}: HTTP ${response.status}`); }
    return response;
  }
  await check('API and database', async () => {
    // /api/health performs a real SELECT 1 against the configured database.
    const health = await (await request('api/health')).json();
    if (health.ok !== true || health.service !== 'Zelos') throw Error('Unexpected Zelos health response.');
    return { version: health.version, imageProfile: health.imageProfile };
  });
  await check('Web and JavaScript asset', async () => {
    const html = await (await request('')).text();
    if (!/Zelos/i.test(html)) throw Error('Zelos Web page is missing.');
    const asset = html.match(/<script\b[^>]*\bsrc=["']([^"']+)["']/i)?.[1];
    if (!asset || new URL(asset, base).origin !== base.origin) throw Error('Expected a local Web JavaScript entry.');
    const bytes = await (await request(asset)).arrayBuffer();
    if (bytes.byteLength < 20) throw Error('Web JavaScript entry is empty.');
    return { asset, bytes: bytes.byteLength };
  });
  await check('Account initialization endpoint', async () => {
    const status = await (await request('api/auth/status')).json();
    if (typeof status.setupRequired !== 'boolean' || typeof status.registrationAllowed !== 'boolean') throw Error('Invalid account status response.');
    return { setupRequired: status.setupRequired };
  });
  await check('A2A Agent Card and endpoint', async () => {
    const card = await (await request('.well-known/agent-card.json')).json();
    const endpoint = card.supportedInterfaces?.find(item => item.protocolBinding === 'JSONRPC');
    if (card.name !== 'Zelos' || !endpoint?.url || !card.skills?.length) throw Error('Incomplete Zelos Agent Card.');
    if (!['http:', 'https:'].includes(new URL(endpoint.url).protocol)) throw Error('Invalid public A2A URL.');
    // Authentication rejection proves the actual JSON-RPC route is mounted,
    // without creating a task or using a user's credentials.
    const response = await fetcher(new URL('api/a2a', base), { method: 'POST', signal: AbortSignal.timeout(timeout),
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method: 'tasks/get', params: { id: randomUUID() } }) });
    await response.body?.cancel();
    if (response.status !== 401) throw Error(`A2A authentication probe: expected HTTP 401, received ${response.status}.`);
    return { publicUrl: endpoint.url, protocolVersion: endpoint.protocolVersion };
  });
  if (runtime) await check('Isolated Shell / Node / Git execution', async () => {
    const { SandboxService } = await import(pathToFileURL(resolve(serverRoot, 'dist/sandbox.js')).href);
    const sandbox = new SandboxService();
    // Do not call application bootstrap: it recovers containers belonging to
    // the main service. This instance owns only its temporary probe container.
    try {
      const status = await sandbox.status();
      if (!status.available) throw Error(status.message || status.reason || 'Execution environment unavailable.');
      const marker = `zelos-check-${randomUUID()}`;
      const output = await sandbox.run({ kind: 'code', language: 'shell', timeoutSeconds: 60,
        code: `set -eu\ngit --version\nnode -e 'const fs=require("node:fs");fs.writeFileSync("probe.txt","${marker}");if(fs.readFileSync("probe.txt","utf8")!=="${marker}")process.exit(1);console.log("${marker}")'` }, AbortSignal.timeout(65000));
      if (output.result?.exitCode !== 0 || !output.result?.stdout?.includes(marker)) throw Error('Execution probe returned an invalid result.');
      return { image: status.image, exitCode: output.result.exitCode };
    } finally { await sandbox.onApplicationShutdown(); }
  });
  if (proxy) await check('HTTPS proxy and certificate verification', async () => {
    if (!process.env.ZELOS_CHECK_CA) throw Error('The HTTPS check needs the deployment root certificate.');
    const result = await checkDeployedService({ url: process.env.WEB_ORIGINS?.split(',')[0] || process.env.A2A_PUBLIC_URL,
      fetcher: trustedHttpsFetch({ ca: process.env.ZELOS_CHECK_CA, connectHost: 'edge', connectPort: 443 }), timeout });
    if (!result.ok) throw Error(result.checks.filter(check => !check.ok).map(check => `${check.name}: ${check.error}`).join('; '));
    return { publicUrl: result.url, checks: result.checks.length };
  });
  return { ok: checks.every(check => check.ok), url: base.href, checkedAt: new Date().toISOString(), scope: runtime ? 'service-and-execution' : 'http-service', checks };
}

if (process.argv[1] === '-' || (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { url: { type: 'string' }, ca: { type: 'string' }, runtime: { type: 'boolean' }, proxy: { type: 'boolean' }, json: { type: 'boolean' }, help: { type: 'boolean' } } });
    if (values.help) console.log('node scripts/check-deployed-service.mjs [--url https://zelos.internal] [--ca certs/zelos-root.crt] [--json]\nInside the deployed app, add --runtime and --proxy to check execution and the HTTPS entry.');
    else {
      const result = await checkDeployedService({ ...values, ...(values.ca ? { fetcher: trustedHttpsFetch({ ca: await readFile(values.ca) }) } : {}), log: values.json ? undefined : check => console.log(`[${check.ok ? 'PASS' : 'FAIL'}] ${check.name} (${check.ms} ms)${check.error ? ': ' + check.error : ''}`) });
      console.log(values.json ? JSON.stringify(result, null, 2) : `Zelos service check: ${result.ok ? 'PASSED' : 'FAILED'} (${result.checks.filter(check => check.ok).length}/${result.checks.length})`);
      process.exitCode = result.ok ? 0 : 1;
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
