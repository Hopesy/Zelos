// Compare published source maps to a separately downloaded Pi source tree.
// A matching package version does not establish source parity.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const project = fileURLToPath(new URL('../', import.meta.url));
const source = resolve(process.argv[2] || '');
if (!process.argv[2]) throw Error('Usage: node scripts/audit-pi-runtime-parity.mjs <pi-source-root>');
async function packageRoot(name, from) {
  for (const path of createRequire(from).resolve.paths(name) || []) {
    const candidate = resolve(path, name);
    try { if (JSON.parse(await readFile(resolve(candidate, 'package.json'), 'utf8')).name === name) return candidate; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  throw Error('Package not found: ' + name);
}
const agentRoot = await packageRoot('@earendil-works/pi-coding-agent', resolve(project, 'server/package.json'));
const packages = [
  { name: 'pi-coding-agent', root: agentRoot, source: 'coding-agent', files: [
    'core/sdk', 'core/agent-session', 'core/session-manager', 'core/model-runtime', 'core/resource-loader',
    'core/settings-manager', 'core/cache-warmer', 'core/extensions/runner', 'core/extensions/types',
    'core/compaction/compaction', 'core/compaction/branch-summarization',
    'core/tools/read', 'core/tools/write', 'core/tools/edit', 'core/tools/bash', 'core/tools/powershell',
    'core/tools/grep', 'core/tools/find', 'core/tools/ls', 'core/tools/truncate',
    'modes/interactive/interactive-mode', 'modes/interactive/components/assistant-message',
    'modes/interactive/components/tool-execution', 'modes/interactive/components/footer',
  ] },
  { name: 'pi-agent-core', root: await packageRoot('@earendil-works/pi-agent-core', resolve(agentRoot, 'package.json')), source: 'agent', files: ['agent', 'agent-loop', 'types'] },
  { name: 'pi-ai', root: await packageRoot('@earendil-works/pi-ai', resolve(agentRoot, 'package.json')), source: 'ai', files: ['api/transform-messages', 'api/openai-completions', 'api/openai-responses', 'api/openai-responses-shared'] },
];
const normalize = text => text.replace(/\r\n/g, '\n');
const hash = text => createHash('sha256').update(normalize(text)).digest('hex');
const results = [];
for (const pkg of packages) {
  const installedVersion = JSON.parse(await readFile(resolve(pkg.root, 'package.json'), 'utf8')).version;
  const sourceVersion = JSON.parse(await readFile(resolve(source, 'packages', pkg.source, 'package.json'), 'utf8')).version;
  for (const file of pkg.files) {
    const row = { package: pkg.name, installedVersion, sourceVersion, file };
    try {
      const map = JSON.parse(await readFile(resolve(pkg.root, 'dist', file + '.js.map'), 'utf8'));
      const index = map.sources.findIndex(path => path.replaceAll('\\', '/').endsWith('/src/' + file + '.ts'));
      if (index < 0 || !map.sourcesContent?.[index]) throw Error('Source text missing from published map');
      const current = await readFile(resolve(source, 'packages', pkg.source, 'src', file + '.ts'), 'utf8');
      Object.assign(row, { installedSourceHash: hash(map.sourcesContent[index]), downloadedSourceHash: hash(current) });
      row.equal = row.installedSourceHash === row.downloadedSourceHash;
    } catch (error) { row.error = error.code || error.message; }
    results.push(row);
  }
}
const output = resolve(project, 'web/qa/pi-sdk-audit-2026-09-29/source-parity.json');
await mkdir(dirname(output), { recursive: true });
await writeFile(output, JSON.stringify({ recordedAt: new Date().toISOString(), sourceRoot: source, normalization: 'CRLF to LF only', results }, null, 2) + '\n');
console.log(JSON.stringify({ checked: results.length, equal: results.filter(r => r.equal).length, different: results.filter(r => r.equal === false).map(r => `${r.package}/${r.file}`), errors: results.filter(r => r.error) }, null, 2));
