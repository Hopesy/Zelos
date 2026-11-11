import { Worker } from "node:worker_threads";
import { createHash } from "node:crypto";
import { extname, join } from "node:path";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { DocumentContent } from "../documents.js";
import type { OfficeWorkbook } from '../office-workbook.js';
import { requireDocumentTools } from '../image-profile.js';
import {prepareBuiltinCapability} from '../builtin-capabilities.mjs';
import {capabilityCache} from '../capability-artifacts.mjs';
import {StorageResourceUse} from '../storage-resource-lifecycle.mjs';
import {reserveStorageWrite} from '../storage-governance.mjs';
import {storageWriteError} from '../storage-errors.mjs';
import type {StorageAdmission} from './content-store.js';

type Source = { bytes: Buffer; name: string };
export type RenderedDocument = { totalPages: number; pages: { page: number; bytes: Uint8Array; width: number; height: number }[] };

/** Local-only worker boundary: bounded parsing/generation and abortable CPU work. */
export class LocalDocuments {
  private cache = new Map<string, DocumentContent>();
  constructor(private stateDir: string,private admit:StorageAdmission=request=>reserveStorageWrite(stateDir,request)) {}

  async execute(tool: string, args: any, signal: AbortSignal, source?: Source, progress?: (value:any)=>void): Promise<{ document?: DocumentContent; bytes?: Buffer; rendered?: RenderedDocument; workbook?: OfficeWorkbook }> {
    signal.throwIfAborted();
    if (!['read_file', 'search_file'].includes(tool)) requireDocumentTools();
    const key = source && ["read_file", "search_file", "ocr_file"].includes(tool) ? JSON.stringify([tool === "ocr_file" ? "ocr" : "extract", args.language || "chi_sim", extname(source.name).toLowerCase(), createHash("sha256").update(source.bytes).digest("hex")]) : undefined;
    if (key && this.cache.has(key)) {
      const document = this.cache.get(key)!;
      this.cache.delete(key); this.cache.set(key, document);
      return { document };
    }
    // Parse the exact bytes that passed the grant check. The snapshot stays on
    // this device; extensions come from the validated filename, never a path.
    let temporary: string | undefined;
    let reservation:Awaited<ReturnType<StorageAdmission>>|undefined;
    let workerReclaimed=true;
    let succeeded=false;
    const resources=new StorageResourceUse({writer:'host'});
    signal=AbortSignal.any([signal,resources.signal]);
    try {
      const ocrRuntime=tool==='ocr_file'?await prepareBuiltinCapability('ocr',{signal,progress,cache:capabilityCache(this.stateDir),use:resources}):undefined;
      const needsDocuments=tool!=='inspect_office'&&(tool!=='ocr_file'||/\.pdf$/i.test(source?.name||''))&&
        (!['read_file','search_file'].includes(tool)||/\.(pdf|docx|xlsx|pptx)$/i.test(source?.name||''));
      const builtinRuntimes=needsDocuments?{documents:await prepareBuiltinCapability('documents',{signal,progress,cache:capabilityCache(this.stateDir),use:resources})}:{};
      let path: string | undefined;
      if (source) {
        reservation=await this.admit({bytes:source.bytes.length,files:1,signal});
        signal=AbortSignal.any([signal,reservation.signal]);signal.throwIfAborted();
        const parent = join(this.stateDir, "document-inputs"); await mkdir(parent, { recursive: true });
        temporary = await mkdtemp(join(parent, "job-"));
        path = join(temporary, "source" + extname(source.name).toLowerCase());
        await writeFile(path, source.bytes, { flag: "wx", mode: 0o600,signal });
        await reservation.check();
      }
      signal.throwIfAborted();
      const result: any = await new Promise((resolve, reject) => {
        const worker = new Worker(new URL("./document-worker.mjs", import.meta.url), {
          workerData: { tool, args, path, name: source?.name, ocrRuntime,builtinRuntimes,
            sourceMode: new URL(import.meta.url).pathname.endsWith('.ts') }, execArgv: [],
          resourceLimits: { maxOldGenerationSizeMb: 384, maxYoungGenerationSizeMb: 32 },
        });
        workerReclaimed=false;
        let finished = false;
        const finish = (error?: Error, result?: any) => {
          if (finished) return;
          finished = true; clearTimeout(timer); signal.removeEventListener("abort", abort);
          // Await thread termination before releasing the device queue or its
          // snapshot. Cancelled work must not continue behind the next tool.
          void worker.terminate().then(() => {workerReclaimed=true;error ? reject(error) : resolve(result);}, reject);
        };
        const abort = () => finish(signal.reason instanceof Error?signal.reason:Error("本机文档处理已取消"));
        const timer = setTimeout(() => finish(Error("本机文档处理超时，请拆分文件后重试")), tool === "ocr_file" ? 100000 : 30000);
        signal.addEventListener("abort", abort, { once: true });
        worker.once("message", message => finish(message.error ? Error(message.error) : undefined, message.result));
        worker.once("error", () => finish(Error("本机文档工作线程失败或超出资源限制")));
        worker.once("exit", () => { if (!finished) finish(Error("本机文档处理被中断")); });
        if (signal.aborted) abort();
      });
      signal.throwIfAborted();
      if (key && result.document) {
        this.cache.set(key, result.document);
        let characters = [...this.cache.values()].reduce((size, doc) => size + doc.content.length, 0);
        while (this.cache.size > 16 || characters > 2_000_000) {
          const oldest = this.cache.keys().next().value!;
          characters -= this.cache.get(oldest)!.content.length; this.cache.delete(oldest);
        }
      }
      succeeded=true;return result.bytes ? { bytes: Buffer.from(result.bytes) } : result;
    } catch(error){throw storageWriteError(error);}
    finally {
      let cleaned=false;
      try { if (workerReclaimed){if (temporary) await rm(temporary, { recursive: true, force: true }); cleaned=true;} }
      finally {
        try {if(reservation){if(cleaned&&workerReclaimed)await reservation.finish({actualBytes:0,actualFiles:0,outcome:succeeded?'completed':signal.aborted?'cancelled':'failed'});else await reservation.abandon();}}
        finally {await resources.close({reclaimed:workerReclaimed});}
      }
    }
  }
}
