import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(path, 'utf8');
const pnpm = JSON.parse(read('package.json')).packageManager;
const electron = JSON.parse(read('apps/desktop/package.json')).devDependencies.electron;
const hash = createHash('sha256').update(JSON.stringify({pnpm, electron}));
for (const file of ['deploy/ci/Dockerfile', 'deploy/ci/Dockerfile.dockerignore', 'deploy/ci/graphics.list',
  'skills/terminal-strip/requirements.txt', ...['requirements.lock', 'package.json', 'package-lock.json', 'setup.mjs']
    .map(name => 'skills/digitize-drawing/runtime/' + name)]) {
  hash.update('\0' + file + '\0').update(read(file).replaceAll('\r\n', '\n'));
}
console.log(JSON.stringify({key: 'deps-' + hash.digest('hex').slice(0, 20), pnpm, electron}));
