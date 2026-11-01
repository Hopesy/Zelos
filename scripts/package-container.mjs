import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyInstalledDependencies } from './cli-dependencies.mjs';
import { pruneContainer } from './prune-container.mjs';

// Select a lockfile-resolved dependency closure before creating the final layer.
// Desktop/CLI dependencies and the workspace lock remain unchanged.
export const containerBusinessPackages = [
  '@dmytro-prototypes/dwg-mcp-server', '@sylphx/anymd',
  '@tesseract.js-data/chi_sim', '@tesseract.js-data/eng',
  'tesseract.js', 'tesseract.js-core', 'pdfjs-dist',
  'docx', 'exceljs', 'pptxgenjs', 'pdfkit', 'mammoth', 'ssf',
];

export async function packageContainer(role, profile, target) {
  if (!['app', 'runtime'].includes(role) || !['core', 'full'].includes(profile))
    throw Error('Usage: package-container.mjs app|runtime core|full <output>');
  const source = resolve(role === 'app' ? 'apps/server' : 'packages/execution-runtime');
  target = resolve(target);
  const manifest = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
  const excluded = profile === 'full' ? [] : [...containerBusinessPackages, 'playwright-core'];
  const dependencies = Object.keys(manifest.dependencies).filter(name => !excluded.includes(name));
  await mkdir(target, { recursive: true });
  if (role === 'app') {
    await cp(join(source, 'dist'), join(target, 'dist'), { recursive: true, filter: path => {
      const parts = relative(join(source, 'dist'), path).split(/[\\/]/);
      return !path.endsWith('.map') && (profile === 'full' || !parts.some(part => ['builtin-skills', 'skill-runtimes'].includes(part)));
    } });
    for (const file of (await readdir(source)).filter(file => file.endsWith('.cjs') || file === 'cli-entry.mjs')) {
      await cp(join(source, file), join(target, file), { recursive: true });
    }
  }
  const packages = await copyInstalledDependencies(source, target, dependencies, excluded);
  await writeFile(join(target, 'package.json'), JSON.stringify({
    name: manifest.name, version: manifest.version, private: true, type: 'module',
    dependencies: Object.fromEntries(dependencies.map(name => [name, manifest.dependencies[name]])),
  }, null, 2) + '\n');
  await writeFile(join(target, 'container-profile.json'), JSON.stringify({ role, profile, packages }, null, 2) + '\n');
  const optimization = await pruneContainer(target);
  await writeFile(join(target, 'container-profile.json'), JSON.stringify({ role, profile, packages, optimization }, null, 2) + '\n');
  console.log(`${role}/${profile}: packaged ${packages.length} dependency instances; ${JSON.stringify(optimization)}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await packageContainer(...process.argv.slice(2));
