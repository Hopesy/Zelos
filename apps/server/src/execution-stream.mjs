// Trusted local stdio adapter for Pi's transport and existing process clients.
// Only the remote service can start containers. Nothing falls back or replays.
import { request } from 'node:http';
import { once } from 'node:events';
import { executionClient } from './managed-execution.mjs';
import { executionFrames, writeFrame, streamChunkBytes, decodeChunk } from './execution-protocol.mjs';

const operation = JSON.parse(Buffer.from(process.argv[2] || '', 'base64url').toString('utf8'));
const client = executionClient();
let finished = false, cancelled = false, response, exit;
const req = request(client.options('POST', '/v2/stream'));
const timer = setTimeout(() => req.destroy(Error('Execution service did not respond')), 10000);
const fail = error => {
  if (finished) return;
  finished = true; clearTimeout(timer); req.destroy(); process.stdin.pause();
  process.stderr.write(`${error.message}; execution was not replayed\n`, () => process.exit(1));
};
req.on('error', fail);
// A consumer closing stdout cannot leave the remote process running.
process.stdout.on('error', fail); process.stderr.on('error', () => process.exit(1));
req.on('response', res => {
  response = res; clearTimeout(timer);
  void (async () => {
    if (res.statusCode !== 200) {
      let text = '';
      for await (const chunk of res) { text += chunk.toString(); if (text.length > 8192) break; }
      let message = 'Execution service refused the operation'; try { message = JSON.parse(text).error || message; } catch {}
      throw Error(message);
    }
    for await (const frame of executionFrames(res)) {
      if (frame.type === 'stdout' || frame.type === 'stderr') {
        const output = frame.type === 'stdout' ? process.stdout : process.stderr;
        if (!output.write(decodeChunk(frame))) await once(output, 'drain');
      } else if (frame.type === 'exit' && Number.isInteger(frame.code) && frame.code >= 0 && frame.code <= 255 && exit === undefined) exit = frame.code;
      else if (frame.type === 'error') throw Error(String(frame.message || 'Remote execution failed'));
      else throw Error('Invalid execution response');
    }
    if (exit === undefined || res.trailers['zelos-sandbox-cleanup'] !== 'confirmed') throw Error('Execution completion was not confirmed');
    finished = true; req.destroy(); process.stdin.pause();
    // Flush both streams before reporting exit to the official Pi transport.
    await Promise.all([new Promise(done => process.stdout.write('', done)), new Promise(done => process.stderr.write('', done))]);
    process.exit(exit);
  })().catch(fail);
});
const cancel = () => {
  if (finished || cancelled) return; cancelled = true; process.stdin.pause();
  void writeFrame(req, { type: 'cancel' }).catch(fail);
  response?.resume(); setTimeout(() => fail(Error('Cancellation confirmation timed out')), 45000).unref();
};
process.on('SIGINT', cancel); process.on('SIGTERM', cancel);
void (async () => {
  await writeFrame(req, operation);
  for await (const chunk of process.stdin) {
    if (finished || cancelled) break;
    for (let offset = 0; offset < chunk.length; offset += streamChunkBytes)
      await writeFrame(req, { type: 'input', data: chunk.subarray(offset, offset + streamChunkBytes).toString('base64') });
  }
  if (!finished && !cancelled) await writeFrame(req, { type: 'eof' });
})().catch(fail);
