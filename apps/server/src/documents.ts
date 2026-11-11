import {
  Injectable,
  BadRequestException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { lstat, readFile } from "./guarded-fs.mjs";
import { extname } from "node:path";
import { Worker } from "node:worker_threads";
import { requireDocumentTools } from './image-profile.js';
import {prepareBuiltinCapability} from './builtin-capabilities.mjs';
import {StorageResourceUse} from './storage-resource-lifecycle.mjs';

export interface DocumentContent {
  content: string;
  format: string;
  sections: { label: string; start: number; end: number }[];
  warnings: string[];
  truncated: boolean;
  totalPages?: number;
  totalSheets?: number;
  totalSlides?: number;
}
const textExtensions = new Set([
  "",
  ".txt",
  ".md",
  ".csv",
  ".tsv",
  ".json",
  ".html",
  ".css",
  ".js",
  ".ts",
  ".vue",
  ".xml",
  ".yaml",
  ".yml",
  ".log",
  ".svg",
  ".py",
  ".sql",
  ".cs", ".xaml", ".tsx", ".jsx", ".mjs", ".cjs", ".c", ".cpp", ".h", ".hpp",
  ".java", ".go", ".rs", ".sh", ".ps1", ".toml", ".ini", ".htm", ".scss", ".svelte",
]);

@Injectable()
export class DocumentsService {
  private cache = new Map<string, DocumentContent>();
  private pending = new Map<string, Promise<DocumentContent>>();
  private workers = new Set<Worker>();
  private preparations = new Set<AbortController>();

  read(
    path: string,
    name: string,
    signal?: AbortSignal,
  ): Promise<DocumentContent> {
    signal?.throwIfAborted();
    const operation = this.load(path, name);
    if (!signal) return operation;
    return new Promise((resolve, reject) => {
      const abort = () => reject(signal.reason || new Error("读取已停止"));
      signal.addEventListener("abort", abort, { once: true });
      operation
        .then(resolve, reject)
        .finally(() => signal.removeEventListener("abort", abort));
    });
  }
  private async load(path: string, name: string): Promise<DocumentContent> {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink())
      throw new BadRequestException("无法读取此文件");
    if (stat.size > 20 * 1024 * 1024)
      throw new BadRequestException("文件不能超过 20 MB");
    const ext = extname(name).toLowerCase();
    const key = JSON.stringify([
      path,
      stat.mtimeMs,
      stat.ctimeMs,
      stat.size,
      ext,
    ]);
    const cached = this.cache.get(key);
    if (cached) {
      this.cache.delete(key);
      this.cache.set(key, cached);
      return cached;
    }
    const pending = this.pending.get(key);
    if (pending) return pending;
    const promise = this.extract(path, ext, stat.size);
    this.pending.set(key, promise);
    try {
      const result = await promise;
      this.cache.set(key, result);
      let chars = [...this.cache.values()].reduce(
        (n, d) => n + d.content.length,
        0,
      );
      while (this.cache.size > 32 || chars > 4000000) {
        const oldest = this.cache.keys().next().value!;
        chars -= this.cache.get(oldest)!.content.length;
        this.cache.delete(oldest);
      }
      return result;
    } finally {
      this.pending.delete(key);
    }
  }
  private async extract(
    path: string,
    ext: string,
    size: number,
  ): Promise<DocumentContent> {
    if (textExtensions.has(ext)) {
      if (size > 2 * 1024 * 1024)
        throw new BadRequestException("文本预览上限为 2 MB，请拆分后上传");
      const buffer = await readFile(path);
      let content: string;
      try {
        if (buffer.includes(0)) throw new Error();
        content = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
      } catch {
        throw new BadRequestException(
          "文件不是 UTF-8 文本，请转换编码或上传 PDF、DOCX、XLSX、PPTX",
        );
      }
      return {
        content,
        format: ext === ".md" ? "markdown" : "text",
        sections: [],
        warnings: [],
        truncated: false,
      };
    }
    if (![".pdf", ".docx", ".xlsx", ".pptx"].includes(ext))
      throw new BadRequestException(
        "暂不支持提取此格式。支持 PDF、DOCX、XLSX、PPTX 和 UTF-8 文本；旧版 DOC/XLS/PPT 请另存为新格式，其他文件可下载查看",
      );
    requireDocumentTools();
    if (this.workers.size+this.preparations.size >= 2)
      throw new ServiceUnavailableException("文档正在处理中，请稍后重试");
    const preparing=new AbortController();this.preparations.add(preparing);
    const resources=new StorageResourceUse({writer:'host'});
    let workerReclaimed=true;
    try {
    let documentRuntime:string|null;
    try{documentRuntime=await prepareBuiltinCapability('documents',{signal:AbortSignal.any([preparing.signal,resources.signal]),use:resources});}
    finally{this.preparations.delete(preparing);}
    preparing.signal.throwIfAborted();
    return await new Promise<DocumentContent>((resolve, reject) => {
      const worker = new Worker(
        new URL("./document-worker.mjs", import.meta.url),
        {
          workerData: { path, format: ext.slice(1),builtinRuntimes:{documents:documentRuntime} },
          execArgv: [],
          resourceLimits: {
            maxOldGenerationSizeMb: 192,
            maxYoungGenerationSizeMb: 32,
          },
        },
      );
      this.workers.add(worker);
      workerReclaimed=false;
      let finished = false;
      const finish = (error?: Error, result?: DocumentContent) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        resources.signal.removeEventListener('abort',abort);
        // Keep the slot occupied until termination actually completes.
        void worker.terminate().then(()=>{workerReclaimed=true;this.workers.delete(worker);if(error)reject(error);else resolve(result!);},reject);
      };
      const abort=()=>finish(Error('文档资源租约已中断'));
      resources.signal.addEventListener('abort',abort,{once:true});
      const timer = setTimeout(
        () =>
          finish(
            new BadRequestException("文档处理超过 15 秒，请拆分文件后重试"),
          ),
        15000,
      );
      worker.once("message", (message) =>
        finish(
          message.error ? new BadRequestException(message.error) : undefined,
          message.result,
        ),
      );
      worker.once("error", () =>
        finish(
          new BadRequestException(
            "文档处理失败或超出内存限制，请拆分文件后重试",
          ),
        ),
      );
      worker.once("exit", () => {
        if (!finished)
          finish(new BadRequestException("文档处理已中断，请重试"));
      });
      if(resources.signal.aborted)abort();
    });
    } finally { await resources.close({reclaimed:workerReclaimed}); }
  }
  async onApplicationShutdown() {
    for(const preparation of this.preparations)preparation.abort();
    await Promise.all([...this.workers].map((worker) => worker.terminate()));
    this.cache.clear();
  }
}

export function documentSlice(
  doc: DocumentContent,
  offset = 0,
  length = 12000,
) {
  if (!Number.isInteger(offset) || offset < 0 || offset > doc.content.length)
    throw new Error("offset 超出文档范围");
  if (!Number.isInteger(length) || length < 1 || length > 16000)
    throw new Error("length 必须在 1 到 16000 之间");
  const end = Math.min(offset + length, doc.content.length);
  return JSON.stringify({
    format: doc.format,
    totalCharacters: doc.content.length,
    offset,
    offsetUnit: "utf16",
    nextOffset: end < doc.content.length ? end : null,
    sections: doc.sections.filter(section => section.start < end && section.end > offset),
    totalPages: doc.totalPages,
    totalSheets: doc.totalSheets,
    totalSlides: doc.totalSlides,
    truncated: doc.truncated,
    warnings: doc.warnings,
    content: doc.content.slice(offset, end),
  });
}
export function searchDocument(
  doc: DocumentContent,
  query: string,
  limit = 10,
) {
  if (
    !query.trim() ||
    query.length > 100 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 20
  )
    throw new Error("请输入 1–100 字的关键词，limit 范围为 1–20");
  const source = doc.content.toLowerCase(),
    needle = query.toLowerCase(),
    matches = [];
  let offset = 0,
    totalMatches = 0;
  while ((offset = source.indexOf(needle, offset)) !== -1) {
    totalMatches++;
    if (matches.length < limit)
      matches.push({
        offset,
        section: doc.sections.find((s) => offset >= s.start && offset < s.end)
          ?.label,
        excerpt: doc.content.slice(
          Math.max(0, offset - 150),
          offset + query.length + 200,
        ),
      });
    offset += needle.length;
  }
  return JSON.stringify({
    query,
    totalMatches,
    matches,
    truncated: doc.truncated,
    warnings: doc.warnings,
  });
}
