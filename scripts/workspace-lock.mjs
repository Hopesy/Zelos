import { readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { load } from 'js-yaml';

// Present the same verified dependency inventory for source workspaces and
// standalone npm distributions. Workspace paths are resolved from the lockfile.
export async function readDependencyLock(directory) {
  const service = resolve(directory);
  const npmPath = join(service, 'package-lock.json');
  let npmLock;
  try { npmLock = JSON.parse(await readFile(npmPath, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const standalone = () => ({ ...npmLock, path: npmPath, entries: Object.entries(npmLock.packages || {}).filter(([key]) => key).map(([key, value]) => ({ ...value, name: key.slice(key.lastIndexOf('node_modules/') + 13) })) });
  let cursor = service;
  while (true) {
    let yaml;
    try { yaml = await readFile(join(cursor, 'pnpm-lock.yaml'), 'utf8'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (yaml) {
      const lock = load(yaml), key = relative(cursor, service).replaceAll('\\', '/') || '.';
      const importer = lock.importers?.[key];
      if (!importer) {
        if (npmLock) return standalone();
        throw Error(`Workspace lockfile has no importer: ${key}`);
      }
      const packages = { '': { dependencies: Object.fromEntries(Object.entries(importer.dependencies || {}).map(([name, value]) => [name, value.specifier])) } };
      const entries = [];
      for (const [id, value] of Object.entries(lock.packages || {})) {
        const match = id.match(/^(@[^/]+\/[^@]+|[^@]+)@([^()]+)/);
        if (!match) continue;
        const [, name, rawVersion] = match;
        const version = value.version || rawVersion;
        const entry = { name, version, ...(value.resolution?.integrity ? { integrity: value.resolution.integrity } : {}) };
        entries.push(entry);
        packages[`lock/${id}/node_modules/${name}`] = entry;
        packages[`node_modules/${name}`] ||= entry;
      }
      for (const [name, value] of Object.entries({ ...importer.devDependencies, ...importer.dependencies })) {
        const id = name + '@' + value.version?.replace(/\(.*/, '');
        const entry = packages[`lock/${id}/node_modules/${name}`];
        if (entry) packages[`node_modules/${name}`] = entry;
      }
      return { packages, entries, path: join(cursor, 'pnpm-lock.yaml'), importer: key };
    }
    const parent = dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  if (npmLock) return standalone();
  throw Error(`No dependency lockfile found for ${service}`);
}

export function lockedPackage(lock, name, version) {
  const direct = lock.packages[`node_modules/${name}`];
  if (lock.importer && direct?.version === version) return direct;
  const entry = lock.entries.find(value => value.name === name && value.version === version);
  if (!entry) throw Error(`Installed package differs from lockfile: ${name}@${version}`);
  return entry;
}
