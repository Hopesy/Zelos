import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
const runtime = createRequire(import.meta.url)('../runtime-home.cjs');
const legacyDesktop = process.platform === 'win32' ? join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'Zelos') : undefined;
const options = { legacyServer: resolve(process.cwd()), legacyDesktop };
export const runtimeConfiguration = runtime.loadEnvironment(options);
runtime.migrateData(runtimeConfiguration, options);
