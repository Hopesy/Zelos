import { createHash } from "node:crypto";
import { extname } from "node:path";
import type { LocalDocuments } from "./executor/documents.js";
import type { LocalOffice } from "./executor/office.js";

export const officePreviewExtension = (name: string) => /^(docx|xlsx|pptx|odt|ods|odp)$/.test(extname(name).slice(1).toLowerCase());
export type OfficePage = { page: number; totalPages: number; width: number; height: number; image: string; contentHash: string };
export function officePreviewError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (/central directory|not a zip|unexpected end|invalid signature|invalid pdf|end of data|bad archive/i.test(message)) return "文档可能已损坏或格式不匹配，请检查原文件后重试。";
  return /[\u4e00-\u9fff]/.test(message) ? message : "无法生成文档页面，请检查文件是否损坏或加密后重试。";
}
export function officePage(page: number, totalPages: number, bytes: Buffer, contentHash: string): OfficePage {
  if (!Number.isInteger(totalPages) || totalPages < page || page < 1 || page > 200 || bytes.length < 24 || bytes.length > 12 * 1024 * 1024 || bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") throw Error("文档引擎返回的页面无效");
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  if (!width || !height || Math.max(width, height) > 1568) throw Error("文档页面尺寸无效");
  return { page, totalPages, width, height, image: bytes.toString("base64"), contentHash };
}
export async function renderOfficePage(office: LocalOffice, documents: LocalDocuments, source: { name: string; bytes: Buffer }, page: number, signal: AbortSignal, scope: string,processScope:{taskId?:string;workspaceId?:string}={}) {
  if (!officePreviewExtension(source.name) || source.bytes.length > 20 * 1024 * 1024) throw Error("仅支持 20 MiB 以内的 DOCX/XLSX/PPTX/ODT/ODS/ODP 版式预览");
  const pdf = await office.convert(source, "pdf", signal, scope,processScope).catch(error => { throw Object.assign(Error(officePreviewError(error)),{code:error.code}); });
  const { rendered } = await documents.execute("render_pdf", { pages: [page] }, signal, { name: "preview.pdf", bytes: pdf });
  signal.throwIfAborted();
  if (!rendered || rendered.pages.length !== 1 || rendered.pages[0]!.page !== page) throw Error("文档引擎没有返回所选页面");
  return officePage(page, rendered.totalPages, Buffer.from(rendered.pages[0]!.bytes), createHash("sha256").update(source.bytes).digest("hex"));
}
