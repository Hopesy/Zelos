import { randomUUID } from "node:crypto";
import { stripFrontmatter, type Skill, type Extension, type BeforeAgentStartEvent, type InputEvent } from "@earendil-works/pi-coding-agent";
import type { DeviceExecution } from "./device-execution.js";
import type { SkillPackagesService } from "./skill-packages.js";

// Pi's public Skill shape and frontmatter parser, with prompt expansion owned by
// the host because Pi's default slash expansion reads from the Agent host's fs.
export function localSkillExpander(skills: Skill[], bodies: Map<string, string>) {
  return function expand(text: string): string {
    const queued = /^(\[补充指令 [a-f0-9-]{36}\]\n)([\s\S]*)$/.exec(text);
    if (queued) return queued[1] + expand(queued[2]!);
    const match = /^\/skill:([^\s]+)(?:\s+([\s\S]*))?$/.exec(text);
    if (!match) return text;
    const skill = skills.find(skill => skill.name === match[1]);
    if (!skill) return text;
    const body = bodies.get(skill.name);
    if (body === undefined) throw Error("本次运行缺少技能快照：" + skill.name);
    const block = skillPrompt(skill, body);
    return match[2]?.trim() ? `${block}\n\n${match[2].trim()}` : block;
  };
}
const escapeAttribute = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
export function skillPrompt(skill: Pick<Skill, 'name' | 'filePath' | 'baseDir'>, body: string) {
  return `<skill name="${escapeAttribute(skill.name)}" location="${escapeAttribute(skill.filePath)}">\nReferences are relative to ${skill.baseDir}.\n\n${stripFrontmatter(body).trim()}\n</skill>`;
}

/** Public Pi extension hooks cover prompt, steer and followUp consistently. */
export function localSkillExtension(cwd: string, expand: (text: string) => string): Extension {
  const extension: Extension = {
    path: "<zelos:local-resources>", resolvedPath: "<zelos:local-resources>",
    sourceInfo: { path: "<zelos:local-resources>", source: "zelos", scope: "temporary", origin: "top-level" },
    handlers: new Map(), tools: new Map(), messageRenderers: new Map(), commands: new Map(), flags: new Map(), shortcuts: new Map(),
  };
  extension.handlers.set("before_agent_start", [async (raw: unknown) => { (raw as BeforeAgentStartEvent).systemPromptOptions.cwd = cwd; }]);
  extension.handlers.set("input", [async (raw: unknown) => { const event = raw as InputEvent; return { action: "transform", text: expand(event.text), images: event.images }; }]);
  return extension;
}

export async function syncLocalSkills(packages: Awaited<ReturnType<SkillPackagesService["forTask"]>>, devices: DeviceExecution, task: any, runId: string, signal: AbortSignal) {
  const skills: Skill[] = [], bodies = new Map<string, string>();
  const locations: { name: string; path: string; checksum: string; files: number; manualOnly: boolean }[] = [];
  for (const bundle of packages.bundles) {
    signal.throwIfAborted();
    const original = packages.skills.find(skill => skill.name === bundle.name);
    if (!original) throw Error("技能说明解析失败：" + bundle.name);
    const installed = await devices.call(task.owner_id, { id: randomUUID(), taskId: task.id, workspaceId: task.workspace_id, runId, tool: "install_skill", args: bundle }, signal);
    if (installed.checksum !== bundle.checksum || typeof installed.baseDir !== "string" || typeof installed.filePath !== "string") throw Error("本机技能包确认信息不匹配");
    skills.push({ ...original, baseDir: installed.baseDir, filePath: installed.filePath });
    bodies.set(bundle.name, Buffer.from(bundle.files.find(file => file.path === (bundle.entryPath || 'SKILL.md'))!.data, "base64").toString("utf8"));
    locations.push({ name: bundle.name, path: installed.filePath, checksum: bundle.checksum, files: bundle.files.length, manualOnly: original.disableModelInvocation });
  }
  return { skills, diagnostics: [], locations, expand: localSkillExpander(skills, bodies) };
}
