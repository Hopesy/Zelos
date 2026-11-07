import { readFile, writeFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { checkReleaseDraft } from './check-release-draft.mjs';
import releaseRuntime from '../apps/server/release-runtime.cjs';
const manifest = releaseRuntime.validateRelease(JSON.parse(await readFile('release/release-manifest.json', 'utf8')));
const tag = process.env.RELEASE_TAG;
if (tag !== 'v' + manifest.version) throw Error('Release tag and manifest version differ');
const repository = process.env.GITHUB_REPOSITORY?.toLowerCase();
if (manifest.images.app.split('@')[0] !== `ghcr.io/${repository}-app` || manifest.images.runtime !== manifest.images.app)
  throw Error('Release images belong to a different repository');
const desktop = JSON.parse(await readFile('release/desktop-package.json', 'utf8'));
if (desktop.installer?.signature?.status !== 'Valid' || desktop.executable?.signature?.status !== 'Valid') throw Error('Public desktop releases require valid application and installer signatures');
const installer = `Zelos-${manifest.version}-win-x64-setup.exe`;
if (desktop.version !== manifest.version || desktop.installer?.file !== installer) throw Error('Desktop package manifest differs from the release');
const cli = JSON.parse(await readFile('release/cli-package.json', 'utf8'));
const cliArchive = `zelos-cli-${manifest.version}-win-x64.zip`;
if (cli.version !== manifest.version || cli.archive?.file !== cliArchive || cli.piVersion !== manifest.piVersion || cli.source?.revision !== manifest.revision || desktop.source?.revision !== manifest.revision)
  throw Error('CLI, desktop and service must share the release revision, version and Pi SDK');
const cliVerification = JSON.parse(await readFile('release/cli-verification.json', 'utf8'));
if (cliVerification.ok !== true || cliVerification.archiveSha256 !== cli.archive.sha256) throw Error('CLI archive verification did not pass for this release');
await writeFile('release/distribution-manifest.json', JSON.stringify({ schema: 1, version: manifest.version, revision: manifest.revision,
  piVersion: manifest.piVersion, cliProtocolVersion: cli.protocolVersion, images: manifest.images,
  desktop: { file: installer, sha256: desktop.installer.sha256, files: 'desktop-package.json' },
  cli: { ...cli.archive, files: 'cli-package.json' } }, null, 2) + '\n');
const files = ['release-manifest.json', 'distribution-manifest.json', 'zelos-deploy.zip', installer, installer + '.sha256', 'desktop-package.json', 'verification.json',
  cliArchive, cliArchive + '.sha256', 'cli-package.json', 'cli-verification.json'];
const sums = [];
for (const file of files) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream('release/' + file)) hash.update(bytes);
  const digest = hash.digest('hex');
  if (file === installer && digest !== desktop.installer.sha256) throw Error('Installer checksum differs from the verified package');
  if (file === cliArchive && digest !== cli.archive.sha256) throw Error('CLI archive checksum differs from the verified package');
  sums.push(`${digest}  ${file}`);
}
const verification = JSON.parse(await readFile('release/verification.json', 'utf8'));
if (verification.ok !== true) throw Error('Desktop installation verification did not pass');
if (verification.package?.installerSha256 !== desktop.installer.sha256) throw Error('Desktop verification belongs to a different installer');
await writeFile('release/SHA256SUMS', sums.join('\n') + '\n');
const exec = promisify(execFile), draft = await checkReleaseDraft();
for (const image of new Set([manifest.images.app, manifest.images.runtime])) {
  const repository = image.split('@')[0];
  await exec('docker', ['buildx', 'imagetools', 'create', '--tag', `${repository}:${manifest.version}`, image]);
}
if (!draft) {
  const notes = `Zelos ${manifest.version}\n\n- One Linux amd64 image serves application and execution roles; its digest is pinned in release-manifest.json.\n- CAD, PDF, Office, browser and file search checks passed before publication.\n- Windows x64 installer includes Node, PDF/CAD connectors and the CAD converter; the installed files and application passed verification.\n- Deployment instructions: docs/design/operations.md in zelos-deploy.zip.\n- Windows installer signature: ${desktop.installer.signature.status}. Automatic desktop upgrades are not enabled.\n`;
  await writeFile('release/notes.txt', notes);
  await exec('gh', ['release', 'create', tag, '--verify-tag', '--draft', '--title', `Zelos ${manifest.version}`, '--notes-file', 'release/notes.txt',
    ...(manifest.version.includes('-') ? ['--prerelease'] : [])]);
}
await checkReleaseDraft();
await exec('gh', ['release', 'upload', tag, ...[...files, 'SHA256SUMS'].map(file => 'release/' + file), '--clobber']);
await exec('gh', ['release', 'edit', tag, '--draft=false', '--latest=' + (!manifest.version.includes('-'))]);
console.log(`Published ${tag} with matching desktop and immutable image references.`);
