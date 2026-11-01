import { storage } from './storage.js';
import { BadRequestException, Controller, Get, Inject, Injectable, Param, Query, Req, Res, ServiceUnavailableException } from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile } from "./guarded-fs.mjs";
import { extname, join } from "node:path";
import { z } from "zod";
import { Public, type Request } from "./auth.js";
import { Config } from "./config.js";
import { FilesService } from "./files.js";
import { ArtifactShares } from "./artifacts.js";
import { DeviceExecution } from "./device-execution.js";
import { LocalDocuments } from "./executor/documents.js";
import { LocalOffice } from "./executor/office.js";
import { SandboxService } from "./sandbox.js";
import { officePage, officePreviewExtension, officePreviewError, renderOfficePage, type OfficePage } from "./office-preview-format.js";
import { workbookSchema, type OfficeWorkbook } from './office-workbook.js';
import { requireDocumentTools } from './image-profile.js';

@Injectable()
export class OfficePreviews {
  private documents: LocalDocuments;
  private office: LocalOffice;
  private active = new Set<AbortController>();
  private cache = new Map<string, { value: OfficePage; expires: number }>();
  private documentsCache = new Map<string, { value: Buffer | OfficeWorkbook; size:number; expires:number }>();
  constructor(@Inject(Config) config: Config, @Inject(FilesService) private files: FilesService, @Inject(ArtifactShares) private shares: ArtifactShares, @Inject(DeviceExecution) private devices: DeviceExecution, @Inject(SandboxService) private sandbox: SandboxService) {
    const state = storage.servicePath(config.dataDir,'office-previews');
    this.documents = new LocalDocuments(state);
    this.office = new LocalOffice(state, this.documents, process.env.ZELOS_OFFICE_ROOT);
  }
  async render(input: { owner: string; id: string } | { token: string }, page: number, signal: AbortSignal) {
    const get = () => "token" in input ? this.shares.resolve(input.token) : this.files.get(input.owner, input.id);
    const file = await get();
    if (!file.device_id) requireDocumentTools();
    if (!officePreviewExtension(file.name) || Number(file.size) > 20 * 1024 * 1024) throw new BadRequestException("仅支持 20 MiB 以内的 DOCX/XLSX/PPTX/ODT/ODS/ODP 版式预览");
    if (this.active.size >= 4) throw new ServiceUnavailableException("文档预览正忙，请稍后重试");
    const controller = new AbortController(), abort = () => controller.abort();
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    this.active.add(controller);
    try {
      controller.signal.throwIfAborted();
      let result: OfficePage;
      if (file.device_id) {
        const raw = await this.devices.call(file.owner_id, { id: randomUUID(), taskId: file.task_id || file.id, runId: "office-preview", workspaceId: file.execution_workspace_id, tool: "office_preview", args: { path: file.relative_path, hash: file.content_hash, page }, deadline: Date.now() + 120000 }, controller.signal);
        if (typeof raw?.image !== "string" || raw.image.length > 17 * 1024 * 1024 || raw.contentHash !== file.content_hash || raw.page !== page) throw Error("本机文档预览版本校验失败");
        result = officePage(page, raw.totalPages, Buffer.from(raw.image, "base64"), raw.contentHash);
        // Revocation during conversion also invalidates the result.
        const target = await this.devices.target(file.owner_id, file.execution_workspace_id);
        if (target.device_id !== file.device_id) throw Error("本机目录绑定已变化，请重新打开成果");
      } else {
        const info = await lstat(file.path);
        if (!info.isFile() || info.isSymbolicLink() || info.size > 20 * 1024 * 1024) throw Error("文档文件无效或过大");
        const bytes = await readFile(file.path), hash = createHash("sha256").update(bytes).digest("hex");
        if (bytes.length !== Number(file.size) || (file.content_hash && hash !== file.content_hash)) throw Error("文档版本校验失败，请重新打开文件");
        const key = JSON.stringify(["token" in input ? "share" : "file", file.id, hash, extname(file.name).toLowerCase(), page]);
        for (const [id, entry] of this.cache) if (entry.expires <= Date.now()) this.cache.delete(id);
        const cached = this.cache.get(key);
        if (cached) result = cached.value;
        else {
          const source = { bytes, name: file.name };
          if (process.env.NODE_ENV === "desktop" || process.env.ZELOS_OFFICE_ROOT) result = await renderOfficePage(this.office, this.documents, source, page, controller.signal, `preview:${file.id}`);
          else {
            // Cloud deployments keep the existing network-isolated runtime.
            // Validate the archive before passing it to the document engine.
            await this.documents.execute("inspect_office", {}, controller.signal, source);
            const name = "source" + extname(file.name).toLowerCase();
            const output = await this.sandbox.run({ kind: "review", path: name, outputDir: "pages", pages: [page], files: [{ name, data: bytes.toString("base64") }] }, controller.signal);
            const image = output.files.find(item => item.name === `pages/page-${page}.png`);
            if (!image || image.data.length > 17 * 1024 * 1024) throw Error("文档引擎未返回页面");
            result = officePage(page, output.result.totalPages, Buffer.from(image.data, "base64"), hash);
          }
          this.cache.set(key, { value: result, expires: Date.now() + 10 * 60_000 });
          let size = [...this.cache.values()].reduce((sum, entry) => sum + entry.value.image.length, 0);
          while (this.cache.size > 40 || size > 64 * 1024 * 1024) { const first = this.cache.keys().next().value!; size -= this.cache.get(first)!.value.image.length; this.cache.delete(first); }
        }
      }
      await get(); // Recheck membership, deletion or public-share revocation.
      controller.signal.throwIfAborted();
      return { ...result, renderer: file.device_id ? "device" : "service", notice: "LibreOffice 版式预览，字体和分页可能与 Microsoft Office 不同。" };
    } catch (error: any) {
      if (error?.getStatus) throw error;
      throw new BadRequestException(controller.signal.aborted ? "文档预览已取消或超时" : officePreviewError(error));
    } finally { signal.removeEventListener("abort", abort); this.active.delete(controller); }
  }
  async document(input: { owner:string; id:string } | { token:string }, mode:'pdf'|'workbook', signal:AbortSignal):Promise<Buffer|OfficeWorkbook> {
    const get=()=> 'token' in input ? this.shares.resolve(input.token) : this.files.get(input.owner,input.id);
    const file=await get();
    if (!file.device_id) requireDocumentTools();
    if(!officePreviewExtension(file.name)||Number(file.size)>20*1024*1024)throw new BadRequestException('仅支持 20 MiB 以内的 Office 文档预览');
    if(mode==='workbook'&&!/\.xlsx$/i.test(file.name))throw new BadRequestException('表格视图目前支持 XLSX 文件');
    if(this.active.size>=4)throw new ServiceUnavailableException('文档预览正忙，请稍后重试');
    const controller=new AbortController(),abort=()=>controller.abort();
    signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();this.active.add(controller);
    try {
      controller.signal.throwIfAborted();
      let value:Buffer|OfficeWorkbook;
      if(file.device_id) {
        const raw=await this.devices.call(file.owner_id,{id:randomUUID(),taskId:file.task_id||file.id,runId:'office-preview',workspaceId:file.execution_workspace_id,tool:'office_preview',args:{path:file.relative_path,hash:file.content_hash,mode},deadline:Date.now()+120000},controller.signal);
        if(raw?.contentHash!==file.content_hash)throw Error('本机文档预览版本校验失败');
        if(mode==='pdf') {
          if(typeof raw.pdf!=='string'||raw.pdf.length>28*1024*1024)throw Error('本机未返回有效 PDF，请更新桌面执行器后重试');
          value=Buffer.from(raw.pdf,'base64');
        } else {
          if(!raw.workbook||Buffer.byteLength(JSON.stringify(raw.workbook))>12*1024*1024)throw Error('本机未返回有效表格，请更新桌面执行器后重试');
          value=workbookSchema.parse(raw.workbook);
        }
        const target=await this.devices.target(file.owner_id,file.execution_workspace_id);
        if(target.device_id!==file.device_id)throw Error('本机目录绑定已变化，请重新打开成果');
      } else {
        const info=await lstat(file.path);
        if(!info.isFile()||info.isSymbolicLink()||info.size>20*1024*1024)throw Error('文档文件无效或过大');
        const bytes=await readFile(file.path),hash=createHash('sha256').update(bytes).digest('hex');
        if(bytes.length!==Number(file.size)||file.content_hash&&hash!==file.content_hash)throw Error('文档版本校验失败，请重新打开文件');
        const key=JSON.stringify(['token' in input?'share':'file',file.id,hash,extname(file.name),mode]);
        for(const [id,entry] of this.documentsCache)if(entry.expires<=Date.now())this.documentsCache.delete(id);
        const cached=this.documentsCache.get(key);
        if(cached)value=cached.value;
        else {
          const source={bytes,name:file.name};
          if(mode==='workbook') {
            const output=await this.documents.execute('preview_spreadsheet',{},controller.signal,source);
            value=workbookSchema.parse(output.workbook);
          } else if(process.env.NODE_ENV==='desktop'||process.env.ZELOS_OFFICE_ROOT) value=await this.office.convert(source,'pdf',controller.signal,`preview:${file.id}`);
          else {
            await this.documents.execute('inspect_office',{},controller.signal,source);
            const output=await this.sandbox.run({kind:'convert',path:'source'+extname(file.name).toLowerCase(),format:'pdf',files:[{name:'source'+extname(file.name).toLowerCase(),data:bytes.toString('base64')}]},controller.signal);
            const pdf=output.files.find(item=>item.name==='source.pdf');
            if(!pdf||pdf.data.length>28*1024*1024)throw Error('文档引擎没有返回有效 PDF');
            value=Buffer.from(pdf.data,'base64');
          }
          if(mode==='pdf')this.validatePdf(value);
          controller.signal.throwIfAborted();
          const size=Buffer.isBuffer(value)?value.length:Buffer.byteLength(JSON.stringify(value));
          this.documentsCache.set(key,{value,size,expires:Date.now()+10*60_000});
          let total=[...this.documentsCache.values()].reduce((sum,item)=>sum+item.size,0);
          while(this.documentsCache.size>8||total>64*1024*1024){const first=this.documentsCache.keys().next().value!;total-=this.documentsCache.get(first)!.size;this.documentsCache.delete(first);}
        }
      }
      if(mode==='pdf')this.validatePdf(value);
      await get();controller.signal.throwIfAborted();return value;
    } catch(error:any) {
      if(error?.getStatus)throw error;
      throw new BadRequestException(controller.signal.aborted?'文档预览已取消或超时':officePreviewError(error));
    } finally {signal.removeEventListener('abort',abort);this.active.delete(controller);}
  }
  private validatePdf(value:Buffer|OfficeWorkbook) {
    if(!Buffer.isBuffer(value)||value.length>20*1024*1024||value.subarray(0,5).toString()!=='%PDF-')throw Error('转换结果不是有效 PDF 或超过 20 MiB');
  }
  onModuleDestroy() { for (const controller of this.active) controller.abort(); this.cache.clear(); this.documentsCache.clear(); }
}

@Controller("api")
export class OfficePreviewsController {
  constructor(@Inject(OfficePreviews) private previews: OfficePreviews) {}
  private async page(input: { owner: string; id: string } | { token: string }, raw: unknown, reply: FastifyReply) {
    const parsed = z.coerce.number().int().min(1).max(200).safeParse(raw ?? 1);
    if (!parsed.success) throw new BadRequestException("预览页码必须在 1–200 之间");
    reply.header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer");
    const controller = new AbortController(), closed = () => { if (!reply.raw.writableEnded) controller.abort(); };
    reply.raw.once("close", closed);
    const timer = setTimeout(() => controller.abort(), 120000);
    try { return await this.previews.render(input, parsed.data, controller.signal); }
    finally { clearTimeout(timer); reply.raw.off("close", closed); }
  }
  @Get("files/:id/layout") file(@Req() req: Request, @Param("id") id: string, @Query("page") page: unknown, @Res({ passthrough: true }) reply: FastifyReply) { return this.page({ owner: req.user.id, id }, page, reply); }
  @Public() @Get("shared/:token/layout") share(@Param("token") token: string, @Query("page") page: unknown, @Res({ passthrough: true }) reply: FastifyReply) { return this.page({ token }, page, reply); }
  private async document(input:{owner:string;id:string}|{token:string},mode:'pdf'|'workbook',reply:FastifyReply) {
    reply.header('Cache-Control','no-store').header('Referrer-Policy','no-referrer').header('X-Content-Type-Options','nosniff');
    const controller=new AbortController(),closed=()=>{if(!reply.raw.writableEnded)controller.abort();};
    reply.raw.once('close',closed);const timer=setTimeout(()=>controller.abort(),120000);
    try {
      const result=await this.previews.document(input,mode,controller.signal);
      if(mode==='pdf')reply.type('application/pdf').header('Content-Disposition','inline; filename="preview.pdf"');
      return result;
    } finally {clearTimeout(timer);reply.raw.off('close',closed);}
  }
  @Get('files/:id/preview-pdf') pdf(@Req() req:Request,@Param('id') id:string,@Res({passthrough:true}) reply:FastifyReply){return this.document({owner:req.user.id,id},'pdf',reply);}
  @Public() @Get('shared/:token/preview-pdf') sharedPdf(@Param('token') token:string,@Res({passthrough:true}) reply:FastifyReply){return this.document({token},'pdf',reply);}
  @Get('files/:id/workbook') workbook(@Req() req:Request,@Param('id') id:string,@Res({passthrough:true}) reply:FastifyReply){return this.document({owner:req.user.id,id},'workbook',reply);}
  @Public() @Get('shared/:token/workbook') sharedWorkbook(@Param('token') token:string,@Res({passthrough:true}) reply:FastifyReply){return this.document({token},'workbook',reply);}
}
