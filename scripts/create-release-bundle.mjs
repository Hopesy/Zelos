import { cp, mkdir, mkdtemp, readFile, rm, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import releaseRuntime from '../apps/server/release-runtime.cjs';
releaseRuntime.validateRelease(JSON.parse(await readFile('release/release-manifest.json', 'utf8')));
const directory = await mkdtemp(join(tmpdir(), 'zelos-deploy-bundle-'));
const archive = resolve('release', `zelos-deploy-${randomUUID()}.zip`);
try {
  const files = ['deploy/compose.service.yml', 'deploy/compose.cloud.yml', 'deploy/compose.http.yml', 'deploy/compose.windows-lan.yml', 'deploy/windows-lan.ps1', 'deploy/offline/Caddyfile', 'deploy/compose.cloud.isolated.yml', 'deploy/compose.documents.yml', 'deploy/documents.env.example', 'deploy/Caddyfile', 'deploy/cloud.env.example', 'deploy/README.md', 'deploy/zelos-email-code.html',
    'README.md', 'docs',
    'scripts/check-deployed-service.mjs', 'scripts/pull-release.mjs', 'scripts/cloud-preflight.mjs', 'scripts/verify-production.mjs', 'apps/server/release-runtime.cjs', 'apps/server/src/sandbox-policy.mjs'];
  for (const file of files) {
    await mkdir(dirname(join(directory, file)), { recursive: true });
    await cp(file, join(directory, file), {
      recursive: file === 'docs',
      filter: source => file !== 'docs' || relative(resolve('docs'), resolve(source)).split(sep)[0].toLowerCase() !== 'archive',
    });
  }
  await cp('release/release-manifest.json', join(directory, 'release-manifest.json'));
  await mkdir('release', { recursive: true });
  // Ship the allowlisted files and current docs; raw migration archives stay local.
  // Windows bsdtar also supports ZIP.
  await promisify(execFile)(process.platform === 'win32' ? 'tar' : 'zip',
    process.platform === 'win32' ? ['-a', '-c', '-f', archive, '.'] : ['-q', '-r', archive, '.'], { cwd: directory, windowsHide: true });
  await rename(archive, resolve('release/zelos-deploy.zip'));
} finally {
  await rm(archive, { force: true });
  await rm(directory, { recursive: true, force: true });
}
