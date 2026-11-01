import { serialize, deserialize } from 'node:v8';
const limit = 128 * 1024 * 1024;
export function send(socket, value) {
  const bytes = serialize(value);
  if (bytes.length > limit) throw Error('本地数据库消息过大');
  const prefix = Buffer.alloc(4); prefix.writeUInt32BE(bytes.length);
  socket.write(Buffer.concat([prefix, bytes]));
}
export function receive(socket, consume) {
  let pending = Buffer.alloc(0);
  socket.on('data', bytes => {
    pending = Buffer.concat([pending, bytes]);
    try {
      while (pending.length >= 4) {
        const length = pending.readUInt32BE(0);
        if (length > limit) throw Error('本地数据库消息过大');
        if (pending.length < length + 4) break;
        const value = deserialize(pending.subarray(4, length + 4)); pending = pending.subarray(length + 4);
        consume(value);
      }
    } catch (error) { socket.destroy(error); }
  });
}
