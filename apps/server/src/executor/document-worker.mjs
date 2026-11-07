import "reflect-metadata";
import { parentPort, workerData } from "node:worker_threads";

let service;
try {
  // Worker threads have their own module loader. Register only for source
  // execution; packaged workers use compiled modules and no inherited flags.
  if (workerData.sourceMode) (await import('tsx/esm/api')).register();
  const { tool, args, path, name } = workerData;
  let result;
  if (tool === "inspect_office") {
    const { inspectOffice } = await import("./office-inspect.mjs");
    await inspectOffice(path, name.split('.').pop().toLowerCase()); result = {};
  } else if (tool === 'preview_spreadsheet') {
    if (!/\.xlsx$/i.test(name)) throw Error('表格视图目前支持 XLSX 文件');
    const { readOfficeWorkbook } = await import('../office-workbook.js');
    result = { workbook: await readOfficeWorkbook(path) };
  } else if (tool === "render_pdf") {
    const { renderPdf } = await import("./pdf-render.mjs");
    result = { rendered: await renderPdf(path, args.pages) };
  } else if (tool === "read_file" || tool === "search_file") {
    const { DocumentsService } = await import("../documents.js");
    service = new DocumentsService();
    result = { document: await service.read(path, name) };
  } else if (tool === "ocr_file") {
    const { OcrService } = await import("../ocr.js");
    service = new OcrService();
    result = { document: await service.read(path, name, args.language || "chi_sim",undefined,workerData.ocrRuntime) };
  } else if (tool === "create_pdf") {
    const { PdfService } = await import("../pdf.js");
    result = { bytes: await new PdfService().create(args.title, args.content) };
  } else {
    const kind = { create_document: "docx", create_spreadsheet: "xlsx", create_presentation: "pptx" }[tool];
    if (!kind) throw Error("不支持的本机文档工具");
    const { OfficeService } = await import("../office.js");
    result = { bytes: await new OfficeService().generate(kind, args) };
  }
  await service?.onApplicationShutdown(); service = undefined;
  parentPort.postMessage({ result });
} catch (error) {
  await service?.onApplicationShutdown().catch(() => {});
  parentPort.postMessage({ error: error.message || "本机文档处理失败" });
}
