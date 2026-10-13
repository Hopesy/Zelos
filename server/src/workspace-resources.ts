import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseFrontmatter, type PromptTemplate, type Extension, type InputEvent } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import {harnessSettingsSchema} from './harness-settings.js';
import { contextCandidates as candidates, reservedResourceCommands as reserved } from './workspace-resource-reader.js';
import { discoveredSkillSchema, validateDiscoveredSkill } from './workspace-skill-snapshot.js';
import { workspaceMcpSchema } from './workspace-mcp-reader.js';
export { readWorkspaceResources } from './workspace-resource-reader.js';

const textFile = z.object({ path: z.string().max(240), content: z.string().max(32768), hash: z.string().regex(/^[a-f0-9]{64}$/) });
export const resourceSnapshotSchema = z.object({
  version: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]), agents: z.array(textFile).max(65), templates: z.array(textFile).max(64),
  settings: z.array(z.object({ path: z.enum(['.zelos/settings.local.json', '.zelos/settings.json', '.pi/settings.json', '$ZELOS_HOME/settings.json']), hash: z.string().regex(/^[a-f0-9]{64}$/) })).max(4).optional(),
  mcp: z.array(workspaceMcpSchema).max(64).optional(),
  skills: z.array(discoveredSkillSchema).optional(),
  runtimeSettings:harnessSettingsSchema.optional(),
  systemPrompt: textFile.optional(), appendSystemPrompt: textFile.optional(),
  diagnostics: z.array(z.object({ path: z.string().max(240), message: z.string().max(300), severity: z.enum(['warning', 'error']).optional() })).max(40),
});
export type ResourceSnapshot = z.infer<typeof resourceSnapshotSchema>;
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
export const resourceSource = (path: string) => path.startsWith('$ZELOS_HOME/') || path.startsWith('$USER_AGENTS/') || path.startsWith('$USER_CLAUDE/') || path.startsWith('$USER_RESOURCES/') ? 'user' : path.startsWith('../') ? 'ancestor' : 'project';
const source = resourceSource;

export function compileWorkspaceResources(raw: unknown, target: "cloud" | "desktop") {
  const snapshot = resourceSnapshotSchema.parse(raw);
  const configuredPath = (path: string) => snapshot.version >= 4 && /^\$(?:PROJECT|USER)_RESOURCES\/[a-f0-9]{16}\/(?:[^/]+\/)+[^/]+$/.test(path) &&
    !path.split('/').some(part => !part || part === '.' || part === '..' || /[\\:\x00-\x1f]/.test(part));
  if (snapshot.settings && (snapshot.version < 4 || new Set(snapshot.settings.map(file => file.path)).size !== snapshot.settings.length)) throw Error('资源配置版本无效');
  let skillBytes = 0;
  for (const skill of snapshot.skills || []) {
    const match = /^((?:\.\.\/){0,63}\.(?:zelos|claude|agents|pi)\/skills|\$(?:ZELOS_HOME|USER_AGENTS|USER_CLAUDE)\/skills)\/(.+)$/.exec(skill.path);
    if (snapshot.version < 3 || !(configuredPath(skill.path) || match && !match[2]!.split('/').some(part => !part || part === '..' || part === '.' || /[\\:\x00-\x1f]/.test(part))) ||
      target === 'cloud' && skill.path.startsWith('../') || skill.path.split('/').at(-1) !== skill.entryPath) throw Error('技能来源路径无效');
    skillBytes += validateDiscoveredSkill(skill);
    if (skillBytes > 16 * 1024 * 1024) throw Error('技能快照超出传输容量');
    const definition = Buffer.from(skill.files.find(file => file.path === skill.entryPath)!.data, 'base64');
    if (definition.length > 32 * 1024 || new TextDecoder('utf-8', { fatal: true }).decode(definition).includes('\0')) throw Error('技能说明必须为 32 KiB 以内的 UTF-8 文本');
  }
  const systems = [snapshot.systemPrompt, snapshot.appendSystemPrompt].filter(file => file !== undefined);
  for (const entry of snapshot.mcp || []) {
    if (!['.zelos/mcp.local.json', '.zelos/mcp.json', '.mcp.json', '$ZELOS_HOME/mcp.json', '$USER_CLAUDE_CONFIG'].includes(entry.path) && !configuredPath(entry.path) && !(target === 'desktop' && /^(?:\.\.\/){1,63}(?:\.zelos\/mcp\.json|\.mcp\.json)$/.test(entry.path))) throw Error('MCP 配置来源路径无效');
  }
  const files = [...snapshot.agents, ...snapshot.templates, ...systems];
  for (const file of files) if (hash(file.content) !== file.hash) throw Error("工作空间资源校验失败，请重新读取");
  const validRule = (path: string) => {
    const name = path.split('/').at(-1)!;
    if (!candidates.includes(name)) return false;
    const prefix = path.slice(0, -name.length);
    return prefix === '' || prefix === '$ZELOS_HOME/' || snapshot.version >= 2 && target === 'desktop' && /^(?:\.\.\/){1,63}$/.test(prefix);
  };
  if (snapshot.agents.some(file => !validRule(file.path)) ||
      new Set(snapshot.agents.map(file => file.path.slice(0, file.path.lastIndexOf('/') + 1))).size !== snapshot.agents.length ||
      snapshot.templates.some(file => !(/^(?:\.zelos|\.pi|\$ZELOS_HOME)\/prompts\/[\p{L}\p{N}_-]{1,64}\.md$/u.test(file.path) || configuredPath(file.path) && /^[\p{L}\p{N}_-]{1,64}\.md$/u.test(file.path.split('/').at(-1)!))) ||
      snapshot.systemPrompt && !['.zelos/SYSTEM.md', '.pi/SYSTEM.md', '$ZELOS_HOME/SYSTEM.md'].includes(snapshot.systemPrompt.path) ||
      snapshot.appendSystemPrompt && !['.zelos/APPEND_SYSTEM.md', '.pi/APPEND_SYSTEM.md', '$ZELOS_HOME/APPEND_SYSTEM.md'].includes(snapshot.appendSystemPrompt.path) ||
      snapshot.version === 1 && (systems.length || snapshot.agents.some(file => file.path !== '$ZELOS_HOME/AGENTS.md' && !candidates.includes(file.path)) || snapshot.templates.some(file => !file.path.startsWith('.pi/')))) throw Error("工作空间资源路径无效");
  if (new Set(files.map(file => file.path)).size !== files.length ||
      files.reduce((size, file) => size + Buffer.byteLength(file.content), 0) > 256 * 1024 ||
      files.some(file => file.content.includes('\0')) ||
      [...snapshot.agents, ...systems].some(file => Buffer.byteLength(file.content) > 32 * 1024) ||
      snapshot.templates.some(file => Buffer.byteLength(file.content) > 16 * 1024 || reserved.has(file.path.split('/').at(-1)!.slice(0, -3))))
    throw Error('工作空间资源数量、名称或大小无效');
  const diagnostics = [...snapshot.diagnostics], prompts: PromptTemplate[] = [];
  const templates = snapshot.version >= 4 ? snapshot.templates : [...snapshot.templates].sort((a, b) => Number(source(a.path) === 'user') - Number(source(b.path) === 'user'));
  for (const file of templates) {
    try {
      const { frontmatter, body } = parseFrontmatter(file.content);
      if (!body.trim()) throw Error("模板正文为空");
      const name = file.path.split('/').at(-1)!.slice(0, -3), previous = prompts.find(prompt => prompt.name === name);
      if (previous) { diagnostics.push({ path: file.path, message: `同名模板已从 ${previous.filePath} 加载，当前文件未启用`, severity: 'warning' }); continue; }
      prompts.push({ name, description: (typeof frontmatter.description === "string" ? frontmatter.description : body.split("\n").find(line => line.trim()) || "").slice(0, 200), argumentHint: typeof frontmatter["argument-hint"] === "string" ? frontmatter["argument-hint"].slice(0, 200) : undefined, content: body, filePath: file.path, sourceInfo: { path: file.path, source: "workspace", scope: source(file.path) === 'user' ? 'user' : 'project', origin: "top-level", baseDir: file.path.slice(0, file.path.lastIndexOf('/')) } });
    } catch { diagnostics.push({ path: file.path, message: "模板内容或 frontmatter 无效，请检查后刷新" }); }
  }
  const metadata = {
    version: hash(JSON.stringify(snapshot)), scannedAt: new Date().toISOString(), target,
    scope: "加载个人资源、已授权范围内的项目规范、提示词和已启用技能。刷新在当前回答结束后完成，新资源用于下一次回答。",
    agents: snapshot.agents.map(({ content, ...file }) => ({ ...file, source: source(file.path), characters: content.length })),
    systemFiles: systems.map(({ content, ...file }) => ({ ...file, source: source(file.path), characters: content.length })),
    prompts: prompts.map(({ content, sourceInfo, ...prompt }) => ({ ...prompt, source: source(prompt.filePath), hash: snapshot.templates.find(file => file.path === prompt.filePath)!.hash, characters: content.length })),
    skills: (snapshot.skills || []).flatMap(skill => {
      const { frontmatter } = parseFrontmatter(Buffer.from(skill.files.find(file => file.path === skill.entryPath)!.data, 'base64').toString('utf8'));
      if (typeof frontmatter.description !== 'string' || !frontmatter.description.trim()) return [];
      return [{ name: typeof frontmatter.name === 'string' && frontmatter.name || skill.path.split('/').at(-2)!, description: frontmatter.description, path: skill.path, source: source(skill.path), native: true }];
    }).filter((skill, index, all) => all.findIndex(other => other.name === skill.name) === index),
    diagnostics,
    mcp: (snapshot.mcp || []).map(({name,path,scope,config}) => ({ name, path, scope, enabled: config.enabled !== false })),
  };
  return { metadata, mcp: snapshot.mcp || [], runtimeSettings:snapshot.runtimeSettings||{}, discoveredSkills: snapshot.skills || [], agentsFiles: snapshot.agents.map(file => ({ path: file.path, content: file.content })), prompts, systemPrompt: snapshot.systemPrompt, appendSystemPrompt: snapshot.appendSystemPrompt };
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
