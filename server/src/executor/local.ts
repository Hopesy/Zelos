import { access, lstat, mkdir, open, readFile, readdir, realpath, rename, writeFile } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Check } from "typebox/value";
import { createReadToolDefinition, createWriteToolDefinition, createEditToolDefinition, createBashToolDefinition, createPowerShellToolDefinition, createGrepToolDefinition, createFindToolDefinition, createLsToolDefinition, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { DeviceCall } from "../device-execution.js";
import { windowsGlob } from "./find.js";
import { LocalDocuments } from "./documents.js";
import { LocalSkills } from "./skills.js";
import { LocalOffice, findOffice } from "./office.js";
import { localDocumentTools, localDocumentFormats } from "../local-document-tools.js";
import { documentSlice, searchDocument } from "../documents.js";
import { bufferSnapshot, fileDifference } from "../agent-observation.js";
import { LocalSnapshots } from "./snapshots.js";

// Pin this helper to the same installed SDK as the tools: drive/file URL/@/Unicode
// path semantics must be resolved on the execution OS, never on the cloud server.
const sdkDist = dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent")));
const { resolveToCwd } = await import(pathToFileURL(join(sdkDist, "core/tools/path-utils.js")).href);
const { detectSupportedImageMimeTypeFromFile } = await import(pathToFileURL(join(sdkDist, "utils/mime.js")).href);
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const text = (value: unknown) => ({ content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }], details: {} });
export type LocalGrant = { id: string; root: string; name: string };
type Approval = (call: DeviceCall, grant: LocalGrant, signal: AbortSignal) => Promise<boolean>;
type Receipt = { digest: string; status: string; result?: any; error?: { message: string; code: string } };

/** Dedicated desktop process: no model, account session or provider credentials. */
export class LocalExecutor {
  private active = new Map<string, { digest: string; controller: AbortController; result: Promise<Receipt> }>();
  private queues = new Map<string, Promise<unknown>>();
  private versions = new Map<string, string>();
  private grants = new Map<string, LocalGrant>();
  private documents: LocalDocuments;
  private skills: LocalSkills;
  private office: LocalOffice;
  constructor(readonly stateDir: string, grants: LocalGrant[], private approve: Approval, private options: { officeRoot?: string } = {}) { this.setGrants(grants); this.documents = new LocalDocuments(stateDir); this.skills = new LocalSkills(stateDir); this.office = new LocalOffice(stateDir, this.documents, options.officeRoot); }
  setGrants(grants: LocalGrant[]) {
    if ([...this.grants.keys()].some(id => !grants.some(grant => grant.id === id))) this.cancelAll();
    this.grants = new Map(grants.map(grant => [grant.id, grant]));
  }
  cancel(id: string) { this.active.get(id)?.controller.abort(); }
  cancelAll() { for (const item of this.active.values()) item.controller.abort(); }
  async execute(call: DeviceCall, update: (result: any) => void = () => {}): Promise<Receipt> {
    if (call.version !== 1 || !/^[a-f0-9-]{16,80}$/i.test(call.id) || !/^[a-f0-9-]{16,80}$/i.test(call.taskId) || !Number.isFinite(call.deadline)) throw Error("Invalid execution envelope");
    const signature = sha(JSON.stringify([call.taskId, call.runId, call.workspaceId, call.tool, call.args]));
    const running = this.active.get(call.id);
    if (running) {
      if (running.digest !== signature) throw Error("调用标识与参数冲突");
      return running.result;
    }
    const controller = new AbortController();
    const pending = (this.queues.get("device") || Promise.resolve()).catch(() => {}).then(async (): Promise<Receipt> => {
      const directory = join(this.stateDir, "receipts");
      await mkdir(directory, { recursive: true });
      const file = join(directory, call.id + ".json");
      const previous: Receipt | undefined = await readFile(file, "utf8").then(JSON.parse).catch((error: any) => { if (error.code !== "ENOENT") throw error; });
      if (previous) {
        if (previous.digest !== signature) throw Error("调用标识与持久化参数冲突");
        if (previous.status !== "started") return previous;
        return { digest: signature, status: "failed", error: { code: "EXECUTION_UNCERTAIN", message: "上次本机执行已开始但没有完成回执，禁止自动重放；请先核对文件和命令结果" } };
      }
      const persist = async (value: Receipt) => {
        const temp = file + "." + randomUUID() + ".tmp";
        const handle = await open(temp, "wx", 0o600);
        try { await handle.writeFile(JSON.stringify(value)); await handle.sync(); } finally { await handle.close(); }
        await rename(temp, file);
      };
      const timer = setTimeout(() => controller.abort(), Math.max(1, Math.min(call.deadline - Date.now(), 10 * 60_000)));
      let effectStarted = false;
      try {
        if (Date.now() >= call.deadline) controller.abort();
        controller.signal.throwIfAborted();
        const grant = this.grants.get(call.workspaceId);
        if (!grant) throw Error("此工作空间尚未在本机授权或授权已撤销");
        await persist({ digest: signature, status: "started" });
        const result = await this.invoke(call, grant, controller.signal, update, () => { effectStarted = true; });
        const completed: Receipt = { digest: signature, status: "completed", result };
        await persist(completed);
        return completed;
      } catch (error: any) {
        const failed: Receipt = { digest: signature, status: "failed", error: { code: effectStarted || controller.signal.aborted || error.code === "EXECUTION_UNCERTAIN" ? "EXECUTION_UNCERTAIN" : "TOOL_ERROR", message: error.message || String(error) } };
        await persist(failed);
        return failed;
      } finally { clearTimeout(timer); }
    });
    this.active.set(call.id, { digest: signature, controller, result: pending });
    this.queues.set("device", pending);
    try { return await pending; } finally {
      this.active.delete(call.id);
      if (this.queues.get("device") === pending) this.queues.delete("device");
    }
  }
  async path(grant: LocalGrant, input: string, write = false) {
    const root = await realpath(grant.root), path = resolveToCwd(input, root);
    if (root.toLowerCase() !== resolve(grant.root).toLowerCase()) throw Error("授权目录位置已变化，请重新选择目录");
    const rel = relative(root, path);
    if (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel) || rel.includes(":")) throw Error("文件路径超出本机授权目录");
    let current = root;
    for (const part of rel.split(sep).filter(Boolean)) {
      if (process.platform === "win32" && (/[. ]$/.test(part) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part))) throw Error("不支持该 Windows 文件路径");
      current = join(current, part);
      try {
        const info = await lstat(current);
        if (info.isSymbolicLink()) throw Error("本机文件工具不跟随符号链接或目录联接");
      } catch (error: any) { if (write && error.code === "ENOENT") continue; throw error; }
    }
    return path;
  }
  private async invoke(call: DeviceCall, grant: LocalGrant, signal: AbortSignal, update: (value: any) => void, markEffect: () => void) {
    const root = await realpath(grant.root), args = { ...call.args };
    if (call.tool === "workspace_info") return { cwd: root, platform: process.platform, office: !!await findOffice(this.options.officeRoot), pdfRendering: true };
    const guard = (path: string, write = false) => this.path(grant, path, write);
    if (call.tool === "install_skill") return this.skills.install(call, guard, signal);
    await this.skills.verifyRun(call, guard, signal);
    const logRoot = join(this.stateDir, "logs", call.taskId);
    const readPath = async (input: string) => {
      const candidate = resolveToCwd(input, root);
      if (call.tool === "read" && dirname(candidate) === logRoot && /^pi-(bash|powershell)-[\w-]+\.log$/.test(basename(candidate))) {
        return this.path({ ...grant, root: logRoot }, candidate);
      }
      return this.path(grant, input);
    };
    const versionKey = (path: string) => JSON.stringify([call.taskId, path]);
    const bytes = async (path: string) => {
      const target = await readPath(path);
      const info = await lstat(target);
      if (!info.isFile() || info.size > 128 * 1024 * 1024) throw Error("只能读取 128 MB 以内的普通文件");
      return readFile(target);
    };
    const guardedRead = async (path: string) => { const result = await bytes(path); this.versions.set(versionKey(path), sha(result)); return result; };
    const snapshots = new LocalSnapshots(this.stateDir);
    const localChanges: NonNullable<ReturnType<typeof fileDifference>>[] = [];
    const relativePath = (path: string) => relative(root, path).replaceAll("\\", "/");
    const guardedWrite = async (path: string, content: string | Buffer) => {
      signal.throwIfAborted();
      const target = await this.path(grant, path, true);
      let before: ReturnType<typeof bufferSnapshot> = { exists: false, bytes: 0, text: "" };
      try {
        const existing = await bytes(target), previous = this.versions.get(versionKey(target));
        if (!previous || previous !== sha(existing)) throw Error("文件尚未读取或已被其他程序修改，请重新 read 后再修改");
        before = bufferSnapshot(existing);
      } catch (error: any) { if (error.code !== "ENOENT") throw error; }
      const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
      // Persist intended bytes before modifying the working copy. A disk failure
      // cannot leave a successfully registered revision without its snapshot.
      await snapshots.put(grant.id, root, relativePath(target), buffer);
      signal.throwIfAborted();
      markEffect();
      try { await writeFile(target, buffer); }
      catch (cause) { throw Object.assign(Error("本机写入未确认完成，请先核对文件再继续", { cause }), { code: "EXECUTION_UNCERTAIN" }); }
      this.versions.set(versionKey(target), sha(content));
      const change = fileDifference(relativePath(target), before, bufferSnapshot(buffer));
      if (change) localChanges.push(change);
    };
    const inspect = async (input: string, capture = true) => {
      const path = await this.path(grant, input), buffer = await bytes(path);
      if (capture) await snapshots.put(grant.id, root, relativePath(path), buffer);
      return { path: relativePath(path), name: basename(path), size: buffer.length, hash: sha(buffer) };
    };
    if (["stat_file", "snapshot_file", "export_file"].includes(call.tool)) {
      if (typeof args.path !== "string") throw Error("缺少文件路径");
      if (call.tool === "export_file" && args.hash) {
        const path = await this.path(grant, args.path, true);
        const buffer = await snapshots.get(grant.id, root, relativePath(path), args.hash);
        if (buffer) return { path: relativePath(path), name: basename(path), size: buffer.length, hash: args.hash, base64: buffer.toString("base64") };
      }
      // stat_file deliberately verifies the CURRENT file for finish_task.
      const info = await inspect(args.path, call.tool === "snapshot_file");
      if (args.hash && args.hash !== info.hash) throw Error("本机文件版本已变化，请重新登记成果");
      if (call.tool === "export_file") {
        if (info.size > 20 * 1024 * 1024) throw Error("单次成果传输上限为 20 MB");
        const buffer = await bytes(await this.path(grant, args.path));
        if (sha(buffer) !== info.hash) throw Error("文件在读取期间变化，请重试");
        return { ...info, base64: buffer.toString("base64") };
      }
      return info;
    }
    if (["import_file", "stage_file"].includes(call.tool)) {
      if (typeof args.path !== "string" || !args.path.startsWith(".zelos-input/")) throw Error("输入文件路径无效");
      const path = await this.path(grant, args.path, true);
      let buffer: Buffer;
      if (call.tool === "stage_file") {
        if (typeof args.source !== "string") throw Error("缺少源文件路径");
        const source = await this.path(grant, args.source, true);
        buffer = await snapshots.get(grant.id, root, relativePath(source), args.hash) ?? await bytes(source);
      } else buffer = Buffer.from(args.base64 || "", "base64");
      if (buffer.length > 20 * 1024 * 1024 || sha(buffer) !== args.hash) throw Error("输入文件校验失败");
      await mkdir(dirname(path), { recursive: true });
      await this.path(grant, path, true);
      try { await writeFile(path, buffer, { flag: "wx" }); } catch (error: any) { if (error.code !== "EEXIST" || sha(await bytes(path)) !== args.hash) throw error; }
      return text("输入文件已放入 " + args.path);
    }
    if (call.tool === "list_tree") {
      const entries: any[] = []; let visited = 0, truncated = false;
      const walk = async (prefix: string, depth: number) => {
        if (depth > 10 || visited >= 1000) { truncated = true; return; }
        for (const entry of await readdir(await this.path(grant, prefix || "."), { withFileTypes: true })) {
          signal.throwIfAborted();
          if (++visited > 1000) { truncated = true; break; }
          if (entry.isSymbolicLink() || [".git", "node_modules", ".zelos-input"].includes(entry.name)) continue;
          const path = prefix ? prefix + "/" + entry.name : entry.name;
          const info = await lstat(await this.path(grant, path));
          entries.push({ path, name: entry.name, directory: info.isDirectory(), size: info.isDirectory() ? undefined : info.size });
          if (info.isDirectory()) await walk(path, depth + 1);
        }
      };
      await walk("", 0); return { entries, truncated };
    }
    const documentTool = localDocumentTools.find(tool => tool.name === call.tool);
    if (documentTool) {
      if (!Boolean(Check(documentTool.parameters, args))) throw Error("文档工具参数不符合 schema");
      if (["convert_document", "render_artifact"].includes(call.tool)) {
        const sourcePath = await this.path(grant, args.path), info = await lstat(sourcePath);
        if (!info.isFile() || info.size > 20 * 1024 * 1024) throw Error("文档输入超过 20 MiB 或不是普通文件");
        const source = await bytes(sourcePath), sourceHash = sha(source);
        let target: string | undefined;
        if (call.tool === "convert_document") {
          const outputPath: string = await this.path(grant, args.outputPath, true); target = outputPath;
          if (extname(outputPath).toLowerCase() !== "." + args.format) throw Error("输出路径扩展名必须与目标格式一致");
          if (relative(root, outputPath).split(sep)[0]?.toLowerCase() === ".zelos-input" || outputPath.toLowerCase() === sourcePath.toLowerCase()) throw Error("请使用原稿和只读输入目录以外的输出路径");
          try { const current = await bytes(outputPath); if (this.versions.get(versionKey(outputPath)) !== sha(current)) throw Error("输出文件尚未读取或已变化，请先读取目标文件版本"); } catch (error: any) { if (error.code !== "ENOENT") throw error; }
        }
        update(text(call.tool === "render_artifact" ? "正在本机渲染文档页面…" : "正在本机转换文档…"));
        const pdfInput = extname(sourcePath).toLowerCase() === ".pdf";
        const converted = call.tool === "render_artifact" && pdfInput ? source : await this.office.convert({ bytes: source, name: basename(sourcePath) }, call.tool === "render_artifact" ? "pdf" : args.format, signal, `${call.taskId}:${call.runId}`);
        if (sha(await bytes(sourcePath)) !== sourceHash) throw Error("原稿在处理期间发生变化，请重新读取后重试");
        if (target) {
          await mkdir(await this.path(grant, dirname(target), true), { recursive: true });
          await guardedWrite(target, converted);
          return { ...text({ source: args.path, outputPath: args.outputPath, notice: "转换已完成，请用 render_artifact 检查实际排版。" }), localFile: await inspect(target), localChanges };
        }
        const { rendered } = await this.documents.execute("render_pdf", { pages: args.pages }, signal, { bytes: converted, name: "document.pdf" });
        if (!rendered) throw Error("页面渲染没有返回结果");
        if (sha(await bytes(sourcePath)) !== sourceHash) throw Error("原稿在渲染期间发生变化，请重新渲染");
        const outputDir = `.zelos-review/${call.id}`, localFiles = [], images: any[] = [];
        for (const page of rendered.pages) {
          signal.throwIfAborted();
          const path = await this.path(grant, `${outputDir}/page-${String(page.page).padStart(4, "0")}.png`, true), buffer = Buffer.from(page.bytes);
          await mkdir(await this.path(grant, dirname(path), true), { recursive: true });
          await guardedWrite(path, buffer); localFiles.push(await inspect(path));
          if (args.includeImages === true) images.push({ type: "text", text: `第 ${page.page} 页，${page.width}×${page.height}` }, { type: "image", mimeType: "image/png", data: buffer.toString("base64") });
        }
        const review = { source: args.path, sha256: sourceHash, totalPages: rendered.totalPages, renderedPages: rendered.pages.map(page => page.page), passed: true, rendered: true, visualInput: args.includeImages === true,
          notice: `已渲染 ${rendered.pages.length}/${rendered.totalPages} 页。渲染成功不等于排版质量通过；${args.includeImages === true ? "请查看图片核对文字、重叠、裁切和布局。" : "当前模型未开启视觉，只能确认渲染和文件结构，不能声称看过页面。"} Office 排版由 LibreOffice 生成，可能与 Microsoft Office 不同。` };
        return { content: [...text(review).content, ...images], details: {}, review, localFiles, localChanges };
      }
      const format = localDocumentFormats[call.tool];
      const path = await this.path(grant, args.path, !!format);
      if (format) {
        if (extname(path).toLowerCase() !== "." + format) throw Error(`输出路径必须以 .${format} 结尾`);
        if (relative(root, path).split(sep)[0]?.toLowerCase() === ".zelos-input") throw Error("任务输入副本只读，请使用新的输出路径");
        update(text("正在本机生成文档…"));
        const { bytes: buffer } = await this.documents.execute(call.tool, args, signal);
        if (!buffer || buffer.length > 20 * 1024 * 1024) throw Error("文档生成失败或超过 20 MiB");
        signal.throwIfAborted();
        await mkdir(await this.path(grant, dirname(path), true), { recursive: true });
        await guardedWrite(path, buffer);
        return { ...text(`已在本机生成 ${relative(root, path).replaceAll("\\", "/")}，请用 read_file 核验内容。`), localFile: await inspect(path), localChanges };
      }
      const info = await lstat(path);
      if (info.size > 20 * 1024 * 1024) throw Error("文档提取上限为 20 MiB");
      const buffer = await bytes(path), hash = sha(buffer);
      update(text(call.tool === "ocr_file" ? "正在本机识别扫描文字…" : "正在本机提取文档内容…"));
      const { document } = await this.documents.execute(call.tool, args, signal, { bytes: buffer, name: basename(path) });
      if (!document) throw Error("文档提取未返回有效结果");
      signal.throwIfAborted();
      if (sha(await bytes(path)) !== hash) throw Error("文件在提取期间被其他程序修改，请重新读取");
      this.versions.set(versionKey(path), hash);
      const value = call.tool === "search_file" ? searchDocument(document, args.query, args.limit) : documentSlice(document, args.offset, args.length);
      return { ...text(value), details: { source: args.path, contentHash: hash, extracted: true, format: document.format } };
    }
    const fsOptions = { readFile: guardedRead, access: async (path: string) => { await access(await readPath(path)); }, detectImageMimeType: async (path: string) => detectSupportedImageMimeTypeFromFile(await readPath(path)) };
    const tools: ToolDefinition<any, any>[] = [
      createReadToolDefinition(root, { operations: fsOptions }),
      createWriteToolDefinition(root, { operations: { writeFile: guardedWrite, mkdir: async path => { await mkdir(await this.path(grant, path, true), { recursive: true }); } } }),
      createEditToolDefinition(root, { operations: { ...fsOptions, readFile: async path => {
        const buffer = await bytes(path), known = this.versions.get(versionKey(path));
        if (!known || known !== sha(buffer)) throw Error("编辑前需要重新 read：文件尚未读取或版本已变化");
        return buffer;
      }, writeFile: guardedWrite } }),
      createGrepToolDefinition(root), createFindToolDefinition(root, process.platform === "win32" ? { operations: {
        exists: async path => { try { await this.path(grant, path); return true; } catch { return false; } },
        glob: (pattern, path, options) => windowsGlob(pattern, path, options.limit, signal),
      } } : undefined),
      createLsToolDefinition(root, { operations: { exists: async path => { try { await this.path(grant, path); return true; } catch { return false; } }, stat: async path => lstat(await this.path(grant, path)), readdir: async path => readdir(await this.path(grant, path)) } }),
      createBashToolDefinition(root, { exposeSessionEnvironment: false }),
      ...(process.platform === "win32" ? [createPowerShellToolDefinition(root, { exposeSessionEnvironment: false })] : []),
    ];
    const tool = tools.find(tool => tool.name === call.tool);
    if (!tool) throw Error("本机不支持该工具：" + call.tool);
    const prepared: any = (tool.prepareArguments ? await tool.prepareArguments(args as any) : args) ?? args;
    if (!Boolean(Check(tool.parameters, prepared))) throw Error("工具参数不符合 Pi schema");
    // Preserve native schemas; additional host limits explicitly bound resource use.
    for (const key of ["offset", "limit", "context"]) if (prepared[key] !== undefined && (!Number.isInteger(prepared[key]) || prepared[key] < (key === "context" ? 0 : 1))) throw Error(key + " 必须为有效整数");
    if (["bash", "powershell"].includes(call.tool)) {
      if (prepared.command.length > 12000) throw Error("单次命令最多 12000 字符，请拆分后逐条核对执行");
      if (!await this.approve({ ...call, args: prepared }, grant, signal)) throw Error("用户拒绝本次本机命令，不能绕过许可重试");
      signal.throwIfAborted();
      await this.skills.verifyRun(call, guard, signal);
      prepared.timeout = Math.min(prepared.timeout ?? 120, 600);
    } else {
      const path = call.tool === "read" ? await readPath(prepared.path) : await this.path(grant, prepared.path || ".", call.tool === "write");
      prepared.path = path;
      if (["write", "edit"].includes(call.tool) && relative(root, path).split(sep)[0]?.toLowerCase() === ".zelos-input") throw Error("任务输入副本只读");
    }
    // All device calls are serialized. Pi therefore sees a task-scoped temp
    // directory without racing another Shell's environment. Logs remain local.
    const oldTemp = [process.env.TMPDIR, process.env.TEMP, process.env.TMP];
    let result: any;
    try {
      if (["bash", "powershell"].includes(call.tool)) {
        await mkdir(logRoot, { recursive: true });
        process.env.TMPDIR = process.env.TEMP = process.env.TMP = logRoot;
      }
      result = await tool.execute(call.id, prepared, signal, update as any, { cwd: root } as any);
    } finally {
      ["TMPDIR", "TEMP", "TMP"].forEach((key, index) => { if (oldTemp[index] === undefined) delete process.env[key]; else process.env[key] = oldTemp[index]; });
    }
    if (["write", "edit"].includes(call.tool) && !result.isError) {
      return { ...result, localFile: await inspect(prepared.path), localChanges };
    }
    return result;
  }
}
