import { StringDecoder } from 'node:string_decoder';
import type { Readable } from 'node:stream';
import type { CommandOutputSink } from './command-logs.js';

/** Every protocol frame is bounded; the cumulative log stream is not a quota.
 * Async consumption backpressures Docker while a log chunk is being saved. */
export async function consumeRunnerOutput(stream: Readable, message: (value: any) => boolean | void, output?: CommandOutputSink) {
  const decoder = new StringDecoder('utf8'); let pending = '';
  for await (const chunk of stream) {
    pending += decoder.write(chunk);
    let newline;
    while ((newline = pending.indexOf('\n')) >= 0) {
      if (newline > 32 * 1024 * 1024) throw Error('执行环境单条消息过大');
      const line = pending.slice(0, newline); pending = pending.slice(newline + 1);
      const value = JSON.parse(line);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('执行环境输出协议无效');
      if (value.type === 'command_output') {
        if (!['stdout','stderr'].includes(value.channel) || typeof value.data !== 'string' || value.data.length > 256 * 1024 || value.data.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value.data)) throw Error('命令日志格式无效');
        await output?.({ channel: value.channel, data: value.data });
      } else if (message(value) === false) return;
    }
    if (pending.length > 32 * 1024 * 1024) throw Error('执行环境单条消息过大');
  }
  pending += decoder.end();
  if (pending.trim()) throw Error('执行环境输出不完整');
}
