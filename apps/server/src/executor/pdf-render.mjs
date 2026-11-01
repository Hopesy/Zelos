import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {builtinCapabilityRequire,importBuiltinDependency} from '../builtin-capabilities.mjs';

export async function renderPdf(path, requested = [1]) {
  const { getDocument } = await importBuiltinDependency('documents','pdfjs-dist/legacy/build/pdf.mjs');
  const require=await builtinCapabilityRequire('documents');
  // PDF.js Path2D and the destination canvas must use the same native instance.
  const {createCanvas}=require('@napi-rs/canvas');
  const loading = getDocument({ data: new Uint8Array(await readFile(path)), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0,
    standardFontDataUrl: join(dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts').replaceAll('\\', '/') + '/',
    cMapUrl: join(dirname(require.resolve('pdfjs-dist/package.json')), 'cmaps').replaceAll('\\', '/') + '/', cMapPacked: true,
  });
  try {
    const pdf = await loading.promise, pages = [...new Set(requested)];
    if (!pages.length || pages.length > 5 || pages.some(page => !Number.isInteger(page) || page < 1 || page > pdf.numPages || page > 200)) throw Error(`渲染页码无效：文档共 ${pdf.numPages} 页，每次最多 5 页，页码上限 200`);
    const rendered = []; let size = 0;
    for (const number of pages) {
      const page = await pdf.getPage(number), original = page.getViewport({ scale: 1 });
      if (!Number.isFinite(original.width * original.height) || original.width <= 0 || original.height <= 0) throw Error('PDF 页面尺寸无效');
      const viewport = page.getViewport({ scale: Math.min(2, 1568 / Math.max(original.width, original.height)) });
      const canvas = createCanvas(Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height)));
      await page.render({ canvasContext: canvas.getContext('2d'), viewport, canvas, background: 'white' }).promise;
      const bytes = canvas.toBuffer('image/png'); size += bytes.length;
      if (size > 12 * 1024 * 1024) throw Error('页面图片合计超过 12 MiB，请减少每批页数');
      rendered.push({ page: number, bytes, width: canvas.width, height: canvas.height });
      page.cleanup();
    }
    return { totalPages: pdf.numPages, pages: rendered };
  } finally { await loading.destroy(); }
}
