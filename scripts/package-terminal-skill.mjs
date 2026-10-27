// Produce a directory that the existing Zelos Skill importer can install.
// Exclude interpreter/compiler caches without mutating the source checkout.
import { readdir, readFile, mkdir, writeFile, stat } from 'node:fs/promises';
import { resolve, relative, join, dirname, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { skillPackageSchema, validateSkillFiles, skillChecksum } from '../apps/server/src/skill-bundle.ts';

const source = fileURLToPath(new URL('../skills/terminal-strip/', import.meta.url));
const outputArg = process.argv.find(value => value.startsWith('--output='))?.slice(9);
if (!outputArg) throw Error('Use --output=<new-directory>/terminal-strip');
const output = resolve(outputArg);
const rel = relative(source, output);
if (!rel || (!rel.startsWith('..') && !isAbsolute(rel))) throw Error('Keep package output outside the source Skill');
if (await stat(output).catch(error => { if (error.code !== 'ENOENT') throw error; return null; }))
  throw Error('Use a new package output directory; existing output is preserved');
const ignored = new Set(['__pycache__', '.venv', '.git', 'bin', 'obj']);
const files = [];
async function walk(directory) {
  for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (ignored.has(entry.name) || /\.py[co]$/.test(entry.name)) continue;
    const path = join(directory, entry.name);
    if (entry.isSymbolicLink()) throw Error('Skill package cannot contain symbolic links');
    if (entry.isDirectory()) await walk(path);
    else if (entry.isFile()) files.push({ path: relative(source, path).replaceAll('\\', '/'), data: (await readFile(path)).toString('base64') });
    else throw Error('Skill package contains a special file');
  }
}
await walk(source);
const bundle = skillPackageSchema.parse({ name: 'terminal-strip', files });
const bytes = validateSkillFiles(bundle.files);
for (const file of files) {
  const target = join(output, file.path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, Buffer.from(file.data, 'base64'), { flag: 'wx' });
}
console.log(JSON.stringify({ output, files: files.length, bytes, checksum: skillChecksum(files) }));
