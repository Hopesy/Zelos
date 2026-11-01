import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import { Worker } from "node:worker_threads";
import { lstat } from "./guarded-fs.mjs";
import type { DocumentContent } from "./documents.js";
import { requireDocumentTools } from './image-profile.js';
import {prepareBuiltinCapability} from './builtin-capabilities.mjs';
@Injectable()
export class OcrService {
  private workers = new Set<Worker>();
  private preparations = new Set<AbortController>();
  async read(
    path: string,
    name: string,
    language = "chi_sim",
    signal?: AbortSignal,
    preparedRuntime?: string | null,
  ): Promise<DocumentContent> {
    requireDocumentTools();
    if (!/\.(pdf|png|jpe?g)$/i.test(name))
      throw new BadRequestException("OCR 支持 PDF、PNG、JPEG");
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 20 * 1024 * 1024)
      throw new BadRequestException("OCR 文件无效或超过 20 MB");
    if (!["chi_sim", "eng"].includes(language))
      throw new BadRequestException("请选择简体中文或英文识别");
    if (this.workers.size + this.preparations.size >= 1)
      throw new ServiceUnavailableException("已有 OCR 任务运行，请稍后重试");
    signal?.throwIfAborted();
    const preparing=new AbortController();this.preparations.add(preparing);
    let runtime:string|null|undefined,documentRuntime:string|null|undefined;
    try {
      const options={signal:signal?AbortSignal.any([signal,preparing.signal]):preparing.signal};
      runtime=preparedRuntime===undefined ? await prepareBuiltinCapability('ocr',options) : preparedRuntime;
      if(/\.pdf$/i.test(name))documentRuntime=await prepareBuiltinCapability('documents',options);
    }
    finally {this.preparations.delete(preparing);}
    signal?.throwIfAborted();preparing.signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL("./ocr-worker.mjs", import.meta.url), {
        workerData: { path, name, language, runtime,builtinRuntimes:{documents:documentRuntime} },
        execArgv: [],
        resourceLimits: {
          maxOldGenerationSizeMb: 256,
          maxYoungGenerationSizeMb: 32,
        },
      });
      this.workers.add(worker);
      let complete = false;
      const finish = (error?: Error, value?: DocumentContent) => {
        if (complete) return;
        complete = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        void worker.terminate().finally(() => {
          this.workers.delete(worker);
          error ? reject(error) : resolve(value!);
        });
      };
      const abort = () => finish(new BadRequestException("OCR 已取消"));
      const timer = setTimeout(
        () => finish(new BadRequestException("OCR 超过 90 秒，请减少页数")),
        90000,
      );
      signal?.addEventListener("abort", abort, { once: true });
      worker.once("message", (data) =>
        finish(
          data.error ? new BadRequestException(data.error) : undefined,
          data.result,
        ),
      );
      worker.once("error", () =>
        finish(new BadRequestException("OCR 处理失败或超出资源限制")),
      );
      worker.once("exit", () => {
        if (!complete) finish(new BadRequestException("OCR 已中断"));
      });
    });
  }
  async onApplicationShutdown() {
    for(const controller of this.preparations)controller.abort();
    await Promise.all([...this.workers].map((worker) => worker.terminate()));
  }
}
