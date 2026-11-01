import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
const probe = `const cadFixture = Buffer.from('${(await readFile(new URL('../tests/tooling/fixtures/release-probe.dwg', import.meta.url))).toString('base64')}', 'base64');\n` + await readFile(new URL('./release-runtime-probe.mjs', import.meta.url), 'utf8');
const images = { app: process.env.VERIFY_APP_IMAGE, runtime: process.env.VERIFY_RUNTIME_IMAGE };
if (!Object.values(images).some(Boolean)) throw Error('Set VERIFY_APP_IMAGE and/or VERIFY_RUNTIME_IMAGE');
for (const [role, image] of Object.entries(images)) {
  if (!image) continue;
  await new Promise((resolve, reject) => {
    const child = spawn('docker', ['run', '--rm', '--interactive', '--network', 'none', '--read-only', '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges', '--tmpfs', '/tmp:rw,size=512m,uid=1000,gid=1000,mode=1777',
      ...(role === 'runtime' ? ['--tmpfs', '/work:rw,size=64m,uid=1000,gid=1000,mode=700'] : []),
      '-e', `ZELOS_PROBE_ROLE=${role}`, '-e', 'PI_OFFLINE=1', '--entrypoint', 'node', image, '--input-type=module', '-'],
      { windowsHide: true, stdio: ['pipe', 'inherit', 'inherit'] });
    child.once('error', reject); child.stdin.on('error', () => {}); child.stdin.end(probe);
    child.once('exit', code => code === 0 ? resolve() : reject(Error(`${role} image probe failed: ${code}`)));
  });
}
