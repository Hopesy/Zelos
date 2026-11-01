import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { resolve, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
export async function buildInfo() {
  const hash = createHash('sha256');
  async function visit(file) {
    const entries = await readdir(file, { withFileTypes: true }).catch(() => null);
    if (entries) {
      for (const entry of entries.sort((a,b) => a.name.localeCompare(b.name, 'en'))) {
        if (['node_modules', '.stage', '.qa', 'dist', 'build-info.json','.venv','__pycache__','.git','bin','obj','ready.json','runtime-manifest.json'].includes(entry.name) || entry.name.endsWith('.pyc')) continue;
        await visit(join(file, entry.name));
      }
    } else {
      const name=relative(root,file).replaceAll('\\','/');hash.update(name+'\0');
      if(/^skills\/[^/]+\/runtime\.json$/.test(name)){const descriptor=JSON.parse(await readFile(file,'utf8'));delete descriptor.checksum;delete descriptor.image;hash.update(JSON.stringify(descriptor));}
      else hash.update(await readFile(file));
    }
  }
  for (const item of ['apps/desktop', 'apps/web/src', 'apps/web/public', 'apps/web/index.html', 'apps/web/build-resources.ts', 'apps/web/vite.config.ts', 'apps/web/package.json', 'apps/server/src', 'apps/server/scripts', 'packages/scene-library', 'skills', 'scripts', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']) await visit(join(root, item));
  for (const entry of (await readdir(join(root, 'apps/server'), { withFileTypes: true })).sort((a,b) => a.name.localeCompare(b.name, 'en'))) {
    if (entry.isFile() && /\.(?:cjs|mjs|json)$/.test(entry.name) && entry.name !== 'build-info.json') await visit(join(root, 'apps/server', entry.name));
  }
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const revision = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true }).stdout?.trim() || null;
  const sourceHash = hash.digest('hex');
  return { schema: 1, version: pkg.version, buildId: `${pkg.version}-${sourceHash.slice(0,12)}`, sourceHash, revision, builtAt: new Date().toISOString(), channel: process.env.ZELOS_REQUIRE_CODE_SIGNING === '1' ? 'release' : 'internal' };
}
export async function writeBuildInfo() {
  const info = await buildInfo();
  for (const directory of ['apps/web', 'apps/server', 'apps/desktop/.stage']) {
    await mkdir(join(root, directory), { recursive: true });
    await writeFile(join(root, directory, 'build-info.json'), JSON.stringify(info, null, 2) + '\n');
  }
  console.log('Build identity: ' + info.buildId);
  return info;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await writeBuildInfo();
