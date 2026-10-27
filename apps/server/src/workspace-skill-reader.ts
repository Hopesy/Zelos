import { lstat, open, readdir } from './guarded-fs.mjs';
import { basename, posix, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import ignore, { type Ignore } from 'ignore';
import { parseFrontmatter } from '@earendil-works/pi-coding-agent';
import { validateDiscoveredSkill, type DiscoveredSkill } from './workspace-skill-snapshot.js';

type Guard = (path: string) => Promise<string>;
type Diagnostic = { path: string; message: string; severity?: 'warning' | 'error' };
export type SkillRoot = { path: string; mode: 'pi' | 'agents' | 'file'; rank?: number; enabled?: (path: string) => Promise<boolean> };
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const ignoreNames = ['.gitignore', '.ignore', '.fdignore'];
const at = (root: string, path: string) => root ? `${root}/${path}` : path;

/** Match Pi's ignore-file prefixes; the caller owns every filesystem boundary. */
export async function skillIgnore(guard: Guard, directory: string, root: string, matcher: Ignore, signal?: AbortSignal) {
  const prefix = directory === root ? '' : directory.slice(root.length + 1) + '/';
  for (const name of ignoreNames) {
    let bytes: Buffer;
    try { bytes = await readSkillBytes(guard, at(directory, name), 64 * 1024, signal); }
    catch (error: any) { signal?.throwIfAborted(); if (error.code === 'ENOENT') continue; throw error; }
    matcher.add(new TextDecoder('utf-8', { fatal: true }).decode(bytes).split(/\r?\n/).flatMap(line => {
      if (!line.trim() || line.trim().startsWith('#') && !line.trim().startsWith('\\#')) return [];
      let pattern = line, negated = false;
      if (pattern.startsWith('!')) { negated = true; pattern = pattern.slice(1); }
      else if (pattern.startsWith('\\!')) pattern = pattern.slice(1);
      if (pattern.startsWith('/')) pattern = pattern.slice(1);
      return [(negated ? '!' : '') + prefix + pattern];
    }));
  }
}

export async function readSkillBytes(guard: Guard, path: string, max: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const target = await guard(path), before = await lstat(target, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink() || before.size > max) throw Error('技能资源必须为大小允许的普通文件，不能使用符号链接');
  const file = await open(target, 'r');
  try {
    const initial = await file.stat({ bigint: true });
    if (initial.dev !== before.dev || initial.ino !== before.ino || initial.ctimeNs !== before.ctimeNs) throw Error('技能文件读取期间发生变化，请刷新重试');
    const buffer = Buffer.alloc(Number(initial.size) + 1); let used = 0;
    while (used < buffer.length) { signal?.throwIfAborted(); const read = await file.read(buffer, used, buffer.length - used, used); if (!read.bytesRead) break; used += read.bytesRead; }
    await guard(path);
    const current = await lstat(target, { bigint: true }), final = await file.stat({ bigint: true });
    if (used !== Number(initial.size) || current.dev !== initial.dev || current.ino !== initial.ino || current.ctimeNs !== initial.ctimeNs || final.ctimeNs !== initial.ctimeNs) throw Error('技能文件读取期间发生变化，请刷新重试');
    return buffer.subarray(0, used);
  } finally { await file.close(); }
}

/** Snapshot skill references together with their definition. Reading a skill
 * never executes its scripts; normal tools and permissions own later execution. */
export async function discoverWorkspaceSkills(guard: Guard, roots: SkillRoot[], diagnostics: Diagnostic[], signal?: AbortSignal) {
  const skills: DiscoveredSkill[] = [], seen = new Set<string>(); let total = 0;
  const ranks = new Map<DiscoveredSkill, number>();
  const report = (path: string, error: unknown, warning = false) => {
    signal?.throwIfAborted();
    if (diagnostics.length < 40) diagnostics.push({ path: path.slice(0, 240), message: String(error instanceof TypeError ? '技能说明或忽略文件必须为 UTF-8 文本' : (error as any)?.code ? '技能资源已变化或无法读取，请检查目录权限后刷新' : (error as any)?.message || error).slice(0, 300), ...(warning ? { severity: 'warning' as const } : {}) });
  };
  const list = async (path: string) => {
    signal?.throwIfAborted(); const target = await guard(path), before = await lstat(target, { bigint: true });
    if (!before.isDirectory() || before.isSymbolicLink()) throw Error('技能目录不能使用符号链接');
    const entries = await readdir(target, { withFileTypes: true }); await guard(path);
    const after = await lstat(target, { bigint: true });
    if (before.dev !== after.dev || before.ino !== after.ino || before.ctimeNs !== after.ctimeNs) throw Error('技能目录读取期间发生变化，请刷新重试');
    return entries;
  };
  const snapshot = async (path: string, source: SkillRoot) => {
    const absolute = resolve(await guard(path)), key = process.platform === 'win32' ? absolute.toLowerCase() : absolute;
    if (seen.has(key)) return; seen.add(key);
    // Remember disabled explicit paths too, so auto discovery cannot re-enable
    // the same file through a different virtual path.
    if (source.enabled && !await source.enabled(path)) return;
    const definition = await readSkillBytes(guard, path, 32 * 1024, signal);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(definition).replace(/^\uFEFF/, '');
    if (text.includes('\0')) throw Error('技能说明必须为 UTF-8 文本');
    const { frontmatter } = parseFrontmatter(text);
    if (typeof frontmatter.description !== 'string' || !frontmatter.description.trim()) {
      if (basename(path) === 'SKILL.md') report(path, '技能缺少 description，未启用', true);
      return;
    }
    const root = posix.dirname(path), files: DiscoveredSkill['files'] = [];
    let bytes = 0;
    const collect = async (directory: string, depth: number) => {
      if (depth > 32) throw Error('技能参考目录过深');
      for (const entry of await list(directory)) {
        // Dependency installations and VCS internals are not portable resources.
        if (['.git', 'node_modules', '.zelos', '.zelos-input', '.zelos-review', '.zelos-preview'].includes(entry.name)) continue;
        const child = at(directory, entry.name);
        if (entry.isSymbolicLink()) throw Error('技能参考文件不能使用符号链接');
        if (entry.isDirectory()) { await collect(child, depth + 1); continue; }
        if (!entry.isFile()) throw Error('技能参考资源必须为普通文件');
        const data = await readSkillBytes(guard, child, 4 * 1024 * 1024, signal);
        bytes += data.length;
        if (bytes > 4 * 1024 * 1024 || total + bytes > 16 * 1024 * 1024 || files.length >= 512) throw Error('技能快照超出传输容量，请精简参考资源后刷新');
        files.push({ path: child.slice(root.length + 1), data: data.toString('base64') });
      }
    };
    await collect(root, 0);
    const requestedEntry = posix.basename(path), copied = files.find(file => file.path === requestedEntry) ||
      (process.platform === 'win32' ? files.find(file => file.path.toLowerCase() === requestedEntry.toLowerCase()) : undefined);
    if (!copied || hash(Buffer.from(copied.data, 'base64')) !== hash(definition)) throw Error('技能说明在读取参考资源时变化，请刷新重试');
    // Windows accepts case variants in explicit file paths. Keep the actual
    // directory-entry spelling so the portable snapshot also works on Linux.
    const entryPath = copied.path, skill: DiscoveredSkill = { path: at(root, entryPath), entryPath, files };
    validateDiscoveredSkill(skill); skills.push(skill); ranks.set(skill, source.rank || 0); total += bytes;
  };
  const visit = async (directory: string, root: string, source: SkillRoot, matcher: Ignore, depth = 0) => {
    if (depth > 32) throw Error('技能目录过深');
    let entries;
    try { entries = await list(directory); await skillIgnore(guard, directory, root, matcher, signal); }
    catch (error: any) { if (depth === 0 && error.code === 'ENOENT') return; report(directory, error); return; }
    const relative = (path: string) => path.slice(root.length + 1);
    const own = entries.find(entry => entry.name === 'SKILL.md');
    if (own && (own.isFile() || own.isSymbolicLink()) && !matcher.ignores(relative(at(directory, own.name)))) {
      try { await snapshot(at(directory, own.name), source); } catch (error) { report(at(directory, own.name), error); }
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const path = at(directory, entry.name), relativePath = relative(path);
      if (entry.isSymbolicLink()) { if (!matcher.ignores(relativePath)) report(path, '技能自动发现不跟随符号链接或目录联接', true); continue; }
      if (entry.isDirectory()) {
        if (!matcher.ignores(relativePath + '/')) await visit(path, root, source, matcher, depth + 1);
      } else if (!matcher.ignores(relativePath) && (entry.name === 'SKILL.md' || entry.name.endsWith('.md') && (source.mode === 'pi' ? directory === root : directory !== root))) {
        try { await snapshot(path, source); } catch (error) { report(path, error); }
      }
    }
  };
  for (const root of roots) {
    if (root.mode === 'file') { try { await snapshot(root.path, root); } catch (error) { report(root.path, error); } }
    else await visit(root.path, root.path, root, ignore());
  }
  return skills.sort((a, b) => ranks.get(a)! - ranks.get(b)!);
}
