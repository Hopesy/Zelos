import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { existsSync, readdirSync, mkdirSync } from 'node:fs';
const runtime = createRequire(import.meta.url)('../runtime-home.cjs');
const legacyDesktop = process.platform === 'win32' ? join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'Zelos') : undefined;
const options = { legacyServer: resolve(process.cwd()), legacyDesktop };
export const runtimeConfiguration = runtime.loadEnvironment(options);
runtime.migrateData(runtimeConfiguration, options);
const storage = createRequire(import.meta.url)('../storage-layout.cjs');
if (!existsSync(runtimeConfiguration.dataDir) || readdirSync(runtimeConfiguration.dataDir).length === 0) {
  mkdirSync(runtimeConfiguration.dataDir, { recursive: true });
  runtime.atomicJson(join(runtimeConfiguration.dataDir,'state','layout.json'), {version:2,scope:storage.scope(),createdAt:new Date().toISOString()});
}
