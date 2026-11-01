import { readFile } from 'node:fs/promises';
import { piInternalContracts, assertPiShape, assertPiVersion } from './contracts.mjs';

let sdkDirectory;
const modules = new Map();

// Resolve lazily in this process. In particular, importing this loader in a
// worker must not load providers, extensions or alter HTTP/stdout by itself.
async function installedDirectory() {
  return sdkDirectory ??= (async () => {
    const entry = new URL(import.meta.resolve('@earendil-works/pi-coding-agent'));
    const metadata = JSON.parse(await readFile(new URL('../package.json', entry), 'utf8'));
    assertPiVersion(metadata.version);
    return new URL('./', entry);
  })();
}

/** @param {keyof typeof piInternalContracts} id @returns {Promise<Record<string, any>>} */
export async function loadPiInternal(id) {
  if (!Object.hasOwn(piInternalContracts, id)) throw Error(`未知 Pi 内部适配器：${id}`);
  if (!modules.has(id)) modules.set(id, (async () => {
    const contract = piInternalContracts[id];
    const module = await import(new URL(contract.path, await installedDirectory()).href);
    assertPiShape(contract.path, module, contract.exports);
    // Expose only audited symbols, so adding a consumer also updates the gate.
    return Object.freeze(Object.fromEntries(Object.keys(contract.exports).map(name => [name, module[name]])));
  })());
  return modules.get(id);
}

// Use the documentation shipped beside the verified SDK, preserving the same
// asset selection in workers and packaged deployments.
export async function piCodemodeDocumentation() {
  return new URL('../docs/codemode.md', await installedDirectory());
}
