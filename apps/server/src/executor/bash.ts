import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createLocalBashOperations, getShellConfig, type BashOperations } from '@earendil-works/pi-coding-agent';

// Keep Pi's process lifetime, cancellation, timeout and output handling. Its
// Windows Git Bash argv transport silently truncates long -c scripts; use the
// same stdin transport Pi already supports for the Windows WSL launcher.
const sdkDist = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
const { createLocalShellOperations } = await import(pathToFileURL(join(sdkDist, 'core/tools/bash.js')).href);
export function localBashOperations(options: { shellPath?: string } = {}): BashOperations {
  if (process.platform !== 'win32') return createLocalBashOperations(options);
  return createLocalShellOperations('bash', () => ({
    ...getShellConfig(options.shellPath), args: ['-s'], commandTransport: 'stdin',
  }));
}
