import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';

/** Preserve full byte streams on the protocol channel. Awaiting each write
 * supplies backpressure without accumulating the command output in memory. */
export async function runCommand(program, args, { cwd, env, send, signal } = {}) {
  const child = spawn(program, args, { cwd, env, signal, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '', lastProgress = 0;
  const closed = new Promise((resolve, reject) => { child.once('error', reject); child.once('close', code => resolve(code)); });
  void closed.catch(() => {});
  const consume = async (stream, channel, limit) => {
    const decoder = new StringDecoder('utf8'); let bytes = 0;
    for await (const data of stream) {
      bytes += data.length;
      if (send) await send({ type: 'command_output', channel, data: data.toString('base64') });
      const text = decoder.write(data);
      if (channel === 'stdout') stdout = (stdout + text).slice(0, limit); else stderr = (stderr + text).slice(0, limit);
      if (send && Date.now() - lastProgress >= 150) { lastProgress = Date.now(); await send({ type: 'progress', stdout, stderr }); }
    }
    const tail = decoder.end();
    if (channel === 'stdout') stdout = (stdout + tail).slice(0, limit); else stderr = (stderr + tail).slice(0, limit);
    return bytes;
  };
  let readers = [];
  try {
    if (send) await send({ type: 'command_output', channel: 'stdout', data: '' });
    readers = [consume(child.stdout, 'stdout', 60000), consume(child.stderr, 'stderr', 20000)];
    const [exitCode, outBytes, errBytes] = await Promise.all([closed, ...readers]);
    return { exitCode, stdout, stderr, stdoutBytes: outBytes, stderrBytes: errBytes,
      truncated: outBytes > Buffer.byteLength(stdout) || errBytes > Buffer.byteLength(stderr) };
  } catch (error) { child.kill(); child.stdout.destroy(); child.stderr.destroy(); await Promise.allSettled([closed, ...readers]); throw error; }
}
