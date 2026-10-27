import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(join(root, 'apps/server/package.json'));
const yauzl = require('yauzl');
const manifest = JSON.parse(await readFile(join(root, 'apps/desktop/runtime/executor-tools.json'), 'utf8'));
const downloads = join(root, 'apps/desktop/.stage/tool-downloads');
const destination = process.argv[2] || join(root, 'apps/desktop/.stage/service/executor-tools');
await mkdir(downloads, { recursive: true });
await mkdir(join(destination, 'bin'), { recursive: true });
for (const tool of manifest) {
  const archive = join(downloads, tool.name + '.zip');
  let bytes = await readFile(archive).catch(() => null);
  if (!bytes || createHash('sha256').update(bytes).digest('hex') !== tool.sha256) {
    const response = await fetch(tool.url, { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw Error(`Cannot download ${tool.name}: ${response.status}`);
    const parts = []; let size = 0;
    for await (const part of response.body) { size += part.length; if (size > 20 * 1024 * 1024) throw Error('Tool archive exceeded limit'); parts.push(Buffer.from(part)); }
    bytes = Buffer.concat(parts);
    if (createHash('sha256').update(bytes).digest('hex') !== tool.sha256) throw Error(`${tool.name} archive checksum mismatch`);
    await writeFile(archive, bytes);
  }
  const licenses = join(destination, 'licenses', tool.name); await mkdir(licenses, { recursive: true });
  let found = false, notices = 0;
  await new Promise((resolve, reject) => yauzl.fromBuffer(bytes, { lazyEntries: true }, (error, zip) => {
    if (error) return reject(error);
    zip.on('error', reject); zip.on('end', resolve);
    zip.on('entry', entry => {
      const name = entry.fileName.replaceAll('\\', '/'), base = basename(name);
      const binary = base === tool.name + '.exe', license = /^(LICENSE[^/]*|COPYING|UNLICENSE)$/i.test(base);
      if (!binary && !license) { zip.readEntry(); return; }
      if (entry.uncompressedSize > 30 * 1024 * 1024) { zip.close(); reject(Error('Tool entry exceeded limit')); return; }
      zip.openReadStream(entry, (error, stream) => {
        if (error) return reject(error);
        const chunks = []; stream.on('data', chunk => chunks.push(chunk)); stream.on('error', reject);
        stream.on('end', () => {
          const target = binary ? join(destination, 'bin', tool.name + '.exe') : join(licenses, base);
          void writeFile(target, Buffer.concat(chunks)).then(() => { if (binary) found = true; else notices++; zip.readEntry(); }, reject);
        });
      });
    });
    zip.readEntry();
  }));
  if (!found || !notices) throw Error(`Missing ${tool.name} executable or license notices`);
  const check = spawnSync(join(destination, 'bin', tool.name + '.exe'), ['--version'], { encoding: 'utf8', windowsHide: true });
  if (check.status !== 0 || !check.stdout.includes(tool.version)) throw Error(`Invalid ${tool.name} executable`);
  console.log(`${tool.name} ${tool.version}: verified and staged`);
}
await writeFile(join(destination, 'manifest.json'), JSON.stringify(manifest, null, 2));
