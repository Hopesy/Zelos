import { fileURLToPath } from 'node:url';
import { chdir } from 'node:process';
chdir(fileURLToPath(new URL('../server/', import.meta.url)));
await import('../server/dist/main.js');
