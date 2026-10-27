import { fileURLToPath } from 'node:url';
import { chdir } from 'node:process';
chdir(fileURLToPath(new URL('../apps/server/', import.meta.url)));
await import('../apps/server/dist/main.js');
