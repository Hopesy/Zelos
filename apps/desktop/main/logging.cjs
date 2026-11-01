const fs = require('node:fs/promises');
function createLogger(file, { maxBytes = 5 * 1024 * 1024, copies = 3 } = {}) {
  let queue = Promise.resolve(), size;
  function write(message) {
    const line = `[${new Date().toISOString()}] ${String(message).slice(0, 32768)}\n`;
    queue = queue.catch(() => {}).then(async () => {
      size ??= await fs.stat(file).then(value => value.size, () => 0);
      if (size + Buffer.byteLength(line) > maxBytes) {
        await fs.unlink(file + '.' + copies).catch(error => { if (error.code !== 'ENOENT') throw error; });
        for (let index = copies - 1; index >= 0; index--) await fs.rename(index ? file + '.' + index : file, file + '.' + (index + 1)).catch(error => { if (error.code !== 'ENOENT') throw error; });
        size = 0;
      }
      await fs.appendFile(file, line); size += Buffer.byteLength(line);
    }).catch(() => { size = undefined; });
  }
  return { write, flush: () => queue.catch(() => {}) };
}
module.exports = { createLogger };
