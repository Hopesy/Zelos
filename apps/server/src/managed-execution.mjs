import { request } from 'node:http';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { SandboxBrokerClient } from './sandbox-broker-client.mjs';
import { decodeMount, validateContainerSpec } from './execution-layout.mjs';
const exec = promisify(execFile);
export function managedExecution() {
  const mode = process.env.ZELOS_SANDBOX_BROKER_MODE;
  if (mode && mode !== 'all') throw Error('Unknown execution mode; use all or leave empty');
  return mode === 'all';
}
export function executionClient() {
  if (!managedExecution()) throw Error('Managed execution is not enabled');
  return new SandboxBrokerClient(process.env.ZELOS_SANDBOX_BROKER_SOCKET, process.env.ZELOS_SANDBOX_BROKER_TOKEN);
}
export async function executionRequest(operation, signal) {
  const client = executionClient();
  return new Promise((done, reject) => {
    const req = request({ ...client.options('POST', '/v2/control'), signal }, res => {
      const parts = []; let size = 0;
      res.on('data', part => { size += part.length; if (size > 8 * 1024 * 1024) req.destroy(Error('Execution response is too large')); else parts.push(part); });
      res.on('error', reject);
      res.on('end', () => {
        try {
          const response = JSON.parse(Buffer.concat(parts).toString('utf8'));
          if (res.statusCode !== 200 || response.error) throw Object.assign(Error(response.error || 'Execution service refused the operation'), { code: response.code });
          done(response.value);
        } catch (error) { reject(error); }
      });
    });
    req.on('error', reject); req.setTimeout(45000, () => req.destroy(Error('Execution service response not confirmed; operation was not replayed')));
    req.end(JSON.stringify(operation));
  });
}
// Compatibility decoder lives in the trusted application. The service receives
// a typed role/scope, never this argv list, and rebuilds Docker arguments itself.
export function containerSpec(args) {
  const flags = new Map(), repeated = new Map(); let i = 1;
  const booleans = new Set(['--rm', '-i', '--interactive', '-d', '--read-only', '--no-healthcheck']);
  const values = new Set(['--name', '--label', '--user', '--runtime', '--network', '--cap-drop', '--security-opt', '--ipc', '--pids-limit', '--memory', '--memory-swap', '--cpus', '--ulimit', '--tmpfs', '--mount', '--workdir', '--entrypoint', '-e']);
  for (; i < args.length && args[i].startsWith('-'); i++) {
    const flag = args[i];
    if (booleans.has(flag)) { flags.set(flag, true); continue; }
    if (!values.has(flag) || typeof args[i + 1] !== 'string') throw Error('Unsupported container option');
    const value = args[++i]; flags.set(flag, value); const list = repeated.get(flag) || []; list.push(value); repeated.set(flag, list);
  }
  const labels = (repeated.get('--label') || []).filter(value => value.startsWith('zelos.'));
  const worker = args[i + 1], tail = args.slice(i + 1);
  const role = tail.length===1&&tail[0]==='/private/request.json' ? 'skill' : tail.includes('/opt/zelos/plugin-worker.mjs') ? ((repeated.get('-e') || []).includes('ZELOS_INSTALLER_NETWORK=1') ? 'installer' : 'plugin')
    : tail.includes('/opt/zelos/mcp-command.mjs') ? 'mcp' : tail.includes('/opt/zelos/file-tools.mjs') ? 'files' : tail.includes('/opt/zelos/browser.mjs') ? 'browser' : flags.get('-d') && worker === '-e' && tail[1] === 'setInterval(()=>{},60000)' ? 'workspace' : undefined;
  return validateContainerSpec({ role, name: flags.get('--name'), labels, mounts: (repeated.get('--mount') || []).map(decodeMount), cwd: flags.get('--workdir'),...(role==='skill'?{image:args[i]}:{}) });
}
export async function executionDocker(args, options = {}) {
  if (!managedExecution()) return exec('docker', args, { windowsHide: true, ...options });
  const op = args[0]; let operation;
  if (op === 'run') operation = { action: 'create', spec: containerSpec(args) };
  else if (op === 'version') operation = { action: 'version' };
  else if (op === 'image' && args[1] === 'inspect') operation = { action: 'image', ...(args[2]?.startsWith('zelos-skill-')?{skillImage:args[2]}:{}),format: args.includes('--format') ? args[args.indexOf('--format') + 1] : undefined };
  else if (op === 'ps') operation = { action: 'list', label: args[args.indexOf('--filter') + 1] };
  else if (op === 'inspect') operation = { action: 'inspect', name: args[1] };
  else if (['rm', 'pause', 'unpause'].includes(op)) operation = { action: op, names: args.slice(1).filter(v => v !== '-f') };
  else if (op === 'exec') {
    const offset = args[1] === '-i' ? 2 : 1;
    operation = { action: 'exec', name: args[offset], command: args.slice(offset + 1) };
  } else throw Error('Unsupported managed execution operation');
  const value = await executionRequest(operation, options.signal);
  return { stdout: typeof value === 'string' ? value : JSON.stringify(value), stderr: '' };
}
export function executionProcess(args) {
  if (!managedExecution()) return { command: 'docker', args };
  let operation;
  if (args[0] === 'run') operation = { action: 'stream', spec: containerSpec(args) };
  else if (args[0] === 'exec' && args[1] === '-i' && args.slice(3).join(' ') === 'node /opt/zelos/runner.mjs') operation = { action: 'workspace-run', name: args[2] };
  else throw Error('Unsupported managed process');
  // A small local transport process retains standard ChildProcess semantics for
  // Pi, plugin and browser clients. It never has a Docker socket or host mount.
  return { command: process.execPath, args: [fileURLToPath(new URL('./execution-stream.mjs', import.meta.url)), Buffer.from(JSON.stringify(operation)).toString('base64url')] };
}
export function executionSpawn(args, options = {}) {
  const process = executionProcess(args);
  return spawn(process.command, process.args, { ...options, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
}
