#!/usr/bin/env node
const { storageCommand } = await import('../apps/server/dist/cli/storage.js');
try { process.exitCode = await storageCommand(['migrate', ...process.argv.slice(2)]); }
catch (error) { process.stderr.write(error.message + '\n'); process.exitCode = 2; }
