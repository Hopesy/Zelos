// CPU-intensive parsing stays off the HTTP / Agent event loop. This is a worker
// thread in the same application, not a separately deployed service.
import { parentPort, workerData } from "node:worker_threads";
import { readFile } from "./guarded-fs.mjs";
import { dirname, join, posix } from "node:path";
import {builtinCapabilityRequire,importBuiltinDependency} from './builtin-capabilities.mjs';

const MAX_TEXT = 200000;
const MAX_EXPANDED = 40 * 1024 * 1024;
const out = {
  format: workerData.format,
  content: "",
  sections: [],
  warnings: [],
  truncated: false,
};
function append(label, text) {
  text = text.replace(/\u0000/g, "").trim();
  if (!text) return;
  const prefix = out.content ? "\n\n" : "";
  const remaining =
    MAX_TEXT - out.content.length - prefix.length - label.length - 2;
  if (remaining <= 0) {
    out.truncated = true;
    return;
  }
  if (text.length > remaining) out.truncated = true;
  const start = out.content.length;
  out.content += prefix + label + "\n" + text.slice(0, remaining);
  out.sections.push({ label, start, end: out.content.length });
}

async function inspectOffice(buffer, expected, collect = () => false) {
  const { default: yauzl } = await import("yauzl");
  const zip = await yauzl.fromBufferPromise(buffer);
  let total = 0,
    count = 0,
    found = false;
  const names = new Set();
  const parts = new Map();
  try {
    for await (const entry of zip.eachEntry()) {
      if (++count > 2000 || names.has(entry.fileName))
        throw new Error("Office 文件包含过多或重复条目");
      names.add(entry.fileName);
      if (entry.isEncrypted())
        throw new Error("不支持加密的 Office 文件，请解密后上传");
      total += entry.uncompressedSize;
      if (total > MAX_EXPANDED)
        throw new Error("Office 解压内容超过 40 MB，请拆分文件后上传");
      if (entry.fileName === expected) found = true;
      // Actually consume entries so forged uncompressed sizes are detected before
      // handing the package to a parser that buffers the archive.
      if (!entry.fileName.endsWith("/")) {
        const stream = await zip.openReadStreamPromise(entry);
        const chunks = collect(entry.fileName) ? [] : null;
        for await (const chunk of stream) {
          chunks?.push(chunk);
        }
        if (chunks)
          parts.set(entry.fileName, Buffer.concat(chunks).toString("utf8"));
      }
    }
    if (!found) throw new Error("文件内容与扩展名不匹配，或文件已损坏");
    return parts;
  } finally {
    zip.close();
  }
}

async function pptx(buffer) {
  const parts = await inspectOffice(
    buffer,
    "ppt/presentation.xml",
    (name) => name.startsWith("ppt/") && /\.(xml|rels)$/.test(name),
  );
  const { XMLParser, XMLValidator } = await import("fast-xml-parser");
  const parser = new XMLParser({
    ignoreAttributes: false,
    transformTagName: (name) => name.split(":").pop(),
    parseTagValue: false,
  });
  const ordered = new XMLParser({
    preserveOrder: true,
    ignoreAttributes: false,
    removeNSPrefix: true,
    parseTagValue: false,
  });
  const xml = (path, order = false) => {
    const source = parts.get(path);
    if (
      !source ||
      /<!DOCTYPE|<!ENTITY/i.test(source) ||
      XMLValidator.validate(source) !== true
    )
      throw new Error("文件内容中的幻灯片 XML 无效");
    return (order ? ordered : parser).parse(source);
  };
  const array = (value) =>
    value == null ? [] : Array.isArray(value) ? value : [value];
  const relationships = (path) => {
    const relPath = posix.join(
      posix.dirname(path),
      "_rels",
      posix.basename(path) + ".rels",
    );
    if (!parts.has(relPath)) return [];
    return array(xml(relPath).Relationships?.Relationship)
      .filter(
        (rel) =>
          rel["@_TargetMode"] !== "External" &&
          /\/(slide|notesSlide)$/.test(rel["@_Type"] || ""),
      )
      .map((rel) => {
        const target = rel["@_Target"];
        if (typeof target !== "string" || /[\\:]/.test(target))
          throw new Error("文件内容中的幻灯片引用无效");
        const resolved = target.startsWith("/")
          ? posix.normalize(target.slice(1))
          : posix.normalize(posix.join(posix.dirname(path), target));
        if (!resolved.startsWith("ppt/"))
          throw new Error("文件内容中的幻灯片引用越界");
        return { id: rel["@_Id"], type: rel["@_Type"], path: resolved };
      });
  };
  const text = (path, notes = false) => {
    const lines = [];
    function visit(nodes) {
      for (const node of array(nodes)) {
        for (const [key, value] of Object.entries(node)) {
          if (notes && key === "fld" && node[":@"]?.["@_type"] === "slidenum")
            continue;
          if (key === "t")
            lines.push(
              array(value)
                .map((item) => item["#text"] ?? "")
                .join(""),
            );
          else if (Array.isArray(value)) {
            visit(value);
            if (key === "p") lines.push("\n");
          }
        }
      }
    }
    visit(xml(path, true));
    return lines.join("").trim();
  };
  const ids = array(xml("ppt/presentation.xml").presentation?.sldIdLst?.sldId);
  const rels = relationships("ppt/presentation.xml");
  out.totalSlides = ids.length;
  for (const [index, id] of ids.slice(0, 200).entries()) {
    const relationshipId = Object.entries(id).find(
      ([key]) => key.startsWith("@_") && key.endsWith(":id"),
    )?.[1];
    const ref = rels.find(
      (rel) => rel.id === relationshipId && rel.type?.endsWith("/slide"),
    );
    if (!ref) throw new Error("文件内容缺少幻灯片引用");
    append(
      `第 ${index + 1} 张幻灯片`,
      text(ref.path) || "（本页未提取到文字）",
    );
    const notes = relationships(ref.path).find((rel) =>
      rel.type?.endsWith("/notesSlide"),
    );
    if (notes) append(`第 ${index + 1} 张演讲备注`, text(notes.path, true));
    if (out.truncated) break;
  }
  if (ids.length > 200) out.truncated = true;
  out.warnings.push(
    "按演示顺序提取幻灯片文字和演讲备注；图片、图表、动画与版式未还原。最多读取 200 张幻灯片。",
  );
}

async function pdf(buffer) {
  out.warnings.push(
    "提取可识别文字，图片、图表和复杂排版未还原；当前不包含 OCR，请以原文件为准。",
  );
  if (!buffer.subarray(0, 1024).includes(Buffer.from("%PDF-")))
    throw new Error("不是有效的 PDF 文件");
  const { getDocument } = await importBuiltinDependency('documents','pdfjs-dist/legacy/build/pdf.mjs');
  const require = await builtinCapabilityRequire('documents');
  const loading = getDocument({
    data: new Uint8Array(buffer),
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
    useWorkerFetch: false,
    stopAtErrors: true,
    verbosity: 0,
    cMapUrl:
      join(
        dirname(require.resolve("pdfjs-dist/package.json")),
        "cmaps",
      ).replaceAll("\\", "/") + "/",
    standardFontDataUrl:
      join(
        dirname(require.resolve("pdfjs-dist/package.json")),
        "standard_fonts",
      ).replaceAll("\\", "/") + "/",
    cMapPacked: true,
  });
  try {
    const doc = await loading.promise;
    out.totalPages = doc.numPages;
    let empty = 0;
    for (
      let pageNumber = 1;
      pageNumber <= Math.min(doc.numPages, 200);
      pageNumber++
    ) {
      const page = await doc.getPage(pageNumber);
      const data = await page.getTextContent();
      const text = data.items
        .filter((item) => "str" in item)
        .map((item) => item.str + (item.hasEOL ? "\n" : " "))
        .join("")
        .trim();
      if (!text) empty++;
      append(
        `第 ${pageNumber} 页`,
        text || "（本页未提取到文字，可能需要 OCR）",
      );
      page.cleanup();
      if (out.truncated) break;
    }
    if (doc.numPages > 200) {
      out.truncated = true;
      out.warnings.push("最多提取前 200 页，后续页面未读取。");
    }
    if (empty)
      out.warnings.push(
        `${empty} 页未提取到文字。扫描图片、图表和复杂版式需要另行核对，当前不包含 OCR。`,
      );
  } catch (error) {
    if (error.name === "PasswordException")
      throw new Error("PDF 已加密，请解密后上传");
    throw error;
  } finally {
    await loading.destroy();
  }
}

async function docx(buffer) {
  await inspectOffice(buffer, "word/document.xml");
  const { default: mammoth } = await importBuiltinDependency('documents','mammoth');
  const result = await mammoth.extractRawText(
    { buffer },
    { externalFileAccess: false },
  );
  append("文档正文", result.value);
  out.warnings.push(
    "提取正文文字；图片、批注、排版和复杂表格未还原，请以原文件为准。",
  );
  if (result.messages.length)
    out.warnings.push("部分文档元素无法识别，提取内容可能不完整。");
}

function cellText(value) {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== "object") return String(value);
  if ("formula" in value || "sharedFormula" in value) {
    return `[公式 ${value.formula || value.sharedFormula}；缓存值 ${value.result === undefined ? "未提供" : cellText(value.result)}]`;
  }
  if ("richText" in value)
    return value.richText.map((run) => run.text).join("");
  if ("text" in value) return String(value.text);
  if ("error" in value) return String(value.error);
  return "";
}
async function xlsx(buffer) {
  await inspectOffice(buffer, "xl/workbook.xml");
  const { default: ExcelJS } = await importBuiltinDependency('documents','exceljs');
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer, {
    ignoreNodes: ["drawing", "picture", "extLst"],
  });
  out.totalSheets = book.worksheets.length;
  let cells = 0;
  for (const sheet of book.worksheets.slice(0, 30)) {
    const lines = [];
    let textSize = 0;
    sheet.eachRow((row) => {
      if (out.truncated) return;
      if (row.number > 10000) {
        out.truncated = true;
        return;
      }
      const values = [];
      row.eachCell((cell) => {
        if (out.truncated) return;
        if (cell.col > 100 || ++cells > 100000) {
          out.truncated = true;
          return;
        }
        if (cell.isMerged && cell.master.address !== cell.address) return;
        const text = cellText(cell.value).replace(/[\t\r\n]+/g, " ");
        if (!text) return;
        const item = `${cell.address}: ${text}`;
        textSize += item.length;
        if (textSize > MAX_TEXT) {
          out.truncated = true;
          return;
        }
        values.push(item);
      });
      if (values.length) lines.push(values.join("\t"));
    });
    append(
      `工作表：${sheet.name}${sheet.state !== "visible" ? "（隐藏）" : ""}`,
      lines.join("\n") || "（空工作表）",
    );
    if (out.truncated) break;
  }
  if (book.worksheets.length > 30) out.truncated = true;
  out.warnings.push(
    "公式显示文件中保存的缓存值，不会重新计算；图片、图表和格式未还原。每表最多 10,000 行、100 列，总计 100,000 个单元格、30 个工作表。",
  );
}

try {
  const buffer = await readFile(workerData.path);
  if (buffer.length > 20 * 1024 * 1024) throw new Error("文件不能超过 20 MB");
  await { pdf, docx, xlsx, pptx }[workerData.format](buffer);
  if (out.truncated)
    out.warnings.push("已达到提取上限，内容不完整；请拆分文件后继续分析。");
  if (!out.content)
    out.warnings.push("未提取到可读文字。文件可能为空或只包含图片。");
  parentPort.postMessage({ result: out });
} catch (error) {
  // Parser exceptions may contain local paths or raw XML; expose only our own
  // actionable errors and an otherwise stable, non-sensitive message.
  const message =
    /^(Office |不支持|文件内容|不是有效|PDF 已加密|文件不能)/.test(
      error.message,
    )
      ? error.message
      : "文档解析失败，文件可能损坏或格式不受支持；请另存为标准格式后重试";
  parentPort.postMessage({ error: message });
}
