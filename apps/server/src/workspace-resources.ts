import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseFrontmatter, type PromptTemplate, type Extension, type InputEvent } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import {harnessSettingsSchema} from './harness-settings.js';
import { contextCandidates as candidates, reservedResourceCommands as reserved } from './workspace-resource-reader.js';
import { discoveredSkillSchema, validateDiscoveredSkill } from './workspace-skill-snapshot.js';
import { workspaceMcpSchema } from './workspace-mcp-reader.js';
import {parseAgentDefinition} from './workspace-agent-definitions.js';
import { executionSettingsSchema, emptyExecutionSettings, executionSettingsVersion } from './workspace-execution-settings.js';
export { readWorkspaceResources } from './workspace-resource-reader.js';

const textFile = z.object({ path: z.string().max(240), content: z.string().max(32768), hash: z.string().regex(/^[a-f0-9]{64}$/) });
export const resourceSnapshotSchema = z.object({
  version: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4),z.literal(5)]), agents: z.array(textFile).max(65), templates: z.array(textFile).max(64),
  instructions:z.array(textFile).max(192).optional(),agentDefinitions:z.array(textFile).max(64).optional(),
  settings: z.array(z.object({ path: z.string().max(240), hash: z.string().regex(/^[a-f0-9]{64}$/) })).max(322).optional(),
  mcp: z.array(workspaceMcpSchema).max(64).optional(),
  skills: z.array(discoveredSkillSchema).optional(),
  runtimeSettings:harnessSettingsSchema.optional(),
  executionSettings:executionSettingsSchema.optional(),
  systemPrompt: textFile.optional(), appendSystemPrompt: textFile.optional(),
  diagnostics: z.array(z.object({ path: z.string().max(240), message: z.string().max(300), severity: z.enum(['warning', 'error']).optional() })).max(40),
});
export type ResourceSnapshot = z.infer<typeof resourceSnapshotSchema>;
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
export const resourceSource = (path: string) => path.startsWith('$ZELOS_HOME/') || path.startsWith('$USER_AGENTS/') || path.startsWith('$USER_CLAUDE/') || path.startsWith('$USER_RESOURCES/') ? 'user' : path.startsWith('../') ? 'ancestor' : 'project';
const source = resourceSource;

export function compileWorkspaceResources(raw: unknown, target: "cloud" | "desktop") {
  const snapshot = resourceSnapshotSchema.parse(raw);
  const executionSettings=snapshot.executionSettings||emptyExecutionSettings();
  const instructions=snapshot.version===5?snapshot.instructions||[]:snapshot.agents;
  const definitionFiles=snapshot.version===5?snapshot.agentDefinitions||[]:[];
  const configuredPath = (path: string) => snapshot.version >= 4 && /^\$(?:PROJECT|USER)_RESOURCES\/[a-f0-9]{16}\/(?:[^/]+\/)+[^/]+$/.test(path) &&
    !path.split('/').some(part => !part || part === '.' || part === '..' || /[\\:\x00-\x1f]/.test(part));
  if (snapshot.settings && (snapshot.version < 4 || new Set(snapshot.settings.map(file => file.path)).size !== snapshot.settings.length)) throw Error('资源配置版本无效');
  const parentPrefix=target==='desktop'?'(?:\\.\\./){0,63}':'';
  const settingsPath=new RegExp(`^(?:${parentPrefix}\\.(?:zelos|claude|pi)/settings(?:\\.local)?\\.json|\\$(?:ZELOS_HOME|USER_CLAUDE)/settings\\.json)$`);
  if(snapshot.settings?.some(file=>!settingsPath.test(file.path) && !(target==='desktop' && snapshot.version===5 && file.path==='$CLI/skills')))throw Error('设置来源路径无效');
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
  const files = [...instructions,...definitionFiles,...snapshot.templates, ...systems];
  for (const file of files) if (hash(file.content) !== file.hash) throw Error("工作空间资源校验失败，请重新读取");
  const validRule = (path: string) => {
    if(snapshot.version===5&&new RegExp(`^(?:${parentPrefix}\\.(?:zelos|claude)|\\$(?:ZELOS_HOME|USER_CLAUDE))/rules/(?:[\\p{L}\\p{N}_.-]+/)*[\\p{L}\\p{N}_.-]+\\.md$`,'u').test(path)&&!path.replace(/^(?:\.\.\/)+/,'').split('/').some(part=>part==='.'||part==='..') )return true;
    const name = path.split('/').at(-1)!;
    if (!candidates.includes(name)&&!(snapshot.version===5&&['AGENTS.local.md','CLAUDE.local.md'].includes(name))) return false;
    const prefix = path.slice(0, -name.length);
    if(snapshot.version===5&&new RegExp(`^(?:${parentPrefix}(?:\\.(?:zelos|claude)/)?|\\$(?:ZELOS_HOME|USER_CLAUDE)/)$`).test(prefix))return true;
    return prefix === '' || prefix === '$ZELOS_HOME/' || snapshot.version >= 2 && target === 'desktop' && /^(?:\.\.\/){1,63}$/.test(prefix);
  };
  if (instructions.some(file => !validRule(file.path)) ||
      definitionFiles.some(file=>!new RegExp(`^(?:${parentPrefix}\\.(?:zelos|claude)|\\$(?:ZELOS_HOME|USER_CLAUDE))/agents/[a-z0-9][a-z0-9-]{0,63}\\.md$`).test(file.path)) ||
      snapshot.version<5&&new Set(instructions.map(file => file.path.slice(0, file.path.lastIndexOf('/') + 1))).size !== instructions.length ||
      snapshot.templates.some(file => !(new RegExp(`^(?:${parentPrefix}\\.(?:zelos|claude|pi)|\\$(?:ZELOS_HOME|USER_CLAUDE))/(?:prompts|commands)/[\\p{L}\\p{N}_-]{1,64}\\.md$`,'u').test(file.path) || configuredPath(file.path) && /^[\p{L}\p{N}_-]{1,64}\.md$/u.test(file.path.split('/').at(-1)!))) ||
      snapshot.systemPrompt && !['.zelos/SYSTEM.md', '.pi/SYSTEM.md', '$ZELOS_HOME/SYSTEM.md'].includes(snapshot.systemPrompt.path) ||
      snapshot.appendSystemPrompt && !['.zelos/APPEND_SYSTEM.md', '.pi/APPEND_SYSTEM.md', '$ZELOS_HOME/APPEND_SYSTEM.md'].includes(snapshot.appendSystemPrompt.path) ||
      snapshot.version === 1 && (systems.length || snapshot.agents.some(file => file.path !== '$ZELOS_HOME/AGENTS.md' && !candidates.includes(file.path)) || snapshot.templates.some(file => !file.path.startsWith('.pi/')))) throw Error("工作空间资源路径无效");
  if (new Set(files.map(file => file.path)).size !== files.length ||
      files.reduce((size, file) => size + Buffer.byteLength(file.content), 0) > 256 * 1024 ||
      files.some(file => file.content.includes('\0')) ||
      [...instructions,...definitionFiles,...systems].some(file => Buffer.byteLength(file.content) > 32 * 1024) ||
      snapshot.templates.some(file => Buffer.byteLength(file.content) > 16 * 1024 || reserved.has(file.path.split('/').at(-1)!.slice(0, -3))))
    throw Error('工作空间资源数量、名称或大小无效');
  const diagnostics = [...snapshot.diagnostics], prompts: PromptTemplate[] = [];
  const agentDefinitions:ReturnType<typeof parseAgentDefinition>[]=[];
  for(const file of definitionFiles){try{
    const definition=parseAgentDefinition(file),previous=agentDefinitions.find(item=>item.name===definition.name);
    if(previous){diagnostics.push({path:file.path,message:`同名 Agent 已从 ${previous.path} 加载`,severity:'warning'});continue;}
    agentDefinitions.push(definition);
  }catch{diagnostics.push({path:file.path,message:'Agent 定义无效；需要 name/description 和正文，仅支持 tools、disallowedTools、skills、model、permissionMode(default/plan)'});}}
  const conditionalRules:{path:string;content:string;hash:string;paths:string[];base:string}[]=[];
  const agentsFiles=instructions.flatMap(file=>{
    if(!file.path.includes('/rules/'))return [{path:file.path,content:file.content}];
    try{const {frontmatter,body}=parseFrontmatter(file.content);
      if(frontmatter.paths!==undefined){const paths=z.array(z.string().min(1).max(240)).min(1).max(32).parse(frontmatter.paths);conditionalRules.push({...file,content:body,paths,base:file.path.replace(/(?:\.(?:zelos|claude)|\$(?:ZELOS_HOME|USER_CLAUDE))\/rules\/.*$/,'')});return [];}
      return [{path:file.path,content:body}];
    }catch{diagnostics.push({path:file.path,message:'规则 paths 必须为有效的字符串数组'});return [];}
  });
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
    instructions:instructions.map(({content,...file})=>({...file,source:source(file.path),characters:content.length,conditional:conditionalRules.some(rule=>rule.path===file.path)})),
    agents: instructions.map(({ content, ...file }) => ({ ...file, source: source(file.path), characters: content.length })),
    agentDefinitions:agentDefinitions.map(({prompt,...definition})=>({...definition,source:source(definition.path)})),
    systemFiles: systems.map(({ content, ...file }) => ({ ...file, source: source(file.path), characters: content.length })),
    prompts: prompts.map(({ content, sourceInfo, ...prompt }) => ({ ...prompt, source: source(prompt.filePath), hash: snapshot.templates.find(file => file.path === prompt.filePath)!.hash, characters: content.length })),
    skills: (snapshot.skills || []).flatMap(skill => {
      const { frontmatter } = parseFrontmatter(Buffer.from(skill.files.find(file => file.path === skill.entryPath)!.data, 'base64').toString('utf8'));
      if (typeof frontmatter.description !== 'string' || !frontmatter.description.trim()) return [];
      return [{ name: typeof frontmatter.name === 'string' && frontmatter.name || skill.path.split('/').at(-2)!, description: frontmatter.description, path: skill.path, source: source(skill.path), native: true }];
    }).filter((skill, index, all) => all.findIndex(other => other.name === skill.name) === index),
    diagnostics,
    executionSettings:{version:executionSettingsVersion(executionSettings),envKeys:Object.keys(executionSettings.env),permissions:executionSettings.permissions,hooks:executionSettings.hooks.map(hook=>({event:hook.event,matcher:hook.matcher,source:hook.source,type:hook.type,async:hook.type==='command'&&!!(hook.async||hook.asyncRewake)})),hooksDisabled:executionSettings.hookPolicy?.disableAllHooks===true,invalid:executionSettings.invalid},
    mcp: (snapshot.mcp || []).map(({name,path,scope,config}) => ({ name, path, scope, enabled: config.enabled !== false })),
  };
  return { metadata,agentDefinitions,conditionalRules,mcp: snapshot.mcp || [], runtimeSettings:snapshot.runtimeSettings||{}, executionSettings, discoveredSkills: snapshot.skills || [], agentsFiles, prompts, systemPrompt: snapshot.systemPrompt, appendSystemPrompt: snapshot.appendSystemPrompt };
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
