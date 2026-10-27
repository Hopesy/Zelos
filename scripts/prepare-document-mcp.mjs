// Build/startup provisioning only. Agent calls never download executables.
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { readFile, writeFile, mkdir, copyFile, cp } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { prepareWindowsCadWorker } from './prepare-cad-windows.mjs';
const service = resolve(process.argv[2] || fileURLToPath(new URL('../apps/server', import.meta.url)));
const require = createRequire(pathToFileURL(join(service, 'package.json')));
const packageFile = require.resolve('@dmytro-prototypes/dwg-mcp-server/package.json');
const packageRoot = dirname(packageFile);
await new Promise((done, reject) => {
  const child = spawn(process.execPath, [join(packageRoot, 'bin/cli.js'), '--help'], {
    windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, DWG_MCP_CACHE_DIR: join(packageRoot, '.native') },
  });
  let error = ''; child.stderr.on('data', value => { error += value; process.stderr.write(value); });
  // The release archive can take several minutes on a fresh Docker build.
  // This bounds provisioning only; it is unrelated to Agent execution limits.
  const notice = setInterval(() => process.stderr.write('正在下载并准备 CAD 连接器…\n'), 30000);
  const clear = () => { clearTimeout(timer); clearInterval(notice); };
  const timer = setTimeout(() => { child.kill(); clear(); reject(Error('CAD 连接器下载超时，请检查 GitHub 连接后重试')); }, 15 * 60000);
  child.once('error', value => { clear(); reject(value); });
  child.once('exit', code => { clear(); code === 0 ? done() : reject(Error(error || `CAD 连接器准备失败：${code}`)); });
});
// v0.2.3's Windows worker imports libiconv-2.dll but the release omits it.
// Ship a pinned UCRT library beside the worker, without depending on host Git.
if (process.platform === 'win32') {
  const { version } = require(packageFile), target = join(packageRoot, '.native', version, 'x86_64-pc-windows-gnu');
  const checksum = '9a500f38c2b91808741c62fae746b3e9110b33a1ecf5c30fa0c66dbedddf7e16';
  const marker = join(target, 'libiconv.sha256');
  if ((await readFile(marker, 'utf8').catch(() => '')) !== checksum) {
    const url = 'https://repo.msys2.org/mingw/ucrt64/mingw-w64-ucrt-x86_64-libiconv-1.19-1-any.pkg.tar.zst';
    const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw Error(`libiconv download failed: ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (createHash('sha256').update(bytes).digest('hex') !== checksum) throw Error('libiconv checksum mismatch');
    const staging = join(target, 'libiconv-package'); await mkdir(staging, { recursive: true });
    const archive = join(staging, 'libiconv.tar.zst'); await writeFile(archive, bytes);
    await promisify(execFile)('tar', ['-xf', archive, '-C', staging], { windowsHide: true, timeout: 30000 });
    await copyFile(join(staging, 'ucrt64/bin/libiconv-2.dll'), join(target, 'libiconv-2.dll'));
    await copyFile(join(staging, 'ucrt64/bin/libcharset-1.dll'), join(target, 'libcharset-1.dll'));
    await cp(join(staging, 'ucrt64/share/licenses/libiconv'), join(target, 'licenses/libiconv'), { recursive: true });
    await writeFile(marker, checksum);
  }
  await prepareWindowsCadWorker(target);
}
console.log('Document MCP runtime prepared.');
