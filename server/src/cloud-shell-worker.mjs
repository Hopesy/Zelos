import { parentPort, workerData } from 'node:worker_threads';
import { createBashToolDefinition } from '@earendil-works/pi-coding-agent';

// This worker only runs Pi's formatter/accumulator. It never spawns the model's
// command. Its separate environment gives the SDK a task-private temp directory.
let receive, finish, reject;
parentPort.on('message', message => {
  if (message.type === 'data') {
    try { receive(Buffer.from(message.data, 'base64')); parentPort.postMessage({ type: 'ack', id: message.id }); }
    catch (error) { reject(error); }
  } else if (message.type === 'exit') finish({ exitCode: message.exitCode });
  else if (message.type === 'error') reject(Object.assign(Error(message.message), { code: message.code }));
});
try {
  const tool = createBashToolDefinition('/work', { exposeSessionEnvironment: false, operations: {
    exec: async (_command, _cwd, options) => new Promise((resolve, fail) => {
      receive = options.onData; finish = resolve; reject = fail;
      parentPort.postMessage({ type: 'ready' });
    }),
  } });
  const result = await tool.execute('cloud-shell', workerData, undefined, value => parentPort.postMessage({ type: 'update', value }), { cwd: '/work' });
  parentPort.postMessage({ type: 'result', value: result });
} catch (error) {
  parentPort.postMessage({ type: 'failure', message: error.message || '命令输出处理失败', code: error.code });
} finally { parentPort.close(); }
