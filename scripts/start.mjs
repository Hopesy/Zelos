import { fileURLToPath } from 'node:url';
import { chdir } from 'node:process';
chdir(fileURLToPath(new URL('../App/server/', import.meta.url)));
await import('../App/server/dist/main.js');
