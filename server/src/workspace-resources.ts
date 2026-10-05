import { lstat, open, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseFrontmatter, type PromptTemplate, type Extension, type InputEvent } from "@earendil-works/pi-coding-agent";
import { z } from "zod";

const textFile = z.object({ path: z.string().max(240), content: z.string().max(32768), hash: z.string().regex(/^[a-f0-9]{64}$/) });
export const resourceSnapshotSchema = z.object({
  version: z.literal(1), agents: z.array(textFile).max(2), templates: z.array(textFile).max(32),
  diagnostics: z.array(z.object({ path: z.string().max(240), message: z.string().max(300) })).max(40),
});
export type ResourceSnapshot = z.infer<typeof resourceSnapshotSchema>;
const candidates = ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"];
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const promptName = /^[\p{L}\p{N}_-]{1,64}\.md$/u;
const reserved = new Set(["compact", "reload", "model", "thinking", "tree", "export", "import"]);

/** Read an immutable, bounded snapshot on the machine that owns the workspace.
 * No ancestor, user home, settings, JavaScript extension or symlink discovery. */
export async function readWorkspaceResources(guard: (path: string) => Promise<string>, signal?: AbortSignal, userHome?: string): Promise<ResourceSnapshot> {
  const snapshot: ResourceSnapshot = { version: 1, agents: [], templates: [], diagnostics: [] };
  let total = 0;
  const warn = (path: string, message: string) => { if (snapshot.diagnostics.length < 40) snapshot.diagnostics.push({ path, message }); };
  const read = async (path: string, max: number) => {
    signal?.throwIfAborted();
    try {
      const target = path === '$ZELOS_HOME/AGENTS.md' && userHome ? join(userHome, 'AGENTS.md') : await guard(path), before = await lstat(target);
      if (!before.isFile() || before.isSymbolicLink()) throw Error("只支持普通文件，不能使用符号链接");
      if (before.size > max || total + before.size > 256 * 1024) throw Error("资源超出大小限制，请精简后刷新");
      const handle = await open(target, "r");
      try {
        const info = await handle.stat();
        if (!info.isFile() || info.ino !== before.ino || info.dev !== before.dev) throw Error("文件在读取时变化，请刷新重试");
        const buffer = Buffer.alloc(max + 1);
        let used = 0;
        while (used < buffer.length) { const result = await handle.read(buffer, used, buffer.length - used, used); if (!result.bytesRead) break; used += result.bytesRead; }
        if (used > max || total + used > 256 * 1024) throw Error("资源超出大小限制，请精简后刷新");
        if (path !== '$ZELOS_HOME/AGENTS.md') await guard(path);
        const after = await lstat(target);
        if (after.ino !== info.ino || after.dev !== info.dev || after.size !== used || after.mtimeMs !== before.mtimeMs) throw Error("文件在读取时变化，请刷新重试");
        const content = new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, used)).replace(/^\uFEFF/, "");
        if (content.includes("\0")) throw Error("资源必须为 UTF-8 文本");
        total += used;
        return { path, content, hash: hash(content) };
      } finally { await handle.close(); }
    } catch (error: any) {
      if (signal?.aborted) throw error;
      if (error.code !== "ENOENT") warn(path, error instanceof TypeError ? "资源必须为 UTF-8 文本" : error.code ? "无法读取该资源，请检查文件访问权限" : error.message);
      return undefined;
    }
  };
  if (userHome) { const user = await read('$ZELOS_HOME/AGENTS.md', 32 * 1024); if (user) snapshot.agents.push(user); }
  for (const path of candidates) {
    const file = await read(path, 32 * 1024);
    if (file) { snapshot.agents.push(file); break; }
  }
  try {
    const directory = await guard(".pi/prompts"), entries = await readdir(directory, { withFileTypes: true });
    let count = 0;
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, "en"))) {
      if (!entry.name.endsWith(".md")) continue;
      if (++count > 32) { warn(".pi/prompts", "只读取前 32 个模板，请减少模板数量"); break; }
      const path = `.pi/prompts/${entry.name}`;
      if (!promptName.test(entry.name) || reserved.has(entry.name.slice(0, -3))) { warn(path.slice(0, 240), "模板名称不能包含空格、标点或与内置命令重名"); continue; }
      const file = await read(path, 16 * 1024);
      if (file) snapshot.templates.push(file);
    }
  } catch (error: any) {
    if (signal?.aborted) throw error;
    if (error.code !== "ENOENT") warn(".pi/prompts", "无法读取模板目录，请检查权限或符号链接");
  }
  signal?.throwIfAborted();
  return snapshot;
}

export function compileWorkspaceResources(raw: unknown, target: "cloud" | "desktop") {
  const snapshot = resourceSnapshotSchema.parse(raw);
  for (const file of [...snapshot.agents, ...snapshot.templates]) if (hash(file.content) !== file.hash) throw Error("工作空间资源校验失败，请重新读取");
  if (snapshot.agents.some(file => !candidates.includes(file.path) && file.path !== '$ZELOS_HOME/AGENTS.md') || snapshot.agents.filter(file => file.path !== '$ZELOS_HOME/AGENTS.md').length > 1 || snapshot.templates.some(file => !/^\.pi\/prompts\/[\p{L}\p{N}_-]{1,64}\.md$/u.test(file.path))) throw Error("工作空间资源路径无效");
  const files = [...snapshot.agents, ...snapshot.templates];
  if (new Set(files.map(file => file.path)).size !== files.length ||
      files.reduce((size, file) => size + Buffer.byteLength(file.content), 0) > 256 * 1024 ||
      snapshot.agents.some(file => Buffer.byteLength(file.content) > 32 * 1024) ||
      snapshot.templates.some(file => Buffer.byteLength(file.content) > 16 * 1024 || reserved.has(file.path.slice('.pi/prompts/'.length, -3))))
    throw Error('工作空间资源数量、名称或大小无效');
  const diagnostics = [...snapshot.diagnostics], prompts: PromptTemplate[] = [];
  for (const file of snapshot.templates) {
    try {
      const { frontmatter, body } = parseFrontmatter(file.content);
      if (!body.trim()) throw Error("模板正文为空");
      prompts.push({ name: file.path.slice(".pi/prompts/".length, -3), description: (typeof frontmatter.description === "string" ? frontmatter.description : body.split("\n").find(line => line.trim()) || "").slice(0, 200), argumentHint: typeof frontmatter["argument-hint"] === "string" ? frontmatter["argument-hint"].slice(0, 200) : undefined, content: body, filePath: file.path, sourceInfo: { path: file.path, source: "workspace", scope: "project", origin: "top-level", baseDir: ".pi/prompts" } });
    } catch { diagnostics.push({ path: file.path, message: "模板内容或 frontmatter 无效，请检查后刷新" }); }
  }
  const metadata = {
    version: hash(JSON.stringify(snapshot)), scannedAt: new Date().toISOString(), target,
    scope: "按顺序加载本机 Zelos 用户规范（如有）、当前授权工作空间根目录规范和 .pi/prompts/*.md。每轮执行固定快照，修改在下一轮生效。",
    agents: snapshot.agents.map(({ content, ...file }) => ({ ...file, characters: content.length })),
    prompts: prompts.map(({ content, sourceInfo, ...prompt }) => ({ ...prompt, hash: snapshot.templates.find(file => file.path === prompt.filePath)!.hash, characters: content.length })),
    diagnostics,
  };
  return { metadata, agentsFiles: snapshot.agents.map(file => ({ path: file.path, content: file.content })), prompts };
}

// Pin expansion to the installed Pi parser, including quotes, defaults and slices.
const sdkDist = dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent")));
const { expandPromptTemplate } = await import(pathToFileURL(join(sdkDist, "core/prompt-templates.js")).href);
export function workspacePromptExtension(prompts: PromptTemplate[], expandInitial = false): Extension {
  return {
    path: "<zelos:workspace-prompts>", resolvedPath: "<zelos:workspace-prompts>", sourceInfo: { path: "<zelos:workspace-prompts>", source: "zelos", scope: "temporary", origin: "top-level" },
    handlers: new Map([["input", [async (raw: unknown) => {
      const event = raw as InputEvent, match = /^(\[补充指令 [a-f0-9-]{36}\]\n)([\s\S]*)$/.exec(event.text);
      // Initial prompts are expanded by Pi itself. Preserve the durable input marker.
      return match || expandInitial ? { action: "transform", text: match ? match[1] + expandPromptTemplate(match[2], prompts) : expandPromptTemplate(event.text, prompts), images: event.images } : undefined;
    }]]]), tools: new Map(), messageRenderers: new Map(), commands: new Map(), flags: new Map(), shortcuts: new Map(),
  };
}
