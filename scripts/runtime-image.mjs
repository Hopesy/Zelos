import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {verifyPiRuntime} from './verify-pi-runtime.mjs';

const root = fileURLToPath(new URL('../sandbox/', import.meta.url));
export const runtimeSourceLabel = 'io.zelos.runtime-source';

export async function runtimeSourceHash() {
  const compatibility=await verifyPiRuntime();
  const hash = createHash('sha256');
  hash.update('zelos-runtime-source-v1\0');
  async function visit(directory, ignored = new Set()) {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const entry of entries) {
      if (ignored.has(entry.name)) continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await visit(path, ignored);
      else if (entry.isFile()) {
        const content = await readFile(path);
        hash.update(relative(root, path).replaceAll('\\', '/') + '\0' + content.length + '\0');
        hash.update(content);
      } else throw Error('执行镜像构建目录不能包含符号链接或特殊文件。');
    }
  }
  await visit(root);
  // Native parser sources and Python requirements are real runtime build inputs.
  const drawingSkill = new URL('../skills/terminal-strip/', import.meta.url);
  await visit(fileURLToPath(new URL('scripts/cad_native/', drawingSkill)), new Set(['bin', 'obj']));
  hash.update('terminal-requirements\0');
  hash.update(await readFile(new URL('requirements.txt', drawingSkill)));
  for (const file of ['scripts/prepare-document-mcp.mjs', 'scripts/prepare-cad-windows.mjs', 'server/src/document-mcp-command.mjs']) {
    hash.update(file + '\0'); hash.update(await readFile(new URL('../' + file, import.meta.url)));
  }
  for(const source of compatibility.workerSources){hash.update(source+'\0');hash.update(await readFile(new URL('../'+source,import.meta.url)));}
  return hash.digest('hex');
}

export const runtimeBuildArgs = (image, hash) => [
  'build', '--label', `${runtimeSourceLabel}=${hash}`, '-t', image, '-f','sandbox/Dockerfile','.',
];
