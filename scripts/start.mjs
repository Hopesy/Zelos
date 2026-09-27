import { fileURLToPath } from 'node:url';
import { chdir } from 'node:process';
chdir(fileURLToPath(new URL('../zelos-server/', import.meta.url)));
await import('../zelos-server/dist/main.js');
