import { createHash } from 'node:crypto';
import { lstat } from './guarded-fs.mjs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { minimatch } from 'minimatch';
import { z } from 'zod';
import { readSkillBytes, type SkillRoot } from './workspace-skill-reader.js';
import { workspacePath } from './workspace.js';
import {harnessSettingsSchema,mergeHarnessSettings,type HarnessSettings} from './harness-settings.js';

const sdkDist = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
const { resolvePath } = await import(pathToFileURL(join(sdkDist, 'utils/paths.js')).href);
const entries = z.array(z.string().min(1).max(4096)).max(512).default([]);
const schema = harnessSettingsSchema.partial().extend({ skills: entries, prompts: entries, mcp: entries }).strip();
const posix = (path: string) => path.split(sep).join('/');
export const canonicalResourcePath = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
const patternEntry = (value: string) => /^[!+-]/.test(value) || /[*?]/.test(value);
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
type Diagnostic = { path: string; message: string; severity?: 'warning' | 'error' };
type Guard = (path: string) => Promise<string>;
type Settings = { skills: string[]; prompts: string[]; mcp: string[]; valid: boolean } & HarnessSettings;
type SettingsPath = '.zelos/settings.local.json' | '.zelos/settings.json' | '.pi/settings.json' | '$ZELOS_HOME/settings.json';
export type PromptRoot = Pick<SkillRoot, 'path' | 'enabled' | 'rank'> & { mode: 'file' | 'directory' | 'auto' };

// Keep Pi's selection semantics separate from discovery: plain globs only
// filter explicit paths, + and - are exact matches, and - always wins.
export function resourceEnabled(path: string, values: string[], base: string, automatic = false) {
  const patterns = values.filter(value => automatic ? /^[!+-]/.test(value) : patternEntry(value));
  const candidates = [posix(relative(base, path)), posix(path)];
  const names = [basename(path)];
  if (basename(path) === 'SKILL.md') { candidates.push(posix(relative(base, dirname(path))), posix(dirname(path))); names.push(basename(dirname(path))); }
  const matches = (pattern: string, exact = false) => {
    const normalized = posix(exact && (pattern.startsWith('./') || pattern.startsWith('.\\')) ? pattern.slice(2) : pattern);
    return exact ? candidates.includes(normalized) : [...candidates, ...names].some(value => minimatch(value, normalized));
  };
  const includes = patterns.filter(value => !/^[!+-]/.test(value));
  let enabled = !includes.length || includes.some(value => matches(value));
  if (patterns.some(value => value.startsWith('!') && matches(value.slice(1)))) enabled = false;
  if (patterns.some(value => value.startsWith('+') && matches(value.slice(1), true))) enabled = true;
  if (patterns.some(value => value.startsWith('-') && matches(value.slice(1), true))) enabled = false;
  return enabled;
}

/** Settings contribute data paths only. They never authorize a directory or
 * load executable extensions/packages. Virtual paths keep machine paths out
 * of the portable snapshot; every access rechecks the supplied authorization. */
export async function resourceSettings(options: { guard: Guard; authorize: Guard; cwd: string; userHome?: string; userAgentsHome: string; diagnostics: Diagnostic[]; signal?: AbortSignal }) {
  const { signal, diagnostics } = options;
  const report = (path: string, message: string) => { if (diagnostics.length < 40) diagnostics.push({ path: path.slice(0, 240), message }); };
  const versions: { path: SettingsPath; hash: string }[] = [];
  const settings = async (path: SettingsPath): Promise<Settings> => {
    try {
      const bytes = await readSkillBytes(options.guard, path, 64 * 1024, signal);
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
      const value = schema.parse(JSON.parse(text));
      // Unrelated desktop/server preferences neither travel to the model nor
      // invalidate resource snapshots. The settings file is never rewritten.
      versions.push({ path, hash: digest(JSON.stringify(value)) });
      return { ...value, valid: true };
    } catch (error: any) {
      signal?.throwIfAborted();
      if (error.code === 'ENOENT') return { skills: [], prompts: [], mcp: [], valid: true };
      report(path, '无法读取资源配置，请检查 JSON 格式、skills/prompts/mcp 字符串列表及文件权限');
      return { skills: [], prompts: [], mcp: [], valid: false };
    }
  };
  const configs: { path: SettingsPath; scope: 'project' | 'user'; base: string; config: Settings }[] = [];
  for (const path of ['.zelos/settings.local.json', '.zelos/settings.json', '.pi/settings.json', ...(options.userHome ? ['$ZELOS_HOME/settings.json'] : [])] as SettingsPath[]) {
    const scope = path.startsWith('$') ? 'user' : 'project';
    configs.push({ path, scope, base: scope === 'user' ? options.userHome! : join(options.cwd, dirname(path)), config: await settings(path) });
  }
  const aliases = new Map<string, string>();
  const guard: Guard = async path => {
    const match = /^(\$(?:PROJECT|USER)_RESOURCES\/[a-f0-9]{16}\/[^/]+)(?:\/(.*))?$/.exec(path);
    if (!match) return options.guard(path);
    const root = aliases.get(match[1]!); if (!root) throw Error('资源配置路径无效');
    await options.authorize(root);
    const target = match[2] ? await workspacePath(root, match[2]) : root;
    return options.authorize(target);
  };
  const roots: { skills: SkillRoot[]; prompts: PromptRoot[]; mcp: { path: string; scope: 'project' | 'user' }[] } = { skills: [], prompts: [], mcp: [] };
  for (const { scope, config, base, path: configPath } of configs) {
    for (const type of ['skills', 'prompts', 'mcp'] as const) for (const [index, value] of (type === 'mcp' ? [...config[type].entries()].reverse() : config[type].entries())) {
      if (patternEntry(value)) continue;
      try {
        signal?.throwIfAborted();
        if (!value.trim() || /[\x00-\x1f]/.test(value)) throw Error();
        if (value.trim().startsWith('~') && !options.userHome) throw Error();
        const absolute = resolvePath(value, base, { homeDir: dirname(options.userAgentsHome), trim: true });
        const checked = await options.authorize(absolute), info = await lstat(checked);
        if (info.isSymbolicLink() || !info.isFile() && !info.isDirectory()) throw Error();
        const root = info.isFile() ? dirname(absolute) : absolute;
        const alias = `$${scope.toUpperCase()}_RESOURCES/${digest(canonicalResourcePath(root)).slice(0, 16)}/${basename(root) || 'resources'}`;
        if (alias.includes('\\') || alias.includes(':')) throw Error();
        aliases.set(alias, root);
        const path = alias + (info.isFile() ? '/' + basename(absolute) : '');
        const common = { path, rank: scope === 'project' ? 0 : 2, enabled: async (candidate: string) => resourceEnabled(await guard(candidate), config[type], base) };
        if (type === 'skills') roots.skills.push({ ...common, mode: info.isFile() ? 'file' : 'pi' });
        else if (type === 'prompts') roots.prompts.push({ ...common, mode: info.isFile() ? 'file' : 'directory' });
        else { if (!info.isFile()) throw Error(); roots.mcp.push({ path, scope }); }
      } catch {
        signal?.throwIfAborted(); report(configPath, `${type} 第 ${index + 1} 项路径不存在、未授权或不是普通文件/目录`);
      }
    }
  }
  const automatic = (type: 'skills' | 'prompts', path: string, scope: 'project' | 'user') => {
    const sources = configs.filter(value => value.scope === scope);
    return { path, rank: scope === 'project' ? 1 : 3, enabled: async (candidate: string) => {
      for (const {config} of sources) if (!config.valid || !resourceEnabled(await guard(candidate), config[type], dirname(await guard(path)), true)) return false;
      return true;
    } };
  };
  const runtime=(value:Settings)=>{const {skills,prompts,mcp,valid,...settings}=value;return settings;};
  const runtimeSettings = [...configs].reverse().reduce((current, value) => mergeHarnessSettings(current, runtime(value.config)), {} as HarnessSettings);
  return { guard, roots, automatic, versions, runtimeSettings };
}
