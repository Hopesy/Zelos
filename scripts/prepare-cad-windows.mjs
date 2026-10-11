import { readFile, writeFile, copyFile, rename, rm } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const digest = value => createHash('sha256').update(value).digest('hex');

// LibreDWG receives UTF-8 paths from the Rust worker, but its Windows fopen
// uses the process ANSI code page. Opt this worker into UTF-8, keeping the
// vendor binary and the original drawing paths intact. Windows 10 1903+.
// https://learn.microsoft.com/windows/apps/design/globalizing/use-utf8-code-page
export async function prepareWindowsCadWorker(directory) {
  const source = join(directory, 'dwg-worker.exe'), target = join(directory, 'dwg-worker-utf8.exe');
  const bytes = await readFile(source);
  const original = bytes.toString('utf8').match(/<assembly\b[^>]*>[\s\S]*?<\/assembly>/)?.[0];
  if (!original) throw Error('CAD worker manifest missing; review the pinned Windows runtime before provisioning');
  const manifest = original.includes('activeCodePage') ? original : original.replace('</assembly>',
    '<application xmlns="urn:schemas-microsoft-com:asm.v3"><windowsSettings><activeCodePage xmlns="http://schemas.microsoft.com/SMI/2019/WindowsSettings">UTF-8</activeCodePage></windowsSettings></application></assembly>');
  if (original.includes('activeCodePage') && !/<activeCodePage\b[^>]*>UTF-8<\/activeCodePage>/.test(original))
    throw Error('CAD worker declares an incompatible code page');
  const fingerprint = digest(JSON.stringify(['cad-utf8-v1', digest(bytes), manifest]));
  const stamp = target + '.json', previous = await readFile(stamp, 'utf8').then(JSON.parse).catch(() => null);
  if (previous?.fingerprint === fingerprint && await readFile(target).then(digest).catch(() => null) === previous.outputHash) return target;
  const temporary = join(directory, `dwg-worker-${randomUUID()}.exe`), manifestPath = temporary + '.manifest';
  try {
    await copyFile(source, temporary);
    await writeFile(manifestPath, manifest, 'utf8');
    await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
      fileURLToPath(new URL('./set-executable-manifest.ps1', import.meta.url)), '-Executable', temporary, '-Manifest', manifestPath],
      { windowsHide: true, timeout: 30000 });
    const outputHash = digest(await readFile(temporary));
    await rename(temporary, target);
    await writeFile(stamp, JSON.stringify({ fingerprint, outputHash }) + '\n');
    return target;
  } finally {
    await rm(temporary, { force: true });
    await rm(manifestPath, { force: true });
  }
}
