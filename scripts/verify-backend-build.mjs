import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';

// This function also runs inside the container. Compare every deployed module,
// including bundled skills; main.js alone can stay unchanged between builds.
export async function backendManifest(directory) {
  const { readdir, readFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const { createHash } = await import('node:crypto');
  const files = {};
  async function hash(relative) {
    files[relative] = createHash('sha256').update(await readFile(join(directory, relative))).digest('hex');
  }
  async function walk(relative) {
    for (const entry of await readdir(join(directory, relative), { withFileTypes: true })) {
      // Native skill dependencies are platform-specific release payloads.
      // Their source/lock identity is covered by the skill runtime manifest.
      if(relative.startsWith('dist/skill-runtimes/')&&['.venv','node_modules','ready.json','__pycache__'].includes(entry.name))continue;
      const path = `${relative}/${entry.name}`;
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) await hash(path);
    }
  }
  await walk('dist');
  for (const file of ['package.json', 'runtime-home.cjs', 'local-resources.cjs', 'release-runtime.cjs', 'storage-layout.cjs', 'credential-store.cjs', 'model-configuration.cjs']) await hash(file);
  return files;
}

export function compareBackendBuilds(expected, actual) {
  return [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort()
    .filter(path => expected[path] !== actual[path])
    .map(path => ({ path, kind: !(path in actual) ? 'missing' : !(path in expected) ? 'extra' : 'changed' }));
}

export async function verifyBackendBuild({ root = fileURLToPath(new URL('../', import.meta.url)),
  container = process.env.ZELOS_CONTAINER_NAME || 'zelos-app', docker } = {}) {
  const run = docker || (async args => (await promisify(execFile)('docker', args,
    { windowsHide: true, timeout: 20000, maxBuffer: 4 * 1024 * 1024 })).stdout);
  const [expected, output] = await Promise.all([
    backendManifest(join(root, 'apps/server')),
    run(['exec', container, 'node', '-e', `(${backendManifest.toString()})('/app/server').then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(error.message);process.exitCode=1;})`]),
  ]);
  return { files: Object.keys(expected).length, differences: compareBackendBuilds(expected, JSON.parse(output)) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await verifyBackendBuild();
    if (result.differences.length) {
      console.error(`后端构建不一致：${result.differences.length} 个文件。请同步完整后端构建并重启服务。`);
      for (const item of result.differences) console.error(`${item.kind}: ${item.path}`);
      process.exitCode = 1;
    } else console.log(`后端构建一致：已核对 ${result.files} 个文件（包括业务模块、内置技能与运行配置模块）。`);
  } catch (error) { console.error(`无法核验后端构建：${error.message}`); process.exitCode = 1; }
}
