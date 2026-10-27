import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load, dump } from 'js-yaml';

// pnpm 11 deploy writes peer-qualified snapshot IDs into manifest specifiers.
// Keep the full resolution in the lock while exposing ordinary pinned versions
// to runtime version gates and package consumers.
export async function normalizeDeployment(directory) {
  const manifestPath = join(directory, 'package.json'), lockPath = join(directory, 'pnpm-lock.yaml');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const lock = load(await readFile(lockPath, 'utf8'));
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    for (const [name, specifier] of Object.entries(manifest[field] || {})) {
      const match = specifier.match(/^(\d+\.\d+\.\d+(?:-[\w.-]+)?)\(.+\)$/);
      if (!match) continue;
      const entry = lock.importers?.['.']?.[field]?.[name];
      if (entry?.specifier !== specifier || entry.version !== specifier) throw Error(`Deployment lock mismatch: ${name}`);
      manifest[field][name] = entry.specifier = match[1];
    }
  }
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  await writeFile(lockPath, dump(lock, { lineWidth: -1, noRefs: true }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw Error('Usage: node scripts/normalize-deployment.mjs <deployment-directory>');
  await normalizeDeployment(resolve(process.argv[2]));
}
