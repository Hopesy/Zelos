// Transport chunks are bounded, but there is no cumulative task/output budget.
export const streamChunkBytes = 48 * 1024;
export async function* executionFrames(stream, limit = 96 * 1024) {
  let pending = Buffer.alloc(0);
  for await (const chunk of stream) {
    let data = pending.length ? Buffer.concat([pending, chunk]) : chunk, end;
    while ((end = data.indexOf(10)) !== -1) {
      if (end > limit) throw Error('Execution frame is too large');
      yield JSON.parse(data.subarray(0, end).toString('utf8'));
      data = data.subarray(end + 1);
    }
    if (data.length > limit) throw Error('Execution frame is too large');
    pending = data;
  }
  if (pending.length) throw Error('Incomplete execution frame');
}
export async function writeFrame(stream, value) {
  if (stream.destroyed || stream.writableEnded) throw Error('Execution connection closed');
  if (!stream.write(JSON.stringify(value) + '\n')) await new Promise((done, reject) => {
    const clean = () => { stream.off('drain', ready); stream.off('error', failed); stream.off('close', closed); };
    const ready = () => { clean(); done(); }, failed = error => { clean(); reject(error); }, closed = () => failed(Error('Execution connection closed'));
    stream.once('drain', ready); stream.once('error', failed); stream.once('close', closed);
  });
}
export function decodeChunk(frame) {
  if (typeof frame.data !== 'string' || frame.data.length > streamChunkBytes * 4 / 3 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(frame.data)) throw Error('Invalid execution bytes');
  return Buffer.from(frame.data, 'base64');
}
