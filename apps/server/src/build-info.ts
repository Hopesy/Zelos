import { readFileSync } from 'node:fs';
export function serverBuild() {
  try {
    const value = JSON.parse(readFileSync(new URL('../build-info.json', import.meta.url), 'utf8'));
    return { version: String(value.version), buildId: String(value.buildId), builtAt: String(value.builtAt), channel: String(value.channel) };
  } catch { return { version: process.env.ZELOS_VERSION || '0.1.0', buildId: 'development', builtAt: null, channel: 'development' }; }
}
