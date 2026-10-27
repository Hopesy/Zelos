import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import release from '../apps/server/release-runtime.cjs';
const metadata = JSON.parse(await readFile(process.argv[2], 'utf8'));
const destination = process.argv[3];
if (!destination) throw Error('Usage: create-release-manifest.mjs metadata.json output.json');
const value = release.validateRelease({ schema: 1, version: metadata.version, revision: metadata.revision,
  piVersion: metadata.pi, runtimeSource: metadata.source, platforms: ['linux/amd64'],
  images: { app: `${metadata.app}@${process.env.APP_DIGEST}`, runtime: `${metadata.runtime}@${process.env.RUNTIME_DIGEST}`,
    postgres: `postgres@${process.env.POSTGRES_DIGEST}`, caddy: `caddy@${process.env.CADDY_DIGEST}` } });
await mkdir(dirname(destination), { recursive: true });
await writeFile(destination, JSON.stringify(value, null, 2) + '\n');
