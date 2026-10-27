// Run the actual pinned Pi implementations. Their rg/fd subprocesses must
// never run against untrusted directories in the API server's filesystem.
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { createGrepToolDefinition, createFindToolDefinition } from '@earendil-works/pi-coding-agent';
const lines = createInterface({ input: process.stdin }); let started = false;
lines.on('line', async line => {
  if (started) return; started = true;
  try {
    if (line.length > 64 * 1024) throw Error('File tool request is too large');
    const { tool, args } = JSON.parse(line), path = resolve('/work', args.path || '.');
    if (!['grep', 'find'].includes(tool) || path !== '/work' && !path.startsWith('/work/')) throw Error('Invalid isolated file tool');
    const definition = tool === 'grep' ? createGrepToolDefinition('/work') : createFindToolDefinition('/work');
    const result = await definition.execute('isolated-file-query', { ...args, path }, undefined, undefined, { cwd: '/work' });
    process.stdout.write(JSON.stringify({ result }) + '\n', () => process.exit(0));
  } catch (error) { process.stdout.write(JSON.stringify({ error: error.message }) + '\n', () => process.exit(1)); }
});
