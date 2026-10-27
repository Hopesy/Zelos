import { createServer, type Server } from "node:http";
import { lstat, readFile } from "node:fs/promises";
import { dirname, basename, extname, join, relative, isAbsolute, sep } from "node:path";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { rewritePreviewHtml, previewCss, previewScript } from '../preview-document.js';

type Guard = (path: string) => Promise<string>;
export type PreviewRender = (request: { url: string; baseUrl: string }, signal: AbortSignal) => Promise<{ pages: { name: string; width: number; height: number; base64: string; overflow: boolean; title: string }[]; errors: string[] }>;
type Preview = { id: string; workspace: string; source: string; root: string; entry: string; guard: Guard; server: Server; baseUrl: string; lastUsed: number; hashes?: Map<string, string>; changed?: boolean; renderedBytes: number };
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const mime: Record<string, string> = { ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".txt": "text/plain", ".wasm": "application/wasm" };
export function previewHtml(html: string, prefix: string) {
  return rewritePreviewHtml(html, prefix);
}

/** Static files only; no process launch, directory listing or public listener. */
export class LocalPreviews {
  private entries = new Map<string, Preview>();
  private timer: NodeJS.Timeout;
  constructor(private render?: PreviewRender, private idleMs = 30 * 60_000) {
    this.timer = setInterval(() => this.sweep(), Math.min(idleMs, 60_000)); this.timer.unref();
  }
  sweep(now = Date.now()) { for (const [key, value] of this.entries) if (now - value.lastUsed >= this.idleMs) this.stop(key); }
  status(key: string, workspace: string) {
    this.sweep(); const p = this.entries.get(key);
    if (p && p.workspace !== workspace) throw Error("预览工作空间不匹配");
    return { local: true, running: !!p, busy: false, previewId: p?.id ?? null, previewPort: p ? 1 : null, workspace: p?.source || "本机目录", idleMinutes: 30 };
  }
  async start(key: string, workspace: string, path: string, guard: Guard, signal: AbortSignal) {
    signal.throwIfAborted();
    const source = await guard(path), info = await lstat(source);
    const root = info.isDirectory() ? source : dirname(source), entry = info.isDirectory() ? "index.html" : basename(source);
    if (!/\.html?$/i.test(entry)) throw Error("请选择 HTML 文件或含 index.html 的静态构建目录");
    if (entry.startsWith(".")) throw Error("预览不提供隐藏文件");
    const index = await lstat(await guard(join(root, entry)));
    if (!index.isFile() || index.size > 8 * 1024 * 1024) throw Error("首页必须是 8 MiB 以内的普通 HTML 文件");
    if (!this.entries.has(key) && this.entries.size >= 4) throw Error("最多同时运行 4 个本机预览，请先停止其他预览");
    const prefix = "/" + randomBytes(32).toString("base64url") + "/";
    const p: Preview = { id: randomUUID(), workspace, source: path, root, entry, guard, server: createServer(), baseUrl: "", lastUsed: Date.now(), renderedBytes: 0 };
    p.server.on("request", (req, res) => {
      void (async () => {
        if (req.method !== "GET" || req.headers.host !== new URL(p.baseUrl).host || !req.url?.startsWith(prefix)) { res.writeHead(404).end(); return; }
        const result = await this.read(p, req.url.slice(prefix.length));
        const bytes = Buffer.from(result.body, "base64");
        res.writeHead(result.status, { "Content-Type": result.type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
          "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'none'; frame-src 'none'; worker-src 'none'; media-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'" });
        res.end(result.type.startsWith("text/html") ? previewHtml(bytes.toString("utf8"), prefix) : result.type.startsWith('text/css') ? previewCss(bytes.toString('utf8'), prefix) : result.type.includes('javascript') ? previewScript(bytes.toString('utf8'), prefix) : bytes);
      })().catch(() => { if (!res.headersSent) res.writeHead(404); res.end(); });
    });
    try {
      await new Promise<void>((resolve, reject) => { p.server.once("error", reject); p.server.listen(0, "127.0.0.1", () => { p.server.off("error", reject); resolve(); }); });
      p.server.on("error", () => { if (this.entries.get(key) === p) this.stop(key); });
      p.baseUrl = `http://127.0.0.1:${(p.server.address() as any).port}${prefix}`;
      signal.throwIfAborted(); this.stop(key); this.entries.set(key, p);
      return this.status(key, workspace);
    } catch (error) { p.server.close(); p.server.closeAllConnections(); throw error; }
  }
  private async read(p: Preview, raw: string): Promise<{ status: number; type: string; body: string }> {
    let path: string;
    try { path = decodeURIComponent(raw.split("?")[0]!); } catch { throw Error("预览路径编码无效"); }
    if (path.length > 2048 || /[\\\x00-\x1f:]/.test(path) || path.startsWith("/") || path.split("/").some(part => part.startsWith(".") || part === "node_modules")) throw Error("预览路径无效");
    const target = await p.guard(join(p.root, path || p.entry)), rel = relative(p.root, target);
    if (isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep)) throw Error("预览路径越界");
    const info = await lstat(target);
    if (info.isDirectory()) return this.read(p, path.replace(/\/$/, "") + "/index.html");
    const type = mime[extname(target).toLowerCase()];
    if (!type || !info.isFile() || info.size > 8 * 1024 * 1024) throw Error("预览只支持 8 MiB 以内的网页资源");
    const bytes = await readFile(target); if (bytes.length > 8 * 1024 * 1024) throw Error("网页资源过大");
    if (p.hashes) {
      p.renderedBytes += bytes.length;
      if (p.hashes.size >= 512 || p.renderedBytes > 64 * 1024 * 1024) throw Error("截图资源超过上限");
      const sha = hash(bytes); if (p.hashes.has(target) && p.hashes.get(target) !== sha) p.changed = true;
      p.hashes.set(target, sha);
    }
    p.lastUsed = Date.now(); return { status: 200, type, body: bytes.toString("base64") };
  }
  async fetch(key: string, workspace: string, id: string, path: string) {
    this.status(key, workspace); const p = this.entries.get(key);
    if (!p || p.id !== id) throw Error("预览已停止或已更换，请重新打开");
    try { return await this.read(p, path); }
    catch { return { status: 404, type: "text/plain", body: Buffer.from("页面或资源不可用").toString("base64") }; }
  }
  async inspect(key: string, workspace: string, signal: AbortSignal) {
    this.status(key, workspace); const p = this.entries.get(key);
    if (!p) throw Error("请先 start_preview 启动本任务的网页预览");
    if (!this.render) throw Error("本机网页截图需要更新后的 Zelos 桌面版");
    if (p.hashes) throw Error("预览正在截图，请稍后重试");
    p.hashes = new Map(); p.changed = false; p.renderedBytes = 0;
    try {
      const result = await this.render({ url: p.baseUrl, baseUrl: p.baseUrl }, signal);
      signal.throwIfAborted();
      if (this.entries.get(key) !== p || !p.hashes.size) throw Error("预览已停止或未读取到网页文件");
      for (const [path, sha] of p.hashes) if (hash(await readFile(await p.guard(path))) !== sha) p.changed = true;
      if (p.changed) throw Error("网页文件在截图期间发生变化，请重新检查");
      return { ...result, source: p.source, previewId: p.id, resources: [...p.hashes].map(([path, sha256]) => ({ path: relative(p.root, path).replaceAll("\\", "/"), sha256 })) };
    } finally { p.hashes = undefined; }
  }
  stop(key: string) { const p = this.entries.get(key); if (p) { this.entries.delete(key); p.server.close(); p.server.closeAllConnections(); } }
  stopAll() { for (const key of this.entries.keys()) this.stop(key); }
  close() { clearInterval(this.timer); this.stopAll(); }
}
