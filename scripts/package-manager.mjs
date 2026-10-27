import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { findPackageJSON } from 'node:module';
import { readFileSync } from 'node:fs';

export function pnpmCommand(args) {
  const manifest = findPackageJSON('pnpm', import.meta.url);
  const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
  return [process.execPath, [join(dirname(manifest), typeof pkg.bin === 'string' ? pkg.bin : pkg.bin.pnpm), ...args]];
}

// npm remains the package consumer and publication protocol for the CLI tarball.
export function npmCliPath() {
  for (const path of [join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'),
    join(dirname(process.execPath), '../node_modules/npm/bin/npm-cli.js'),
    join(dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js')]) {
    if (existsSync(path)) return path;
  }
  throw Error('The Node.js runtime must include npm to verify or publish npm distributions.');
}
