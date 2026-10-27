import { fileURLToPath } from 'node:url';

/** Source-mode children run in isolated working directories and do not inherit
 * the parent's TS loader. Resolve it here; packaged workers need only Node. */
export function nodeWorkerArgs(entry: URL): string[] {
  return [
    ...(import.meta.url.endsWith('.ts') ? ['--import', import.meta.resolve('tsx/esm')] : []),
    fileURLToPath(entry),
  ];
}
