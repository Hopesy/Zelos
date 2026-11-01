import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { validateContainerSpec } from './execution-layout.mjs';
import { sandboxIsolation } from './sandbox-policy.mjs';
import { executionFrames, writeFrame, decodeChunk, streamChunkBytes } from './execution-protocol.mjs';
import { executionMounts } from './execution-mounts.mjs';
import { setTimeout as delay } from 'node:timers/promises';

const exec = promisify(execFile);
const docker = (args, timeout = 30000) => exec('docker', args, { windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024 });
const fail = (message, code = 'INVALID_EXECUTION_REQUEST') => Object.assign(Error(message), { code });
const strict = (value, keys) => {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) throw fail('Unknown execution fields');
};

export function createManagedBroker({ image, runtime, dataVolume, dataRoot, namespace, fault, skillImages = [] }) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(dataVolume || '')) throw Error('Managed execution requires an operator-owned named data volume');
  const entries = new Map(), streams = new Set(); let closing = false, closed;
  const volumeKey = createHash('sha256').update(dataVolume).digest('hex').slice(0, 20);
  const mounts = executionMounts({ dataRoot, entries, docker, fault });
  const limits = { workspace: 4, plugin: 8, installer: 4, mcp: 16, browser: 2, files: 8, skill: 4 };
  const approvedImages=new Set(skillImages.length?skillImages:(process.env.ZELOS_SKILL_IMAGES||'').split(',').filter(Boolean));
  async function skillImage(name){
    if(!approvedImages.has(name))throw fail('Skill runtime image is not installed in this execution service');
    const info=JSON.parse((await docker(['image','inspect',name])).stdout)[0];
    const checksum=info.Config.Labels?.['io.zelos.skill-runtime'];
    if(!/^[a-f0-9]{64}$/.test(checksum||'')||!name.endsWith(':'+checksum.slice(0,16)))throw fail('Skill runtime image version is invalid');
    return {Id:info.Id,Config:{Labels:{'io.zelos.skill-runtime':checksum}}};
  }
  const lookup = handle => [...entries.values()].find(entry => entry.spec.name === handle || entry.id === handle);
  const requireEntry = handle => {
    const entry = lookup(handle);
    if (!entry || entry.removing) throw fail('Execution environment is not available', 'EXECUTION_NOT_FOUND');
    return entry;
  };
  async function remove(entry) {
    clearTimeout(entry.claimTimer);
    return entry.removing ||= (async () => {
      await entry.creating.catch(() => {});
      for (let attempt = 0; attempt < 2; attempt++) {
        try { await docker(['rm', '-f', entry.name]); entries.delete(entry.spec.name); return; }
        catch {
          try { if (!(await docker(['ps', '-aq', '--filter', `name=^/${entry.name}$`])).stdout.trim()) { entries.delete(entry.spec.name); return; } } catch {}
        }
      }
      fault(); throw fail('Container cleanup was not confirmed; new execution is disabled', 'CLEANUP_UNCONFIRMED');
    })();
  }
  async function create(raw, persistent) {
    const spec = validateContainerSpec(raw);
    if (persistent !== (spec.role === 'workspace')) throw fail('Invalid execution lifecycle');
    if (closing || entries.has(spec.name)) throw fail('Execution handle already exists or service is closing');
    if ([...entries.values()].filter(entry => entry.spec.role === spec.role).length >= limits[spec.role]) throw fail('Execution capacity is busy', 'EXECUTION_BUSY');
    const name = `zelos-managed-${namespace}-${createHash('sha256').update(spec.name).digest('hex').slice(0, 20)}`;
    const entry = { name, spec, busy: false, id: undefined, creating: Promise.resolve(), removing: undefined };
    // Reserve before Docker create; disconnect cleanup waits for create.
    entries.set(spec.name, entry);
    entry.creating = (async () => {
      const args = ['create', '-i', '--name', name, '--label', `zelos.managed=${namespace}`, '--label', `zelos.execution-volume=${volumeKey}`, '--label', spec.labels[0],
        ...sandboxIsolation(['installer', 'files'].includes(spec.role) ? 'plugin' : spec.role, { ...process.env, ZELOS_SANDBOX_RUNTIME: runtime }),
        '--log-driver', 'none', '--ulimit', 'nofile=512:512', '--ulimit', 'fsize=134217728:134217728',
        '--tmpfs', '/tmp:rw,size=256m,uid=1000,gid=1000,mode=1777'];
      for (const mount of spec.mounts) args.push('--mount', `type=volume,source=${dataVolume},volume-nocopy,volume-subpath=${mount.path},target=${mount.target}${mount.readOnly ? ',readonly' : ''}`);
      args.push('--workdir', spec.cwd || '/work');
      if (spec.role === 'installer') args.push('-e', 'ZELOS_INSTALLER_NETWORK=1');
      const worker = { plugin: 'plugin-worker.mjs', installer: 'plugin-worker.mjs', mcp: 'mcp-command.mjs', browser: 'browser.mjs', files: 'file-tools.mjs' }[spec.role];
      if(spec.role==='skill'){
        const approved=await Promise.all([...approvedImages].map(skillImage));
        if(!approved.some(value=>value.Id===spec.image))throw fail('Skill runtime image is not approved');
        args.push('--entrypoint','node',spec.image,'/opt/skill/entry.mjs','/private/request.json');
      }else args.push('--entrypoint', 'node', image, ...(worker ? ['/opt/zelos/' + worker] : ['-e', 'setInterval(()=>{},60000)']));
      entry.id = (await docker(args)).stdout.trim();
      if (persistent) {
        await mounts.withMounts(entry, async () => { await docker(['start', name]); entry.started = true; });
        // Reclaim a create whose response was lost before any runner attached.
        // This is an allocation handshake, never a deadline on running work.
        entry.claimTimer = setTimeout(() => { void remove(entry).catch(() => fault()); }, 60000);
        entry.claimTimer.unref();
      }
    })();
    try { await entry.creating; return entry; }
    catch (error) { await remove(entry); throw error; }
  }
  async function control(operation) {
    if (closing) throw fail('Execution service is closing');
    const { action } = operation || {};
    const allowed = { create: ['spec'], version: [], image: ['format','skillImage'], list: ['label'], inspect: ['name'], rm: ['names'], pause: ['names'], unpause: ['names'], exec: ['name', 'command'] }[action];
    if (!allowed) throw fail('Unknown execution control operation'); strict(operation, ['action', ...allowed]);
    if (action === 'create') return (await create(operation.spec, true)).id;
    if (action === 'version') return (await docker(['version', '--format', '{{.Server.Version}}'])).stdout;
    if (action === 'image') {
      if (operation.format !== undefined && operation.format !== '{{.Id}}') throw fail('Unknown image query');
      if(operation.skillImage){const info=await skillImage(operation.skillImage);return operation.format?info.Id:[info];}
      const id = (await docker(['image', 'inspect', image, '--format', '{{.Id}}'])).stdout.trim();
      return operation.format ? id : [{ Id: id }];
    }
    if (action === 'list') {
      if (!/^label=zelos\.(workspace|plugin|mcp|browser|files|skill)=[a-f0-9]{12,20}$/.test(operation.label || '')) throw fail('Invalid execution selector');
      return [...entries.values()].filter(entry => entry.spec.labels.includes(operation.label.slice(6)) && !entry.removing).map(entry => entry.id).filter(Boolean).join('\n');
    }
    if (['rm', 'pause', 'unpause'].includes(action)) {
      if (!Array.isArray(operation.names) || !operation.names.length || operation.names.length > 64 || operation.names.some(name => typeof name !== 'string' || !/^(zelos-[a-z0-9-]{1,120}|[a-f0-9]{64})$/.test(name))) throw fail('Invalid execution handles');
      const selected = operation.names.map(name => action === 'rm' ? lookup(name) : requireEntry(name)).filter(Boolean);
      if (action === 'rm') await Promise.all(selected.map(remove));
      else { await Promise.all(selected.map(entry => entry.creating)); await mounts.exclusive(async () => { for (const entry of selected) await docker([action, entry.name]); }); }
      return '';
    }
    const entry = requireEntry(operation.name); await entry.creating;
    if (action === 'inspect') {
      const info = JSON.parse((await docker(['inspect', entry.name])).stdout)[0];
      // Never reveal host mount sources or another container's metadata.
      return [{ Id: entry.id, Name: '/' + entry.spec.name, Image: info.Image, State: { Running: info.State.Running, Paused: info.State.Paused },
        Config: { User: info.Config.User, Labels: info.Config.Labels }, HostConfig: { NetworkMode: info.HostConfig.NetworkMode, ReadonlyRootfs: info.HostConfig.ReadonlyRootfs, Runtime: info.HostConfig.Runtime } }];
    }
    const command = operation.command;
    if (entry.spec.role !== 'workspace' || !Array.isArray(command) || !command.every(value => typeof value === 'string')) throw fail('Invalid workspace query');
    const usage = command.length === 3 && command.join(' ') === 'du -sk /work';
    const preview = command.length === 4 && command[0] === 'node' && command[1] === '/opt/zelos/preview-fetch.mjs' && /^\d{4,5}$/.test(command[2]) && Number(command[2]) >= 1024 && Number(command[2]) <= 65535 && command[3].length <= 8192 && !/[\x00-\x1f]/.test(command[3]);
    if (!usage && !preview) throw fail('Arbitrary container exec is not exposed');
    return (await docker(['exec', entry.name, ...command], preview ? 10000 : 3000)).stdout;
  }
  async function handleControl(req, res) {
    let operation, pending;
    const disconnected = () => {
      if (!res.writableFinished && operation?.action === 'create') void (async () => {
        await pending?.catch(() => {});
        const entry = lookup(operation.spec?.name); if (entry) await remove(entry);
      })().catch(() => fault());
    };
    res.once('close', disconnected);
    const handshake = setTimeout(() => req.destroy(Error('Incomplete control request')), 10000);
    try {
      let size = 0; const parts = [];
      for await (const part of req) { size += part.length; if (size > 64 * 1024) throw fail('Execution control request is too large'); parts.push(part); }
      clearTimeout(handshake);
      operation = JSON.parse(Buffer.concat(parts).toString('utf8'));
      pending = control(operation);
      const value = await pending;
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ value }));
    } catch (error) {
      res.writeHead(error.code === 'EXECUTION_BUSY' ? 503 : 400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: error.message, code: error.code }));
    } finally { clearTimeout(handshake); }
  }
  function handleStream(req, res) {
    if (closing || streams.size >= 40) { res.writeHead(503); res.end(JSON.stringify({ error: 'Execution capacity is busy' })); return; }
    let entry, starting, child, cleanup, descriptor, eof = false, pumps;
    const job = { finish: (error, code = 1) => cleanup ||= (async () => {
      clearTimeout(handshake);
      await starting?.catch(() => {});
      let confirmed = true;
      if (child && error) { child.stdin.destroy(); child.kill(); child.stdout.resume(); child.stderr.resume(); }
      if (entry) {
        // Preserve an idle workspace only after a normal, acknowledged exit.
        if (error || descriptor?.action !== 'workspace-run') {
          try { await remove(entry); } catch (failure) { confirmed = false; error = failure; }
        }
        entry.busy = false;
      }
      if (!res.destroyed) {
        if (error) res.write(JSON.stringify({ type: 'error', message: error.message }) + '\n');
        res.write(JSON.stringify({ type: 'exit', code: Number.isInteger(code) && code >= 0 && code <= 255 ? code : 1 }) + '\n');
        res.addTrailers({ 'zelos-sandbox-cleanup': confirmed ? 'confirmed' : 'failed' }); res.end();
      }
      streams.delete(job);
    })() };
    const handshake = setTimeout(() => void job.finish(Error('Execution handshake timed out')), 10000);
    streams.add(job);
    res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store', trailer: 'zelos-sandbox-cleanup' }); res.flushHeaders();
    res.on('close', () => { if (!cleanup) void job.finish(Error('Execution connection closed')); });
    req.on('error', () => { void job.finish(Error('Execution input disconnected')); });
    void (async () => {
      try {
        for await (const frame of executionFrames(req)) {
          if (cleanup) break;
          if (frame?.type === 'cancel') { await job.finish(Error('Execution cancelled')); break; }
          if (!descriptor) {
            strict(frame, frame.action === 'workspace-run' ? ['action', 'name'] : ['action', 'spec']);
            if (!['stream', 'workspace-run'].includes(frame.action)) throw fail('Invalid streamed operation');
            descriptor = frame; clearTimeout(handshake);
            starting = (async () => {
              if (frame.action === 'stream') entry = await create(frame.spec, false);
              else {
                entry = requireEntry(frame.name);
                if (entry.spec.role !== 'workspace' || entry.busy) { entry = undefined; throw fail('Workspace is busy or unavailable'); }
                clearTimeout(entry.claimTimer);
                entry.busy = true; await entry.creating;
              }
              if (cleanup) return;
              const launch = async () => {
                child = spawn('docker', frame.action === 'stream' ? ['start', '-a', '-i', entry.name] : ['exec', '-i', entry.name, 'node', '/opt/zelos/runner.mjs'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
                const pump = async (source, type) => {
                  for await (const chunk of source) {
                    if (cleanup) return;
                    for (let offset = 0; offset < chunk.length; offset += streamChunkBytes)
                      await writeFrame(res, { type, data: chunk.subarray(offset, offset + streamChunkBytes).toString('base64') });
                  }
                };
                pumps = Promise.all([pump(child.stdout, 'stdout'), pump(child.stderr, 'stderr')]);
                void pumps.catch(error => job.finish(error));
                child.on('error', error => { void job.finish(error); });
                child.stdin.on('error', () => { void job.finish(Error('Execution stdin closed')); });
                child.once('close', code => { void pumps.then(() => job.finish(undefined, code), error => job.finish(error)); });
                if (frame.action === 'stream') {
                  const deadline = Date.now() + 30000;
                  for (;;) {
                    const state = JSON.parse((await docker(['inspect', '--format', '{{json .State}}', entry.name])).stdout);
                    if (state.Running) { entry.started = true; break; }
                    if (state.Status === 'exited' || state.Dead || child.exitCode !== null || Date.now() >= deadline) throw Error('Execution container did not start');
                    await delay(25);
                  }
                }
              };
              if (frame.action === 'stream') await mounts.withMounts(entry, launch);
              else await launch();
            })();
            await starting;
          } else if (frame?.type === 'input' && !eof) {
            const data = decodeChunk(frame);
            await new Promise((done, reject) => child.stdin.write(data, error => error ? reject(error) : done()));
          } else if (frame?.type === 'eof' && !eof) { eof = true; child.stdin.end(); }
          else throw fail('Invalid execution input');
        }
        if (!cleanup) await job.finish(Error('Execution transport ended early'));
      } catch (error) { await job.finish(error); }
    })();
  }
  return {
    async start() {
      const volume = JSON.parse((await docker(['volume', 'inspect', dataVolume])).stdout)[0];
      if (volume.Name !== dataVolume || volume.Driver !== 'local' || Object.keys(volume.Options || {}).length) throw Error('Execution data requires a plain named volume, not a host bind or external driver');
      await mounts.start();
      const marker = '.zelos-volume-' + randomUUID(), proof = randomUUID(), probe = 'zelos-volume-probe-' + randomUUID();
      try {
        await writeFile(join(dataRoot, marker), proof, { flag: 'wx', mode: 0o600 });
        // Only this fixed, trusted bootstrap probe sees the volume root.
        const output = await docker(['run', '--rm', '--name', probe, ...sandboxIsolation('plugin', { ...process.env, ZELOS_SANDBOX_RUNTIME: runtime }),
          '--mount', `type=volume,source=${dataVolume},target=/volume,readonly,volume-nocopy`, '--entrypoint', 'node', image,
          '-e', 'process.stdout.write(require("node:fs").readFileSync(process.argv[1]))', '/volume/' + marker]);
        if (output.stdout !== proof) throw Error('Execution data mount does not match the configured volume');
      } finally { await docker(['rm', '-f', probe]).catch(() => {}); await unlink(join(dataRoot, marker)).catch(() => {}); }
      // Verify the shared lease is on the right volume before reconciling it.
      // A moved socket must not leave a previous broker's writers untracked.
      const stale = (await docker(['ps', '-aq', '--filter', `label=zelos.execution-volume=${volumeKey}`])).stdout.trim().split(/\s+/).filter(Boolean);
      if (stale.length) await docker(['rm', '-f', ...stale]);
    },
    handle(req, res) {
      if (req.method !== 'POST') return false;
      if (req.url === '/v2/control') { void handleControl(req, res); return true; }
      if (req.url === '/v2/stream') { handleStream(req, res); return true; }
      return false;
    },
    close() { return closed ||= (async () => {
      closing = true;
      await Promise.allSettled([...streams].map(job => job.finish(Error('Execution service is shutting down'))));
      const removed = await Promise.allSettled([...entries.values()].map(remove));
      if (removed.some(value => value.status === 'rejected')) throw Error('Execution cleanup was not confirmed');
      await mounts.close();
    })(); },
  };
}
