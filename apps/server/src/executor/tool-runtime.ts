import { existsSync } from 'node:fs';
import { dirname, join, resolve, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';

// Cloud filesystem tools also run in the host backend. The desktop executor's
// private PI_CODING_AGENT_DIR does not reach that process. Make the application
// binaries available to Pi without changing its user settings/resource home.
export function bundledToolDirectory(){
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, '../../executor-tools/bin'),
    resolve(here, '../../../desktop/.stage/service/executor-tools/bin'),
  ];
  return candidates.find(path => ['fd.exe', 'rg.exe'].every(name => existsSync(join(path, name))));
}
if (process.platform === 'win32') {
  const bundled=bundledToolDirectory();
  if (bundled) {
    const key = Object.keys(process.env).find(name => name.toLowerCase() === 'path') || 'PATH';
    const current = process.env[key] || '';
    if (!current.split(delimiter).some(path => path.toLowerCase() === bundled.toLowerCase()))
      process.env[key] = bundled + delimiter + current;
  }
}
