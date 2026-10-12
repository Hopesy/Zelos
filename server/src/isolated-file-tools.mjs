import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { executionSpawn } from './managed-execution.mjs';
import { logicalMount } from './execution-layout.mjs';
import { guardedPath } from './guarded-fs.mjs';

export async function isolatedFileTool(root, tool, args, signal) {
  signal?.throwIfAborted();
  const scope = guardedPath(root); if (!scope) throw Error('Isolated file tool requires a managed workspace');
  const path = scope.parts.join('/'), label = createHash('sha256').update(root).digest('hex').slice(0, 20);
  const child = executionSpawn(['run', '--rm', '-i', '--name', 'zelos-files-' + randomUUID(), '--label', 'zelos.files=' + label,
    '--mount', logicalMount(path, '/work', true), '--mount', logicalMount(path + '/input', '/work/input', true),
    '--entrypoint', 'node', 'operator-selected-image', '/opt/zelos/file-tools.mjs']);
  const closed = once(child, 'close'); let output = '', stderr = '';
  child.stdin.on('error', () => {}); child.stderr.on('data', bytes => { stderr = (stderr + bytes.toString()).slice(-1000); });
  const abort = () => child.kill(); signal?.addEventListener('abort', abort, { once: true });
  try {
    child.stdin.write(JSON.stringify({ tool, args }) + '\n');
    child.stdout.setEncoding('utf8');
    for await (const chunk of child.stdout) { output += chunk; if (output.length > 2 * 1024 * 1024) { child.kill(); throw Error('Isolated file result exceeded its protocol limit'); } }
    const [code] = await closed; signal?.throwIfAborted();
    if (code !== 0) throw Error('文件检索失败，未重放任务：' + stderr);
    const value = JSON.parse(output); if (value.error) throw Error(value.error); return value.result;
  } finally { signal?.removeEventListener('abort', abort); child.stdin.destroy(); if (child.exitCode === null) child.kill(); await closed.catch(() => {}); }
}
