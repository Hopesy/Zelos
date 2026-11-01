import { parentPort, workerData } from "node:worker_threads";
import { readFile } from "./guarded-fs.mjs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { imageSize } from "image-size";
import {builtinCapabilityRequire,importBuiltinDependency} from './builtin-capabilities.mjs';
const ocrRequire = createRequire(workerData.runtime ? join(workerData.runtime,'package.json') : import.meta.url);
const {createWorker}=ocrRequire('tesseract.js');
let worker, loading;
try {
  const buffer = await readFile(workerData.path);
  if (!workerData.name.toLowerCase().endsWith(".pdf")) {
    const size = imageSize(buffer);
    if (!["png", "jpg"].includes(size.type))
      throw new Error("Unsupported image");
    if (!size.width || !size.height || size.width * size.height > 12000000)
      throw new Error("图片超过 1200 万像素，请缩小后重试");
  }
  const language = workerData.language === "eng" ? "eng" : "chi_sim";
  const languageData = ocrRequire("@tesseract.js-data/" + language);
  worker = await createWorker(language, 1, {
    langPath: languageData.langPath,
    cacheMethod: "none",
    gzip: true,
  });
  const pages = [],
    warnings = ["OCR 可能误识别数字、表格或手写内容，请核对原文件。"];
  let totalPages = 1;
  if (workerData.name.toLowerCase().endsWith(".pdf")) {
    const { getDocument } = await importBuiltinDependency('documents','pdfjs-dist/legacy/build/pdf.mjs');
    const require=await builtinCapabilityRequire('documents');
    const {createCanvas}=require('@napi-rs/canvas');
    loading = getDocument({
      data: new Uint8Array(buffer),
      isEvalSupported: false,
      useSystemFonts: false,
      disableFontFace: true,
      verbosity: 0,
      standardFontDataUrl:
        join(
          dirname(require.resolve("pdfjs-dist/package.json")),
          "standard_fonts",
        ).replaceAll("\\", "/") + "/",
    });
    const pdf = await loading.promise;
    totalPages = pdf.numPages;
    for (let n = 1; n <= Math.min(pdf.numPages, 10); n++) {
      const page = await pdf.getPage(n),
        base = page.getViewport({ scale: 1 }),
        scale = Math.min(2, 2400 / Math.max(base.width, base.height)),
        viewport = page.getViewport({ scale });
      const canvas = createCanvas(
        Math.ceil(viewport.width),
        Math.ceil(viewport.height),
      );
      await page.render({
        canvasContext: canvas.getContext("2d"),
        viewport,
        canvas,
      }).promise;
      const result = await worker.recognize(canvas.toBuffer("image/png"));
      pages.push({
        page: n,
        content: result.data.text,
        confidence: result.data.confidence,
      });
      page.cleanup();
    }
    if (pdf.numPages > 10)
      warnings.push("本次仅识别前 10 页，请拆分文件后继续。");
  } else {
    const result = await worker.recognize(buffer);
    pages.push({
      page: 1,
      content: result.data.text,
      confidence: result.data.confidence,
    });
  }
  let content = "";
  const sections = [];
  for (const page of pages) {
    if (content) content += "\n\n";
    const start = content.length;
    content += `第 ${page.page} 页（置信度 ${page.confidence.toFixed(0)}%）\n${page.content}`;
    if (start < 200000) sections.push({ label: `第 ${page.page} 页`, start, end: Math.min(content.length, 200000) });
  }
  parentPort.postMessage({
    result: {
      format: "ocr",
      content: content.slice(0, 200000),
      sections,
      warnings,
      totalPages,
      processedPages: pages.length,
      truncated: content.length > 200000 || pages.length < totalPages,
      language,
    },
  });
} catch (error) {
  parentPort.postMessage({
    error: /^图片超过/.test(error.message)
      ? error.message
      : "OCR 失败，请上传未加密的 PDF、PNG 或 JPEG，或拆分后重试",
  });
} finally {
  await worker?.terminate();
  await loading?.destroy();
}
