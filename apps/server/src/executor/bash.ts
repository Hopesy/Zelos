import { loadPiInternal } from '../pi/compatibility.mjs';
import { createLocalBashOperations, getShellConfig, type BashOperations } from '@earendil-works/pi-coding-agent';

// Keep Pi's process lifetime, cancellation, timeout and output handling. Its
// Windows Git Bash argv transport silently truncates long -c scripts; use the
// same stdin transport Pi already supports for the Windows WSL launcher.
const { createLocalShellOperations } = await loadPiInternal('shell');
export function localBashOperations(options: { shellPath?: string } = {}): BashOperations {
  if (process.platform !== 'win32') return createLocalBashOperations(options);
  return createLocalShellOperations('bash', () => ({
    ...getShellConfig(options.shellPath), args: ['-s'], commandTransport: 'stdin',
  }));
}
