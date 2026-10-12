// Integration tests only. Production uses sandbox-broker.mjs's host preflight.
import { startSandboxBroker } from '../../dist/sandbox-broker.mjs';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
if (process.env.NODE_ENV !== 'test') throw Error('Test fixture requires NODE_ENV=test');
const runtime = process.env.ZELOS_SANDBOX_RUNTIME || '';
const broker = await startSandboxBroker({ runtime, socketPath: process.env.ZELOS_SANDBOX_BROKER_SOCKET,
  token: process.env.ZELOS_SANDBOX_BROKER_TOKEN, image: process.env.SANDBOX_IMAGE,
  dataVolume: process.env.ZELOS_EXECUTION_DATA_VOLUME, dataRoot: process.env.ZELOS_EXECUTION_DATA_ROOT });
await assert.rejects(startSandboxBroker({ runtime, socketPath: process.env.ZELOS_SANDBOX_BROKER_SOCKET + '.duplicate',
  token: process.env.ZELOS_SANDBOX_BROKER_TOKEN, image: process.env.SANDBOX_IMAGE,
  dataVolume: process.env.ZELOS_EXECUTION_DATA_VOLUME, dataRoot: process.env.ZELOS_EXECUTION_DATA_ROOT }), /already being held/);
await mkdir('/ipc/wrong-data', { mode: 0o700 });
await assert.rejects(startSandboxBroker({ runtime, socketPath: process.env.ZELOS_SANDBOX_BROKER_SOCKET + '.wrong-volume',
  token: process.env.ZELOS_SANDBOX_BROKER_TOKEN, image: process.env.SANDBOX_IMAGE,
  dataVolume: process.env.ZELOS_EXECUTION_DATA_VOLUME, dataRoot: '/ipc/wrong-data' }), /ENOENT|does not match/);
console.log('managed-broker-ready');
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void broker.close().then(() => process.exit(0)));
