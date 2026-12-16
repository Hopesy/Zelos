import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = fileURLToPath(new URL('../', import.meta.url));
const json = async file => JSON.parse(await readFile(join(root, file), 'utf8'));
const {name, version} = await json('apps/cli/package.json');
assert.equal(name, 'zelos-cli');
assert.match(version, /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/);
const registry = 'https://registry.npmjs.org/';

export function checkTag(mode, ref = process.env.GITHUB_REF) {
  assert.ok(['publish', 'promote'].includes(mode));
  const prefix = mode === 'promote' ? 'cli-latest-v' : 'cli-v';
  assert.equal(ref, 'refs/tags/' + prefix + version, 'CLI tag and package version must match');
  const commit = rev => execFileSync('git', ['rev-parse', '--verify', rev + '^{commit}'], {
    cwd: root, windowsHide: true, encoding: 'utf8',
  }).trim();
  if (mode === 'promote') {
    assert.doesNotMatch(version, /-/, 'Pre-release versions stay on next');
    assert.equal(commit('refs/tags/cli-v' + version), commit('HEAD'), 'Promote the original published commit');
  }
}

export async function verifiedArchive() {
  const meta = await json('release/npm-package.json');
  const verified = await json('release/npm-verification.json');
  for (const manifest of [meta, verified]) {
    assert.equal(manifest.name, name);
    assert.equal(manifest.version, version);
  }
  assert.equal(meta.archive.file, name + '-' + version + '.tgz');
  assert.equal(verified.ok, true, 'Run pnpm run cli:npm:verify first');
  const archive = join(root, 'release', meta.archive.file);
  const bytes = await readFile(archive);
  assert.equal(verified.archiveSha256, meta.archive.sha256);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), verified.archiveSha256);
  const integrity = 'sha512-' + createHash('sha512').update(bytes).digest('base64');
  assert.equal(meta.archive.integrity, integrity);
  return {archive, integrity};
}

// npm may accept a publish before its version and dist-tag are both visible.
export async function checkRegistry(tag) {
  assert.ok(['latest', 'next'].includes(tag));
  const {integrity} = await verifiedArchive();
  const deadline = Date.now() + 20 * 60_000;
  let reportAt = 0;
  while (Date.now() < deadline) {
    let data;
    try {
      const response = await fetch(registry + name, {cache:'no-store', signal:AbortSignal.timeout(15000)});
      if (response.ok) data = await response.json();
      else if (![404, 429, 502, 503, 504].includes(response.status)) throw Error('Registry lookup failed: ' + response.status);
    } catch (error) {
      if (error.name !== 'TimeoutError' && !['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT'].includes(error.cause?.code)) throw error;
    }
    if (data) {
      const published = data.versions?.[version];
      if (published) {
        assert.equal(published.dist.integrity, integrity, 'Registry archive differs from the verified package');
        if (data['dist-tags']?.[tag] === version) {
          console.log(JSON.stringify({name, version, tag, integrity, verified:true}));
          return;
        }
      }
    }
    if (Date.now() >= reportAt) {
      console.log(JSON.stringify({name,version,tag,status:'awaiting-npm-processing',visible:data?.['dist-tags']?.[tag]}));
      reportAt = Date.now() + 60_000;
    }
    await delay(10000);
  }
  throw Error('npm has not exposed the expected version and tag. Check processing status before retrying.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const mode = process.argv[2];
  if (mode === 'registry') await checkRegistry(process.argv[3]);
  else checkTag(mode);
}
