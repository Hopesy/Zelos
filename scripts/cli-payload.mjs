import { cp } from 'node:fs/promises';
import { join, relative } from 'node:path';

/** Preserve module/worker locations used by the shared execution engine. */
export async function copyCliPayload(source, target) {
  await cp(join(source, 'dist'), join(target, 'dist'), { recursive: true, filter: file => {
    const path = relative(join(source, 'dist'), file).replaceAll('\\', '/');
    return !/^(?:builtin-skills|skill-runtimes|scenario-packages)(?:\/|$)/.test(path) &&
      !/^(?:app|main|api|a2a-api|skill-packages-api|plugin-packages-api|document-worker|ocr-worker)\.(?:js|mjs)$/.test(path) && !path.endsWith('.map');
  } });
  // tsc emits code only. A previous server build may have left a stale copy.
  await cp(new URL('../packages/scene-library/',import.meta.url),
    join(target,'dist/scenario-packages/scene-library'),{recursive:true});
  for (const name of ['cli-entry.mjs', 'runtime-home.cjs', 'model-configuration.cjs', 'storage-layout.cjs', 'credential-store.cjs']) await cp(join(source, name), join(target, name));
}
