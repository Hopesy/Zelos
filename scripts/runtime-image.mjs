import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../sandbox/', import.meta.url));
export const runtimeSourceLabel = 'io.zelos.runtime-source';

export async function runtimeSourceHash() {
  const hash = createHash('sha256');
  hash.update('zelos-runtime-source-v1\0');
  async function visit(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const entry of entries) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile()) {
        const content = await readFile(path);
        hash.update(relative(root, path).replaceAll('\\', '/') + '\0' + content.length + '\0');
        hash.update(content);
      } else throw Error('执行镜像构建目录不能包含符号链接或特殊文件。');
    }
  }
  await visit(root);
  return hash.digest('hex');
}

export const runtimeBuildArgs = (image, hash) => [
  'build', '--label', `${runtimeSourceLabel}=${hash}`, '-t', image, './sandbox',
];
