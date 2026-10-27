import { readFile, writeFile, rename, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify, parseEnv } from 'node:util';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import release from '../apps/server/release-runtime.cjs';

export function releaseEnvironment(manifest) {
  const { images } = release.validateRelease(manifest);
  return { ZELOS_APP_IMAGE: images.app, ZELOS_RUNTIME_IMAGE: images.runtime, ZELOS_POSTGRES_IMAGE: images.postgres, ZELOS_CADDY_IMAGE: images.caddy };
}
export function updateImageEnvironment(text, values) {
  const keys = new Set(Object.keys(values));
  const lines = text.split(/\r?\n/).filter(line => !/^\s*(?:export\s+)?(ZELOS_APP_IMAGE|ZELOS_RUNTIME_IMAGE|ZELOS_POSTGRES_IMAGE|ZELOS_CADDY_IMAGE)\s*=/.test(line));
  const result = lines.join('\n').trimEnd() + '\n' + [...keys].map(key => `${key}=${values[key]}`).join('\n') + '\n';
  const parsed = parseEnv(result);
  for (const key of keys) if (parsed[key] !== values[key]) throw Error('Invalid image environment');
  return result;
}
export async function pullRelease(manifest, target, { docker = async args => (await promisify(execFile)('docker', args, {
    windowsHide: true, timeout: 30 * 60000, maxBuffer: 4 * 1024 * 1024,
  })).stdout, log = console.log } = {}) {
  const values = releaseEnvironment(manifest), original = await readFile(target, 'utf8');
  // Never start, stop or upgrade a service here. Only pin an entirely downloaded release.
  await docker(['version', '--format', '{{.Server.Version}}']);
  for (const name of ['app', 'runtime', 'postgres', 'caddy']) { log(`Pulling ${name} for Zelos ${manifest.version}…`); await docker(['pull', manifest.images[name]]); }
  await release.ensureRuntimeImage({ image: manifest.images.runtime, expectedSource: manifest.runtimeSource, docker });
  if (await readFile(target, 'utf8') !== original) throw Error('Configuration changed during download; no configuration was overwritten');
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, updateImageEnvironment(original, values), { mode: 0o600, flag: 'wx' });
    await rename(temporary, target);
  } finally { await rm(temporary, { force: true }); }
  log(`Zelos ${manifest.version} images are ready. Image references updated; services were not restarted.`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.length !== 5 || process.argv[3] !== '--env') throw Error('Usage: node scripts/pull-release.mjs release-manifest.json --env /secure/cloud.env');
  await pullRelease(JSON.parse(await readFile(process.argv[2], 'utf8')), resolve(process.argv[4]));
}
