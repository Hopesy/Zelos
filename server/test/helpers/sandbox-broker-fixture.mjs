// Test entry only; the deployed entry validates Linux/rootless/runsc first.
import { startSandboxBroker } from '../../dist/sandbox-broker.mjs';
const broker = await startSandboxBroker({ socketPath: process.env.ZELOS_SANDBOX_BROKER_SOCKET,
  token: process.env.ZELOS_SANDBOX_BROKER_TOKEN, image: process.env.SANDBOX_IMAGE || 'zelos-runtime:0.1.0',
  runtime: process.env.ZELOS_SANDBOX_RUNTIME || '', dataVolume: process.env.ZELOS_EXECUTION_DATA_VOLUME });
process.send({ ready: true, namespace: broker.namespace });
process.on('message', message => { if (message === 'close') void broker.close().then(() => process.exit(0)); });
process.on('disconnect', () => { void broker.close().then(() => process.exit(0)); });
