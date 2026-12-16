import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { npmCliPath } from './package-manager.mjs';
import { checkTag, verifiedArchive } from './npm-cli-release.mjs';

const args = process.argv.slice(2);
assert.ok(args.every(arg => arg === '--dry-run'), 'Supported option: --dry-run');
const ci = process.env.GITHUB_ACTIONS === 'true';
if (ci) {
  assert.equal(process.env.GITHUB_EVENT_NAME, 'push');
  checkTag('publish');
}
const {archive} = await verifiedArchive();
const result = spawnSync(process.execPath, [npmCliPath(), 'publish', archive, '--access', 'public',
  '--registry=https://registry.npmjs.org/', '--tag', ci ? 'next' : 'latest',
  ...(ci ? ['--provenance'] : []), ...args], { stdio:'inherit', windowsHide:true });
process.exitCode = result.status ?? 1;
