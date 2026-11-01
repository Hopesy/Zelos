import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runtimeSourceHash, runtimeBuildArgs } from './runtime-image.mjs';
import {requireBuildSpace} from './build-scratch.mjs';

const profile = process.argv[2] || 'core';
if (!['core', 'full'].includes(profile) || process.argv.length > 3) throw Error('Usage: pnpm run image:build [core|full]');
await requireBuildSpace(fileURLToPath(new URL('../',import.meta.url)),6*1024**3);
const hash = await runtimeSourceHash(profile);
const image = `zelos-app:0.1.0${profile === 'full' ? '-full' : ''}`;
const child = spawn('docker', runtimeBuildArgs(image, hash, profile), {
  cwd: fileURLToPath(new URL('../', import.meta.url)),
  windowsHide: true, stdio: 'inherit',
});
child.on('error', error => { console.error(`无法构建 Zelos 镜像：${error.message}`); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { child.kill(signal); });
