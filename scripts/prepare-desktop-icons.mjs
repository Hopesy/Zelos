import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const requireServer = createRequire(join(root, 'apps/server', 'package.json'));

export async function prepareDesktopIcons() {
  const { createCanvas, loadImage } = requireServer('@napi-rs/canvas');
  const svg = await readFile(join(root, 'apps/web/public/brand/zelos-mark.svg'), 'utf8');
  const mark = await loadImage(Buffer.from(svg.replace('<svg ', '<svg width="512" height="512" ')));
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  let png;
  const frames = sizes.map(size => {
    const canvas = createCanvas(size, size), context = canvas.getContext('2d');
    context.drawImage(mark, 0, 0, size, size);
    if (size === 256) return png = canvas.toBuffer('image/png');
    // Small Windows shell icons need native DIB frames. Keep PNG for 256px only.
    const rgba = context.getImageData(0, 0, size, size).data;
    const pixels = size * size * 4, maskStride = Math.ceil(size / 32) * 4;
    const frame = Buffer.alloc(40 + pixels + maskStride * size);
    frame.writeUInt32LE(40, 0); frame.writeInt32LE(size, 4); frame.writeInt32LE(size * 2, 8);
    frame.writeUInt16LE(1, 12); frame.writeUInt16LE(32, 14); frame.writeUInt32LE(pixels, 20);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4, row = size - 1 - y, to = 40 + (row * size + x) * 4;
      frame[to] = rgba[from + 2]; frame[to + 1] = rgba[from + 1];
      frame[to + 2] = rgba[from]; frame[to + 3] = rgba[from + 3];
      if (rgba[from + 3] === 0) frame[40 + pixels + row * maskStride + (x >> 3)] |= 0x80 >> (x & 7);
    }
    return frame;
  });
  const header = Buffer.alloc(6 + sizes.length * 16);
  header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  sizes.forEach((size, index) => {
    const at = 6 + index * 16;
    header[at] = size === 256 ? 0 : size; header[at + 1] = header[at];
    header.writeUInt16LE(1, at + 4); header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(frames[index].length, at + 8); header.writeUInt32LE(offset, at + 12);
    offset += frames[index].length;
  });
  const assets = join(root, 'apps/desktop/assets');
  await mkdir(assets, { recursive: true });
  for (const [name, data] of [['icon.ico', Buffer.concat([header, ...frames])], ['icon.png', png]]) {
    const path = join(assets, name), previous = await readFile(path).catch(() => null);
    if (!previous?.equals(data)) await writeFile(path, data);
  }
  return { ico: join(assets, 'icon.ico'), png: join(assets, 'icon.png') };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await prepareDesktopIcons();
  console.log('Desktop icons prepared from the Zelos brand mark.');
}
