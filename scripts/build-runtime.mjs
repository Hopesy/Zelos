import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runtimeSourceHash, runtimeBuildArgs } from './runtime-image.mjs';

const hash = await runtimeSourceHash();
const child = spawn('docker', runtimeBuildArgs('zelos-runtime:0.1.0', hash), {
  cwd: fileURLToPath(new URL('../', import.meta.url)),
  windowsHide: true, stdio: 'inherit',
});
child.on('error', error => { console.error(`无法构建执行镜像：${error.message}`); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { child.kill(signal); });
