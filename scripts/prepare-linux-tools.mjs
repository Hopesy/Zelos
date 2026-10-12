// Provision Pi's file search dependency at image build time, never during a task.
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const version = '10.5.0';
// Release digests published by sharkdp/fd for the pinned musl archives.
const releases = {
  x64: ['x86_64', '761c72dc8e120d85b22292063be8a796e2eeb20eb3e4f38b8fa2343ccf3514a7'],
  arm64: ['aarch64', 'd76c4317f7d5dba69f8a2a15856c90c777e7f0dd4e85f0de8c76de6992c374d4'],
};
if (process.platform !== 'linux' || !releases[process.arch]) throw Error('Unsupported Linux tools platform');
const [architecture, checksum] = releases[process.arch];
const name = `fd-v${version}-${architecture}-unknown-linux-musl`;
const url = `https://github.com/sharkdp/fd/releases/download/v${version}/${name}.tar.gz`;
const destination = resolve(process.argv[2] || '/out');
const temporary = await mkdtemp(join(tmpdir(), 'zelos-linux-tools-'));
const exec = promisify(execFile);
try {
  let bytes;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      console.log(`Preparing fd ${version} (${process.arch}), attempt ${attempt}`);
      const response = await fetch(url, { signal: AbortSignal.timeout(180000) });
      if (!response.ok) throw Error(`HTTP ${response.status}`);
      bytes = Buffer.from(await response.arrayBuffer());
      if (createHash('sha256').update(bytes).digest('hex') !== checksum) throw Error('fd archive checksum mismatch');
      break;
    } catch (error) {
      if (attempt === 3) throw error;
      console.error(`fd download failed: ${error.message}; retrying`);
    }
  }
  const archive = join(temporary, 'fd.tar.gz');
  await writeFile(archive, bytes);
  await exec('tar', ['-xzf', archive, '-C', temporary]);
  await mkdir(destination, { recursive: true });
  const binary = join(destination, 'fd');
  await copyFile(join(temporary, name, 'fd'), binary);
  await chmod(binary, 0o755);
  await mkdir(join(destination, 'licenses'), { recursive: true });
  for (const file of ['LICENSE-MIT', 'LICENSE-APACHE']) await copyFile(join(temporary, name, file), join(destination, 'licenses', file));
  // Pi uses this option outside Git repositories; Debian bookworm's fd 8.6
  // does not support it, even though its --version check succeeds.
  await writeFile(join(temporary, 'search-probe.txt'), 'probe');
  const { stdout } = await exec(binary, ['--no-require-git', '--glob', 'search-probe.txt', temporary]);
  if (!stdout.includes('search-probe.txt')) throw Error('fd failed the Pi search compatibility check');
  console.log(`fd ${version} prepared and verified`);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
