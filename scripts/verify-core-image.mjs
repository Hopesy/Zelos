// Explicit container release verification; ordinary backend tests stay local.
// No bind mounts. Database writes use tmpfs; one disposable application volume
// proves restart durability and is deleted with the verification containers.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const image = process.argv[2], reportPath = resolve(process.argv[3] || 'logs/core-image-verification.json');
if (!image) throw Error('Usage: node scripts/verify-core-image.mjs <local-core-image> [report.json]');
const postgres = process.env.VERIFY_POSTGRES_IMAGE || 'postgres:17-bookworm';
const prefix = 'zelos-core-verify-' + randomBytes(5).toString('hex');
const network = prefix, db = prefix + '-db', app = prefix + '-app';
const volume=prefix+'-data';
const serviceNames=['xdterminal-service','xdtrace-service','xdtag-service'];
const report = { image, startedAt: new Date().toISOString(), ok: false, cleanup: {} };
const created = [];
let networkCreated = false;
let volumeCreated=false;

function command(binary, args, options = {}) {
  return new Promise((accept, reject) => {
    const child = spawn(binary, args, { windowsHide: true, stdio: [options.input ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...options.env } });
    if (options.input) { child.stdin.on('error', () => {}); child.stdin.end(options.input); }
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const timer = setTimeout(() => child.kill(), options.timeout || 180000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => {
      clearTimeout(timer);
      code === 0 ? accept(stdout.trim()) : reject(Error(`${binary} ${args[0]} exited ${code}: ${(stderr || stdout).slice(-6000)}`));
    });
  });
}
const docker = (...args) => command('docker', args);
async function ready(action, milliseconds = 90000) {
  const deadline = Date.now() + milliseconds;
  let last;
  do {
    try { return await action(); } catch (error) { last = error; }
    await delay(1000);
  } while (Date.now() < deadline);
  throw last;
}

try {
  const [info] = JSON.parse(await docker('image', 'inspect', image));
  assert.equal(info.Config.Labels['io.zelos.image-profile'], 'core');
  assert.equal(info.Config.User, 'node');
  report.imageId = info.Id; report.dockerSizeBytes = info.Size;
  report.runtimeSource = info.Config.Labels['io.zelos.runtime-source'];
  console.log('Verifying packaged Pi, plugins, tools, dependency links and exclusions...');
  const output = await command(process.execPath, ['scripts/verify-release-images.mjs'], {
    env: { VERIFY_APP_IMAGE: image, VERIFY_RUNTIME_IMAGE: image },
  });
  report.runtimeProbes = output.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
  assert.equal(report.runtimeProbes.length, 2);
  console.log('Packaged app and runtime probes passed. Starting production PostgreSQL service...');
  const [dbInfo] = JSON.parse(await docker('image', 'inspect', postgres));
  report.postgresImage = { image: postgres, id: dbInfo.Id };
  await docker('network', 'create', '--internal', '--label', 'io.zelos.verification=core', network);
  networkCreated = true;
  await docker('volume','create','--label','io.zelos.verification=core',volume);volumeCreated=true;
  const password = randomBytes(24).toString('hex');
  await command('docker', ['run', '-d', '--pull', 'never', '--name', db, '--network', network,
    '--label', 'io.zelos.verification=core', '--memory', '512m',
    '--tmpfs', '/var/lib/postgresql/data:rw,size=256m',
    '-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_USER=zelos', '-e', 'POSTGRES_DB=zelos', postgres],
    { env: { POSTGRES_PASSWORD: password } });
  created.push(db);
  await ready(() => docker('exec', db, 'pg_isready', '-U', 'zelos', '-d', 'zelos'));
  await command('docker', ['run', '-d', '--pull', 'never', '--name', app, '--network', network,
    '--label', 'io.zelos.verification=core', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--memory', '1g', '--tmpfs', '/tmp:rw,size=256m,uid=1000,gid=1000,mode=1777',
    '--mount', `type=volume,source=${volume},target=/app/data`,
    '-e', 'DATABASE_URL', '-e', 'ENCRYPTION_KEY', '-e', 'PI_OFFLINE=1',
    '-e','NODE_EXTRA_CA_CERTS=/tmp/zelos-verification-ca.pem',
    '--health-interval', '2s', '--health-start-period', '5s', '--health-retries', '30', image,
    // The operator CLI provisions before the service starts, as its maintenance
    // contract requires. Repeated starts preserve the existing service accounts.
    // Ephemeral TLS keeps the production HTTPS model contract in this fixture.
    'sh','-c',[
      'openssl req -x509 -newkey rsa:2048 -sha256 -nodes -keyout /tmp/zelos-verification-key.pem -out /tmp/zelos-verification-ca.pem -days 1 -subj /CN=zelos-verification -addext subjectAltName=IP:127.0.0.1 >/dev/null 2>&1',
      ...serviceNames.map(name=>`node dist/service-accounts-cli.js ensure ${name} --permission full --out /tmp/${name}-verification.json`),
      'exec node dist/main.js',
    ].join(' && ')], {
    env: { DATABASE_URL: `postgresql://zelos:${password}@${db}:5432/zelos`, ENCRYPTION_KEY: randomBytes(32).toString('base64') },
  });
  created.push(app);
  // Docker internal networks have no published host port. Probe HTTP from the
  // app's own namespace while retaining the same real production HTTP checks.
  const serviceProbe = await readFile(new URL('./check-deployed-service.mjs', import.meta.url), 'utf8');
  const checkService = async () => JSON.parse(await command('docker',
    ['exec', '-i', app, 'node', '--input-type=module', '-', '--json'], { input: serviceProbe }));
  await ready(async () => {
    const status = await docker('inspect', '--format', '{{.State.Health.Status}}', app);
    assert.equal(status, 'healthy');
  });
  report.service = await checkService();
  assert.equal(report.service.ok, true, JSON.stringify(report.service));
  report.databaseTableCount = Number(await docker('exec', db, 'psql', '-U', 'zelos', '-d', 'zelos', '-Atc',
    "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'"));
  assert.ok(report.databaseTableCount > 0);
  const accountProbe=await readFile(new URL('./core-service-account-probe.mjs',import.meta.url),'utf8');
  const accounts=async phase=>JSON.parse(await command('docker',['exec','-i',app,'node','--input-type=module','-',phase,...serviceNames],{input:accountProbe}));
  report.accounts=await accounts('before');assert.equal(report.accounts.ok,true);
  report.persistedEvents=Number(await docker('exec',db,'psql','-U','zelos','-d','zelos','-Atc',"SELECT count(*) FROM events WHERE type='tool_receipt'"));
  assert.ok(report.persistedEvents>0);
  console.log('Production health, Web, authentication and route checks passed. Verifying restart...');
  await docker('restart', app);
  await ready(async () => assert.equal(await docker('inspect', '--format', '{{.State.Health.Status}}', app), 'healthy'));
  report.afterRestart = await checkService();
  assert.equal(report.afterRestart.ok, true, JSON.stringify(report.afterRestart));
  report.accountsAfterRestart=await accounts('after');assert.equal(report.accountsAfterRestart.ok,true);
  report.ok = true;
} catch (error) {
  report.error = error.message;
  if (created.includes(app)) report.serviceLog = await docker('logs', '--tail', '70', app).catch(() => 'Logs unavailable');
} finally {
  for (const name of created.reverse()) {
    try { await docker('rm', '-f', '-v', name); report.cleanup[name] = true; }
    catch (error) { report.cleanup[name] = error.message; report.ok = false; }
  }
  if (networkCreated) {
    try { await docker('network', 'rm', network); report.cleanup[network] = true; }
    catch (error) { report.cleanup[network] = error.message; report.ok = false; }
  }
  if(volumeCreated){
    try{await docker('volume','rm',volume);report.cleanup[volume]=true;}
    catch(error){report.cleanup[volume]=error.message;report.ok=false;}
  }
  report.finishedAt = new Date().toISOString();
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify(report, null, 2));
process.exitCode = report.ok ? 0 : 1;
