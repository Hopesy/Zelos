import dns from 'node:dns/promises';
import { syncBuiltinESMExports } from 'node:module';
import { resolveSyntheticAddresses } from './http.js';
import type { LookupAddress, LookupAllOptions } from 'node:dns';

const systemLookup = dns.lookup;

export function createWebLookup(
  original: (hostname: string, options: LookupAllOptions) => Promise<LookupAddress[]> = systemLookup,
  fallback = resolveSyntheticAddresses,
) {
  return async (hostname: string, options: any = {}) => {
    const normalized = typeof options === 'number' ? { family: options } : options;
    const originalAddresses = await original(hostname, { ...normalized, all: true });
    const addresses = await fallback(hostname, originalAddresses, AbortSignal.timeout(10000));
    const selected = normalized.family ? addresses.filter(address => address.family === normalized.family) : addresses;
    if (!selected.length) throw Object.assign(Error('域名没有匹配的公网地址'), { code: 'ENOTFOUND' });
    return normalized.all ? selected : selected[0];
  };
}

// This runs only inside web-entry's isolated MCP child. pi-web-access's own URL
// checks and our pinned dispatcher must see the same public DNS answers; no
// changes to account/model/MCP requests in the parent process.
export function installWebLookup() {
  const lookup = createWebLookup();
  dns.lookup = lookup as typeof dns.lookup;
  syncBuiltinESMExports();
  return lookup;
}
