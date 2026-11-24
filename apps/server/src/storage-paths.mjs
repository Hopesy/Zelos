import { join } from 'node:path';

/** Shared by preparation, inventory and maintenance; the configured external cache is an explicit host path. */
export function capabilityCache(stateDir) { return process.env.ZELOS_CAPABILITY_CACHE || join(stateDir, 'cache', 'capabilities'); }

export function storagePathHints(stateDir) {
  const cache = capabilityCache(stateDir);
  return [stateDir, join(stateDir, 'cache', 'native-runtimes'), ...['objects', 'runtimes', 'prepared','windows-sandbox'].map(area => join(cache, area))];
}
