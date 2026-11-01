import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {verifyPiRuntime} from './verify-pi-runtime.mjs';

const root = fileURLToPath(new URL('../packages/execution-runtime/', import.meta.url));
export const runtimeSourceLabel = 'io.zelos.runtime-source';

export async function runtimeSourceHash(profile = 'core') {
  if (!['core', 'full'].includes(profile)) throw Error('Unknown runtime profile');
  const compatibility=await verifyPiRuntime();
  const hash = createHash('sha256');
  hash.update('zelos-image-source-v4\0' + profile + '\0');
  const source = bytes => Buffer.from(bytes.toString('utf8').replaceAll('\r\n', '\n'));
  for (const file of ['pnpm-lock.yaml', 'pnpm-workspace.yaml']) {
    hash.update(file + '\0'); hash.update(source(await readFile(new URL('../' + file, import.meta.url))));
  }
  async function visit(directory, ignored = new Set()) {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const entry of entries) {
      if (ignored.has(entry.name)) continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await visit(path, ignored);
      else if (entry.isFile()) {
        const content = source(await readFile(path));
        hash.update(relative(root, path).replaceAll('\\', '/') + '\0' + content.length + '\0');
        hash.update(content);
      } else throw Error('执行镜像构建目录不能包含符号链接或特殊文件。');
    }
  }
  await visit(root, new Set(['node_modules', 'dist']));
  // Shared CAD adapter and Python requirements are runtime build inputs.
  const drawingSkill = new URL('../skills/terminal-strip/', import.meta.url);
  hash.update('terminal-requirements\0');
  hash.update(source(await readFile(new URL('requirements.txt', drawingSkill))));
  for (const file of ['deploy/Dockerfile', 'scripts/package-image.mjs', 'scripts/verify-pi-runtime.mjs', 'scripts/cli-dependencies.mjs', 'scripts/package-container.mjs', 'scripts/prune-container.mjs', 'scripts/runtime-pruning-policy.mjs', 'scripts/prepare-linux-tools.mjs', 'scripts/prepare-document-mcp.mjs', 'scripts/prepare-cad-windows.mjs', 'apps/server/src/document-mcp-command.mjs', 'apps/server/src/cad-mcp.mjs']) {
    hash.update(file + '\0'); hash.update(source(await readFile(new URL('../' + file, import.meta.url))));
  }
  for(const file of compatibility.workerSources){hash.update(file+'\0');hash.update(source(await readFile(new URL('../'+file,import.meta.url))));}
  return hash.digest('hex');
}

export const runtimeBuildArgs = (image, hash, profile = 'core') => [
  'build', '--target', profile, '--label', `${runtimeSourceLabel}=${hash}`, '-t', image,
  ...(image === 'zelos-app:0.1.0' ? ['-t', `zelos-app:source-${hash}`] : []),
  '-f','deploy/Dockerfile','.',
];
