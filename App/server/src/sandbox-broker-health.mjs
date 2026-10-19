import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SandboxBrokerClient } from './sandbox-broker-client.mjs';

export async function checkBrokerHealth(env = process.env) {
  const client = new SandboxBrokerClient(env.ZELOS_SANDBOX_BROKER_SOCKET, env.ZELOS_SANDBOX_BROKER_TOKEN);
  const status = await client.status();
  if (!status.available || (env.ZELOS_SANDBOX_BROKER_MODE === 'all' && status.managed !== true))
    throw Error('Execution service is not ready for the configured execution mode');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { await checkBrokerHealth(); }
  catch { console.error('Execution service health check failed'); process.exitCode = 1; }
}
