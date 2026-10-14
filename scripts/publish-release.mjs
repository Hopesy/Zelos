import { readFile, writeFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { checkReleaseDraft } from './check-release-draft.mjs';
import releaseRuntime from '../server/release-runtime.cjs';
const manifest = releaseRuntime.validateRelease(JSON.parse(await readFile('release/release-manifest.json', 'utf8')));
const tag = process.env.RELEASE_TAG;
if (tag !== 'v' + manifest.version) throw Error('Release tag and manifest version differ');
const repository = process.env.GITHUB_REPOSITORY?.toLowerCase();
if (manifest.images.app.split('@')[0] !== `ghcr.io/${repository}` || manifest.images.runtime.split('@')[0] !== `ghcr.io/${repository}-runtime`)
  throw Error('Release images belong to a different repository');
const files = ['release-manifest.json', 'zelos-deploy.zip', `Zelos-${manifest.version}-win-x64-setup.exe`];
const sums = [];
for (const file of files) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream('release/' + file)) hash.update(bytes);
  sums.push(`${hash.digest('hex')}  ${file}`);
}
await writeFile('release/SHA256SUMS', sums.join('\n') + '\n');
const exec = promisify(execFile), draft = await checkReleaseDraft();
for (const key of ['runtime', 'app']) {
  const image = manifest.images[key], repository = image.split('@')[0];
  await exec('docker', ['buildx', 'imagetools', 'create', '--tag', `${repository}:${manifest.version}`, image]);
}
if (!draft) {
  const notes = `Zelos ${manifest.version}\n\n- Linux amd64 application and execution images are pinned in release-manifest.json.\n- CAD, PDF, Office, browser and file search checks passed before publication.\n- Windows x64 installer includes Node, PDF/CAD connectors and the CAD converter.\n- Deployment instructions: docs/operations.md in zelos-deploy.zip.\n- This installer is not code signed; automatic desktop upgrades are not enabled.\n`;
  await writeFile('release/notes.txt', notes);
  await exec('gh', ['release', 'create', tag, '--verify-tag', '--draft', '--title', `Zelos ${manifest.version}`, '--notes-file', 'release/notes.txt',
    ...(manifest.version.includes('-') ? ['--prerelease'] : [])]);
}
await checkReleaseDraft();
await exec('gh', ['release', 'upload', tag, ...[...files, 'SHA256SUMS'].map(file => 'release/' + file), '--clobber']);
await exec('gh', ['release', 'edit', tag, '--draft=false', '--latest=' + (!manifest.version.includes('-'))]);
console.log(`Published ${tag} with matching desktop and immutable image references.`);
