import { readFile, appendFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { runtimeSourceHash } from './runtime-image.mjs';
import release from '../App/server/release-runtime.cjs';

const tag = process.env.RELEASE_TAG || process.argv[2];
const version = tag?.replace(/^v/, '');
if (!tag?.startsWith('v') || !release.versionPattern.test(version)) throw Error('Release tag must be v<semver>');
for (const directory of ['', 'App/server/', 'App/web/', 'sandbox/']) {
  const manifest = JSON.parse(await readFile(directory + 'package.json', 'utf8'));
  const lock = JSON.parse(await readFile(directory + 'package-lock.json', 'utf8'));
  if (manifest.version !== version || lock.version !== version || lock.packages?.['']?.version !== version)
    throw Error(`${directory || 'root/'} package version must match ${tag}; run npm run release:version -- ${version}`);
}
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const tagged = execFileSync('git', ['rev-parse', `${tag}^{commit}`], { encoding: 'utf8' }).trim();
if (revision !== tagged) throw Error('Checked out commit does not match the release tag');
const repository = (process.env.GITHUB_REPOSITORY || 'Hopesy/Zelos').toLowerCase();
if (!/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/.test(repository)) throw Error('Invalid GitHub repository');
const piVersion = JSON.parse(await readFile('App/server/package.json', 'utf8')).dependencies['@earendil-works/pi-coding-agent'];
const values = { tag, version, revision, repository, app: `ghcr.io/${repository}`, runtime: `ghcr.io/${repository}-runtime`,
  source: await runtimeSourceHash(), pi: piVersion };
if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, Object.entries(values).map(([key, value]) => `${key}=${value}\n`).join(''));
console.log(JSON.stringify(values, null, 2));
