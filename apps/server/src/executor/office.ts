import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import type { LocalDocuments } from "./documents.js";
import {ProcessStorage} from '../storage-process.mjs';

type ProcessScope={taskId?:string;workspaceId?:string;project?:string};

const families: Record<string, string> = { docx: "writer", odt: "writer", xlsx: "calc", ods: "calc", pptx: "impress", odp: "impress" };
const filters: Record<string, string> = { docx: "Office Open XML Text", xlsx: "Calc MS Excel 2007 XML", pptx: "Impress MS PowerPoint 2007 XML" };
const profile = `<?xml version="1.0" encoding="UTF-8"?><oor:items xmlns:oor="http://openoffice.org/2001/registry">
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop><prop oor:name="DisableActiveContent" oor:op="fuse"><value>true</value></prop><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item>
<item oor:path="/org.openoffice.Office.Calc/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>1</value></prop></item>
<item oor:path="/org.openoffice.Office.Writer/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>2</value></prop></item>
</oor:items>`;

export async function findOffice(officeRoot?: string) {
  const executable = process.platform === "win32" ? "soffice.com" : "soffice";
  const candidates = [officeRoot && join(officeRoot, "program", executable),
    ...(process.platform === "win32" ? [join(process.env.ProgramFiles || "C:/Program Files", "LibreOffice/program/soffice.com")] : ["/usr/bin/soffice", "/Applications/LibreOffice.app/Contents/MacOS/soffice"]),
  ].filter((path): path is string => !!path);
  for (const path of candidates) if (await stat(path).then(value => value.isFile()).catch(() => false)) return path;
  return null;
}

export class LocalOffice {
  private cache = new Map<string, Buffer>();
  private processes:ProcessStorage;
  constructor(private stateDir: string, private documents: LocalDocuments, private officeRoot?: string,processes?:ProcessStorage) {this.processes=processes||new ProcessStorage(stateDir);}
  async convert(source: { bytes: Buffer; name: string }, format: string, signal: AbortSignal, scope = "", processScope:ProcessScope={}) {
    signal.throwIfAborted();
    const extension = extname(source.name).slice(1).toLowerCase(), family = families[extension];
    if (!family || (format !== "pdf" && (!filters[format] || families[format] !== family))) throw Error("不支持跨类型转换；文字文档、表格和演示文稿只能转成同类 Office 格式或 PDF");
    const executable = await findOffice(this.officeRoot);
    if (!executable) throw Error("本机 Office 文档引擎尚未安装。请打开桌面版「设置 → 通用 → 本机文档引擎」下载安装后重试；PDF 渲染无需安装。");
    const engineStat = await stat(executable), key = JSON.stringify([scope, executable, engineStat.mtimeMs, extension, format, createHash("sha256").update(source.bytes).digest("hex")]);
    const cached = this.cache.get(key); if (cached) { signal.throwIfAborted(); this.cache.delete(key); this.cache.set(key, cached); return cached; }
    await this.documents.execute("inspect_office", {}, signal, source);
    const parent = join(this.stateDir, "office-jobs"); await mkdir(parent, { recursive: true });
    const budget=process.platform==='win32'?await this.processes.prepare({...processScope,category:'office'}):undefined;
    const temp = budget?.privateRoot||await mkdtemp(join(parent, "job-"));
    signal=budget?AbortSignal.any([signal,budget.signal]):signal;
    try {
      const input = join(temp, "source." + extension), output = join(temp, "output"), user = join(temp, "profile");
      await mkdir(output); await mkdir(join(user, "user"), { recursive: true });
      await writeFile(join(user, "user", "registrymodifications.xcu"), profile);
      await writeFile(input, source.bytes);
      await budget?.check();
      signal.throwIfAborted();
      const filter = format === "pdf" ? `${family}_pdf_Export` : filters[format];
      const diagnostic=await runOffice(executable, [`-env:UserInstallation=${pathToFileURL(user).href}`, "--headless", "--nologo", "--nodefault", "--norestore", "--convert-to", `${format}:${filter}`, "--outdir", output, input], signal,90_000,budget);
      await budget?.check();
      signal.throwIfAborted();
      const resultPath = join(output, "source." + format), info = await stat(resultPath).catch(() => null);
      if (!info?.isFile() || !info.size || info.size > 20 * 1024 * 1024) throw Error("文档转换未生成有效文件，文件可能已损坏、加密或输出超过 20 MiB"+(diagnostic?'：'+diagnostic.slice(-800):''));
      const bytes = await readFile(resultPath);
      if (format === "pdf" ? bytes.subarray(0, 4).toString() !== "%PDF" : bytes.subarray(0, 2).toString() !== "PK") throw Error("转换输出格式无效");
      this.cache.set(key, bytes);
      let size = [...this.cache.values()].reduce((total, bytes) => total + bytes.length, 0);
      while (this.cache.size > 4 || size > 40 * 1024 * 1024) { const first = this.cache.keys().next().value!; size -= this.cache.get(first)!.length; this.cache.delete(first); }
      return bytes;
    } finally { if(budget)await budget.finish();else await rm(temp, { recursive: true, force: true }); }
  }
}

// A unique profile makes this our own process tree, never a user's open Office.
export async function runOffice(executable: string, args: string[], signal: AbortSignal, timeout = 90_000,budget?:Awaited<ReturnType<ProcessStorage['prepare']>>) {
  signal.throwIfAborted();
  if(budget){
    const controller=new AbortController(),active=AbortSignal.any([signal,controller.signal]);let diagnostic='';
    const timer=setTimeout(()=>controller.abort(Error('本机文档转换超时，请拆分文档后重试')),timeout);timer.unref();
    const capture=(bytes:Buffer)=>{diagnostic=(diagnostic+bytes.toString()).slice(-3000);};
    try{
      const owner=await budget.launch({program:executable,args,cwd:dirname(executable),signal:active,onData:capture,onErrorData:capture});
      const code=await owner.primaryExited;await owner.exited;active.throwIfAborted();
      if(code!==0)throw Error('文档引擎失败：'+diagnostic.slice(-800));
      return diagnostic;
    }finally{clearTimeout(timer);await budget.stop();}
  }
  await new Promise<void>((resolve, reject) => {
    const child = spawn(executable, args, { cwd: dirname(executable), windowsHide: true, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" });
    let stopped = "", diagnostic = "", killing: Promise<void> | undefined;
    const stop = (message: string) => {
      if (stopped) return; stopped = message;
      if (!child.pid) return;
      if (process.platform === "win32") killing = new Promise(done => {
        const kill = spawn(join(process.env.SystemRoot || "C:/Windows", "System32/taskkill.exe"), ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
        kill.once("error", () => { child.kill(); done(); }); kill.once("close", () => done());
      });
      else { try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill(); } }
    };
    const abort = () => stop("本机文档转换已取消");
    const timer = setTimeout(() => stop("本机文档转换超时，请拆分文档后重试"), timeout);
    signal.addEventListener("abort", abort, { once: true });
    child.stdout.on("data", chunk => { diagnostic = (diagnostic + chunk).slice(-3000); });
    child.stderr.on("data", chunk => { diagnostic = (diagnostic + chunk).slice(-3000); });
    child.once("error", error => { clearTimeout(timer); signal.removeEventListener("abort", abort); reject(Error("无法启动本机文档引擎：" + error.message)); });
    child.once("close", async code => {
      clearTimeout(timer); signal.removeEventListener("abort", abort); await killing;
      if (stopped) reject(Error(stopped)); else if (code !== 0) reject(Error("文档引擎失败：" + diagnostic.slice(-800))); else resolve();
    });
    if (signal.aborted) abort();
  });
}
