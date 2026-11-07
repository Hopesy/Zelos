import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, chmod, copyFile, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { offlineArchiveFormat, offlineBundleName, packOfflineDirectory } from './offline-archive.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
export const offlineBundleFiles = {
  'deploy/offline/README.md': 'README.md',
  'deploy/offline/install.cmd': 'install.cmd',
  'deploy/offline/compose.yaml': 'runtime/deploy/compose.offline.yml',
  'deploy/offline/Caddyfile': 'runtime/deploy/Caddyfile',
  'deploy/offline/.env.example': '.env.example',
  'deploy/offline/deploy.sh': 'runtime/deploy.sh',
  'deploy/offline/deploy.ps1': 'runtime/deploy.ps1',
  'scripts/check-deployed-service.mjs': 'runtime/scripts/check-deployed-service.mjs',
  'docs/design/storage-layout.md': 'runtime/storage-layout.md',
};

export async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export async function writeOfflineBundleFiles(bundle, manifest) {
  for (const [source, destination] of Object.entries(offlineBundleFiles)) {
    const path = join(bundle, destination);
    await mkdir(dirname(path), { recursive: true });
    const text = (await readFile(join(root, source), 'utf8')).replaceAll('\r\n', '\n');
    await writeFile(path, destination.endsWith('.cmd') ? text.replaceAll('\n', '\r\n') : text);
  }
  await chmod(join(bundle, 'runtime/deploy.sh'), 0o755);
  const { app, postgres, caddy } = manifest.images;
  await writeFile(join(bundle, 'runtime/offline-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  await writeFile(join(bundle, 'runtime/.images.env'), [
    `ZELOS_OFFLINE_APP_IMAGE=${app.ref}`, `ZELOS_OFFLINE_APP_ID=${app.id}`,
    `ZELOS_OFFLINE_POSTGRES_IMAGE=${postgres.ref}`, `ZELOS_OFFLINE_POSTGRES_ID=${postgres.id}`,
    `ZELOS_OFFLINE_CADDY_IMAGE=${caddy.ref}`, `ZELOS_OFFLINE_CADDY_ID=${caddy.id}`,
    `ZELOS_OFFLINE_ARCH=${app.platform.split('/')[1]}`, '',
  ].join('\n'));
  const checksums = [];
  for (const file of [...Object.values(offlineBundleFiles), 'runtime/.images.env', 'runtime/offline-manifest.json', 'runtime/images.tar'])
    checksums.push(`${await sha256(join(bundle, file))}  ${file}`);
  await writeFile(join(bundle, 'runtime/SHA256SUMS'), checksums.join('\n') + '\n');
}

function run(command, args, options = {}) {
  return new Promise((accept, reject) => {
    const child = spawn(command, args, { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'], ...options });
    let output = '';
    child.stdout?.on('data', bytes => { output += bytes; });
    child.on('error', reject);
    child.on('close', code => code === 0 ? accept(output.trim()) : reject(Error(`${command} ${args[0]} exited with ${code}`)));
  });
}

export function imageRecord(info, role) {
  if (!/^sha256:[a-f0-9]{64}$/.test(info.Id) || info.Os !== 'linux' || !['amd64', 'arm64'].includes(info.Architecture))
    throw Error(`Unsupported ${role} image; expected a local linux/amd64 or linux/arm64 image.`);
  const labels = info.Config?.Labels || {};
  if (role === 'app' && labels['io.zelos.image-profile'] !== 'core')
    throw Error('The standard offline bundle requires a core zelos-app image. Build it with pnpm run image:build.');
  if (role === 'postgres' && !info.Config?.Env?.includes('PG_MAJOR=17'))
    throw Error('The offline deployment database requires PostgreSQL 17.');
  if (role === 'caddy' && !info.Config?.Env?.some(value => /^CADDY_VERSION=v?2\./.test(value)))
    throw Error('The offline HTTPS entry requires a Caddy 2 image.');
  return {
    ref: `${{ app: 'zelos-app', postgres: 'zelos-postgres', caddy: 'zelos-caddy' }[role]}:offline-${info.Id.slice(7, 23)}`,
    id: info.Id, platform: `${info.Os}/${info.Architecture}`, dockerSizeBytes: info.Size,
    ...(role === 'app' ? { profile: 'core', version: labels['org.opencontainers.image.version'] || 'unknown',
      runtimeSource: labels['io.zelos.runtime-source'] || null } : {}),
  };
}

export async function createOfflineBundle(options = {}) {
  const appSource = options.app || 'zelos-app:0.1.0';
  const postgresSource = options.postgres || 'postgres:17-bookworm';
  const caddySource = options.caddy || 'caddy:2-alpine';
  // Only existing images are exported. Building/pulling is an explicit preceding step.
  const inspect = async ref => JSON.parse(await run('docker', ['image', 'inspect', ref]))[0];
  const app = imageRecord(await inspect(appSource), 'app');
  const postgres = imageRecord(await inspect(postgresSource), 'postgres');
  const caddy = imageRecord(await inspect(caddySource), 'caddy');
  const images = [app, postgres, caddy];
  if (images.some(image => image.platform !== app.platform)) throw Error('App, PostgreSQL and Caddy image platforms must match.');
  if (!/^[0-9]+\.[0-9]+\.[0-9]+(?:[-+.][a-zA-Z0-9.-]+)?$/.test(app.version)) throw Error('App image needs a valid version label.');
  const archive = resolve(options.output || join(root, 'release', offlineBundleName(app)));
  const format = offlineArchiveFormat(archive);
  for (const path of [archive, `${archive}.sha256`]) {
    try { await access(path); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    throw Error(`Output already exists: ${path}`);
  }
  await mkdir(dirname(archive), { recursive: true });
  const work = await mkdtemp(join(dirname(archive), '.zelos-offline-'));
  const bundle = join(work, 'zelos-offline');
  const temporaryTags = [];
  try {
    await mkdir(join(bundle, 'runtime'), { recursive: true });
    for (const item of images) {
      const tags = JSON.parse(await run('docker', ['image', 'ls', '--format', 'json', '--filter', `reference=${item.ref}`]) || 'null');
      if (tags) {
        if ((await inspect(item.ref)).Id !== item.id) throw Error(`Image tag collision: ${item.ref}`);
      } else {
        await run('docker', ['image', 'tag', item.id, item.ref]);
        temporaryTags.push(item.ref);
      }
    }
    console.log(`Exporting ${images.map(image => image.ref).join(', ')} (${app.platform})...`);
    await run('docker', ['image', 'save', '--output', join(bundle, 'runtime/images.tar'), ...images.map(image => image.ref)]);
    const manifest = { schema: 3, createdAt: new Date().toISOString(), version: app.version, platform: app.platform,
      images: { app: { ...app, source: appSource }, postgres: { ...postgres, source: postgresSource }, caddy: { ...caddy, source: caddySource } },
      executionImage: app.ref,
      archive: { file: 'runtime/images.tar', bytes: (await stat(join(bundle, 'runtime/images.tar'))).size, sha256: await sha256(join(bundle, 'runtime/images.tar')) } };
    await writeOfflineBundleFiles(bundle, manifest);
    console.log('Compressing offline deployment package...');
    const packed = join(work, `bundle.${format}`);
    await packOfflineDirectory(bundle, packed);
    const digest = await sha256(packed);
    await writeFile(join(work, 'bundle.sha256'), `${digest}  ${archive.split(/[\\/]/).at(-1)}\n`);
    await rename(packed, archive);
    await copyFile(join(work, 'bundle.sha256'), `${archive}.sha256`);
    const result = { archive, bytes: (await stat(archive)).size, sha256: digest, images: manifest.images };
    console.log(JSON.stringify(result, null, 2));
    return result;
  } finally {
    for (const ref of temporaryTags) await run('docker', ['image', 'rm', ref]).catch(error => console.error(error.message));
    await rm(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { app: { type: 'string' }, postgres: { type: 'string' }, caddy: { type: 'string' }, output: { type: 'string' }, help: { type: 'boolean' } } });
    if (values.help) console.log('pnpm run deploy:offline:pack [--app zelos-app:0.1.0] [--postgres postgres:17-bookworm] [--caddy caddy:2-alpine] [--output release/name.zip]\nDefaults to release/zelos-app-offline-<version>-<platform>-<time>.zip. Root entries: runtime/, .env.example, install.cmd, README.md. .tar.gz output is also supported.\nExports existing local images; run pnpm run image:build first to rebuild the app.');
    else await createOfflineBundle(values);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
