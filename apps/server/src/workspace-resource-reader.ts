import { lstat, open, readdir, realpath } from './guarded-fs.mjs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { workspacePath } from './workspace.js';
import type { ResourceSnapshot } from './workspace-resources.js';
import { discoverWorkspaceSkills, skillIgnore } from './workspace-skill-reader.js';
import ignore from 'ignore';
import { resourceSettings, canonicalResourcePath, type PromptRoot } from './workspace-resource-settings.js';
import { readWorkspaceMcp } from './workspace-mcp-reader.js';

export const contextCandidates = ['AGENTS.override.md', 'AGENTS.md', 'AGENTS.MD', 'CLAUDE.md', 'CLAUDE.MD'];
export const promptFilename = /^[\p{L}\p{N}_-]{1,64}\.md$/u;
export const reservedResourceCommands = new Set(['compact', 'reload', 'model', 'thinking', 'tree', 'export', 'import', 'skills', 'mcp', 'settings', 'new']);
export type ResourceAncestry = { cwd: string; boundary: string; guard: (absolutePath: string) => Promise<string>; resourceGuard?: (absolutePath: string) => Promise<string> };
const canonical = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
const inside = (root: string, path: string) => { const rel = relative(root, path); return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel); };

/** Only the executor supplies the ancestry boundary, from existing directory
 * grants. Cloud callers deliberately omit it: server ancestors are not user data. */
export async function readWorkspaceResources(guard: (path: string) => Promise<string>, signal?: AbortSignal, userHome?: string, ancestry?: ResourceAncestry, userAgentsHome = join(homedir(), '.agents'), explicitSkills?: string[]): Promise<ResourceSnapshot> {
  const snapshot: ResourceSnapshot = { version: 5, agents: [], instructions:[],agentDefinitions:[],templates: [], diagnostics: [] };
  const invalid = new Set<string>(), identities = new Map<string, string>(), seen = new Set<string>();
  let total = 0;
  const warn = (path: string, message: string) => { if (snapshot.diagnostics.length < 40) snapshot.diagnostics.push({ path: path.slice(0, 240), message }); };
  const baseGuard = async (path: string) => {
    if (path === '$USER_CLAUDE_CONFIG') {
      if (!userHome) throw Error('个人资源目录未启用');
      const root = dirname(userAgentsHome);
      if (canonical(await realpath(root)) !== canonical(root)) throw Error('个人配置目录位置已变化');
      return workspacePath(root, '.claude.json');
    }
    if (path.startsWith('$USER_CLAUDE/')) {
      if (!userHome) throw Error('个人资源目录未启用');
      const root = join(dirname(userAgentsHome), '.claude');
      if (canonical(await realpath(root)) !== canonical(root)) throw Error('个人技能目录位置已变化');
      return workspacePath(root, path.slice('$USER_CLAUDE/'.length));
    }
    if (path.startsWith('$USER_AGENTS/')) {
      if (!userHome) throw Error('个人资源目录未启用');
      const root = userAgentsHome;
      if (canonical(await realpath(root)) !== canonical(root)) throw Error('个人技能目录位置已变化');
      return workspacePath(root, path.slice('$USER_AGENTS/'.length));
    }
    if (path.startsWith('$ZELOS_HOME/')) {
      if (!userHome) throw Error('个人资源目录未启用');
      if (canonical(await realpath(userHome)) !== canonical(userHome)) throw Error('个人资源目录位置已变化');
      return workspacePath(userHome, path.slice('$ZELOS_HOME/'.length));
    }
    if (path.startsWith('../')) {
      if (!ancestry) throw Error('父目录未授权');
      const target = resolve(ancestry.cwd, path);
      if (!inside(ancestry.boundary, target)) throw Error('父目录未授权');
      return ancestry.guard(target);
    }
    return guard(path);
  };
  const cwd = ancestry?.cwd || dirname(await guard('AGENTS.md'));
  const authorize = async (path: string) => {
    signal?.throwIfAborted();
    if (inside(cwd, path)) {
      const rel = relative(cwd, path).split(sep).join('/');
      return rel ? guard(rel) : ancestry ? ancestry.guard(path) : dirname(await guard('AGENTS.md'));
    }
    for (const root of userHome ? [userHome, userAgentsHome, join(dirname(userAgentsHome), '.claude')] : []) if (inside(root, path)) {
      if (canonical(await realpath(root)) !== canonical(root)) throw Error('个人资源目录位置已变化');
      const rel = relative(root, path).split(sep).join('/');
      return rel ? workspacePath(root, rel) : root;
    }
    if (ancestry?.resourceGuard) return ancestry.resourceGuard(path);
    if (ancestry && inside(ancestry.boundary, path)) return ancestry.guard(path);
    throw Error('额外资源目录未授权');
  };
  const projectPrefixes:string[]=[];
  for(let directory=cwd;;directory=dirname(directory)){
    const prefix=relative(cwd,directory).split(sep).join('/');projectPrefixes.push(prefix?prefix+'/':'');
    if(!ancestry||canonical(directory)===canonical(ancestry.boundary)||dirname(directory)===directory||projectPrefixes.length>=64)break;
    try{await lstat(await ancestry.guard(join(directory,'.git')));break;}catch(error:any){if(error.code!=='ENOENT')break;}
  }
  const settings = await resourceSettings({ guard: baseGuard, authorize, cwd,projectPrefixes,userHome, userAgentsHome, diagnostics: snapshot.diagnostics, signal, explicitSkills });
  const guarded = settings.guard;
  snapshot.settings = settings.versions;
  snapshot.runtimeSettings = settings.runtimeSettings;
  snapshot.executionSettings = settings.executionSettings;
  const projectMcpRoots: {path:string;scope:'project'}[] = [];
  for (let directory = cwd;; directory = dirname(directory)) {
    const prefix = relative(cwd, directory).split(sep).join('/');
    for (const name of ['.mcp.json', '.zelos/mcp.json']) projectMcpRoots.push({path:prefix ? prefix + '/' + name : name,scope:'project'});
    if (!ancestry || canonical(directory) === canonical(ancestry.boundary) || dirname(directory) === directory || projectMcpRoots.length >= 128) break;
    if (!inside(ancestry.boundary, dirname(directory))) break;
  }
  snapshot.mcp = await readWorkspaceMcp(guarded, [
    {path:'.zelos/mcp.local.json',scope:'local'},
    ...(userHome ? [{path:'$USER_CLAUDE_CONFIG',scope:'local' as const,project:cwd,optionalServers:true}] : []),
    ...settings.roots.mcp.filter(root=>root.scope==='project'),
    ...projectMcpRoots,
    ...settings.roots.mcp.filter(root=>root.scope==='user'),
    ...(userHome ? [{path:'$ZELOS_HOME/mcp.json',scope:'user' as const}] : []),
    ...(userHome ? [{path:'$USER_CLAUDE_CONFIG',scope:'user' as const,optionalServers:true}] : []),
  ], snapshot.diagnostics, signal, {...(ancestry ? process.env : {}),...settings.executionSettings.env});
  for(const entry of snapshot.mcp)if(entry.config.command)entry.config.env={...settings.executionSettings.env,...(entry.config.env as Record<string,string>||{})};
  const read = async (path: string, max: number) => {
    signal?.throwIfAborted(); let identity: string | undefined;
    try {
      // NTFS file IDs exceed Number's exact integer range. BigInt prevents
      // unrelated rules from being mistaken for the same file during dedup.
      const target = await guarded(path), before = await lstat(target, { bigint: true });
      identity = `${before.dev}:${before.ino}`;
      if (invalid.has(identity)) return undefined;
      if (!before.isFile() || before.isSymbolicLink()) throw Error('只支持普通文件，不能使用符号链接');
      if (before.size > max || total + Number(before.size) > 256 * 1024) throw Error('资源超出大小限制，请精简后刷新');
      const handle = await open(target, 'r');
      try {
        const info = await handle.stat({ bigint: true });
        if (!info.isFile() || info.ino !== before.ino || info.dev !== before.dev) throw Error('文件在读取时变化，请刷新重试');
        const buffer = Buffer.alloc(max + 1); let used = 0;
        while (used < buffer.length) { signal?.throwIfAborted(); const result = await handle.read(buffer, used, buffer.length - used, used); if (!result.bytesRead) break; used += result.bytesRead; }
        if (used > max || total + used > 256 * 1024) throw Error('资源超出大小限制，请精简后刷新');
        await guarded(path);
        const after = await lstat(target, { bigint: true }), opened = await handle.stat({ bigint: true });
        if (after.ino !== info.ino || after.dev !== info.dev || after.size !== BigInt(used) || after.mtimeNs !== before.mtimeNs || after.ctimeNs !== before.ctimeNs || opened.ctimeNs !== info.ctimeNs) throw Error('文件在读取时变化，请刷新重试');
        const content = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, used)).replace(/^\uFEFF/, '');
        if (content.includes('\0')) throw Error('资源必须为 UTF-8 文本');
        total += used; identities.set(path, identity);
        return { path, content, hash: createHash('sha256').update(content).digest('hex') };
      } finally { await handle.close(); }
    } catch (error: any) {
      if (signal?.aborted) throw error;
      if (identity) invalid.add(identity);
      if (error.code !== 'ENOENT') warn(path, error instanceof TypeError ? '资源必须为 UTF-8 文本' : error.code ? '无法读取该资源，请检查文件访问权限' : error.message);
      return undefined;
    }
  };
  const rule = async (prefix: string) => {
    for (const name of [...contextCandidates,'.zelos/AGENTS.md','.claude/CLAUDE.md','.claude/AGENTS.md']) { const file = await read(prefix + name, 32 * 1024); if (file) return file; }
  };
  const addRule = (file: Awaited<ReturnType<typeof rule>>) => {
    if (!file) return;
    const identity = identities.get(file.path)!;
    if (!seen.has(identity)) { seen.add(identity); snapshot.instructions!.push(file); }
  };
  const scanMarkdown=async(folder:string,accept:(file:NonNullable<Awaited<ReturnType<typeof rule>>>)=>void,recursive=false,depth=0):Promise<void>=>{
    if(depth>12){warn(folder,'资源子目录过深');return;}
    try{const entries=await readdir(await guarded(folder),{withFileTypes:true});
      for(const entry of entries.sort((a,b)=>a.name.localeCompare(b.name))){
        signal?.throwIfAborted();const path=folder+'/'+entry.name;
        if(entry.isSymbolicLink()){warn(path,'资源发现不跟随符号链接');continue;}
        if(entry.isDirectory()&&recursive&&!entry.name.startsWith('.'))await scanMarkdown(path,accept,true,depth+1);
        else if(entry.isFile()&&entry.name.endsWith('.md')){const file=await read(path,32*1024);if(file)accept(file);}
      }
    }catch(error:any){signal?.throwIfAborted();if(error.code!=='ENOENT')warn(folder,'无法读取资源目录');}
  };
  const addInstruction=(file:NonNullable<Awaited<ReturnType<typeof rule>>>)=>{
    if(snapshot.instructions!.length>=192){warn(file.path,'项目规则数量超过容量');return;}addRule(file);
  };
  if (userHome){
    addRule(await rule('$ZELOS_HOME/'));
    addRule(await read('$USER_CLAUDE/CLAUDE.md',32*1024));
    for(const prefix of ['$ZELOS_HOME/','$USER_CLAUDE/'])await scanMarkdown(prefix+'rules',addInstruction,true);
  }
  const directories: { directory?: string; prefix: string; file?: Awaited<ReturnType<typeof rule>> }[] = [{ prefix: '' }];
  if (ancestry) {
    if (!inside(ancestry.boundary, ancestry.cwd)) throw Error('资源继承范围无效');
    directories.length = 0;
    for (let directory = resolve(ancestry.cwd);; directory = dirname(directory)) {
      signal?.throwIfAborted(); await ancestry.guard(directory);
      const path = relative(ancestry.cwd, directory).split(sep).join('/');
      directories.unshift({ directory, prefix: path ? path + '/' : '' });
      if (canonical(directory) === canonical(ancestry.boundary)) break;
      if (directories.length >= 64 || dirname(directory) === directory) throw Error('资源继承目录过深或范围无效');
    }
  }
  for (const entry of directories) entry.file = await rule(entry.prefix);

  // Replicate Pi's nested linked-worktree rule without calling git or allowing
  // .git/commondir pointers to open metadata outside the authorized boundary.
  let shadowed: string | undefined;
  if (ancestry) {
    const metadata = async (path: string) => {
      if (!inside(ancestry.boundary, path)) return undefined;
      const target = await ancestry.guard(path), stat = await lstat(target, { bigint: true });
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4096) return undefined;
      const handle = await open(target, 'r');
      try {
        const opened = await handle.stat({ bigint: true });
        if (opened.ino !== stat.ino || opened.dev !== stat.dev || opened.ctimeNs !== stat.ctimeNs) return undefined;
        const bytes = Buffer.alloc(4097); let used = 0;
        while (used < bytes.length) { signal?.throwIfAborted(); const result = await handle.read(bytes, used, bytes.length - used, used); if (!result.bytesRead) break; used += result.bytesRead; }
        await ancestry.guard(path);
        const after = await lstat(target, { bigint: true }), final = await handle.stat({ bigint: true });
        if (after.ino !== opened.ino || after.dev !== opened.dev || after.ctimeNs !== stat.ctimeNs || final.ctimeNs !== opened.ctimeNs || BigInt(used) !== after.size || used > 4096) return undefined;
        const value = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, used)).trim();
        return value.includes('\0') ? undefined : value;
      }
      finally { await handle.close(); }
    };
    for (const entry of [...directories].reverse()) {
      try {
        const git = await ancestry.guard(join(entry.directory!, '.git')), info = await lstat(git);
        if (info.isDirectory()) break;
        const pointer = (await metadata(git))?.match(/^gitdir:\s*(.+)$/)?.[1];
        if (!pointer) break;
        const gitDir = resolve(entry.directory!, pointer), common = await metadata(join(gitDir, 'commondir'));
        if (!common) break;
        const commonDir = resolve(gitDir, common), main = dirname(commonDir);
        if (!inside(ancestry.boundary, commonDir)) break;
        await ancestry.guard(commonDir);
        if (inside(ancestry.boundary, main) && canonical(join(main, '.git')) === canonical(commonDir) && canonical(main) !== canonical(entry.directory!) && inside(main, entry.directory!) && entry.file)
          shadowed = canonical(join(main, basename(entry.file.path)));
        break;
      } catch (error: any) { signal?.throwIfAborted(); if (error.code === 'ENOENT') continue; break; }
    }
  }
  for (const entry of directories) {
    if (!entry.file || !shadowed || canonical(resolve(ancestry!.cwd, entry.file.path)) !== shadowed) addRule(entry.file);
    const prefix=entry.prefix;
    for(const folder of ['.claude/rules','.zelos/rules'])await scanMarkdown(prefix+folder,addInstruction,true);
    for(const name of ['CLAUDE.local.md','AGENTS.local.md'])addRule(await read(prefix+name,32*1024));
  }
  const roleSeen=new Set<string>();
  for(const folder of [...projectPrefixes.flatMap(prefix=>[prefix+'.zelos/agents',prefix+'.claude/agents']),...(userHome?['$ZELOS_HOME/agents','$USER_CLAUDE/agents']:[])]){
    await scanMarkdown(folder,file=>{
      const identity=identities.get(file.path)!;if(roleSeen.has(identity))return;roleSeen.add(identity);
      if(snapshot.agentDefinitions!.length>=64){warn(file.path,'Agent 定义数量超过容量');return;}
      snapshot.agentDefinitions!.push(file);
    });
  }

  // Pi discovers one project-or-user file for each system prompt slot. A broken
  // project file is diagnosed, rather than silently selecting a user fallback.
  for (const [name, key] of [['SYSTEM.md', 'systemPrompt'], ['APPEND_SYSTEM.md', 'appendSystemPrompt']] as const) {
    let selected: string | undefined;
    for (const prefix of ['.zelos/', '.pi/']) {
      try { await lstat(await guarded(prefix + name)); selected = prefix + name; break; }
      catch (error: any) { if (error.code !== 'ENOENT') { selected = prefix + name; warn(selected, '无法读取系统提示词，请检查路径与权限'); break; } }
    }
    selected ||= userHome ? '$ZELOS_HOME/' + name : undefined;
    if (selected) snapshot[key] = await read(selected, 32 * 1024);
  }
  const promptRoots: PromptRoot[] = [...settings.roots.prompts,
    ...projectPrefixes.flatMap(prefix=>['.zelos/commands','.zelos/prompts','.claude/commands','.pi/prompts'].map(folder=>({...settings.automatic('prompts',prefix+folder,'project'),mode:'auto' as const}))),
    ...(userHome ? ['$ZELOS_HOME/commands','$ZELOS_HOME/prompts','$USER_CLAUDE/commands'].map(path=>({...settings.automatic('prompts',path,'user'),mode:'auto' as const})) : [])];
  const promptSeen = new Set<string>(), promptRanks = new Map<string, number>();
  const prompt = async (path: string, root: PromptRoot) => {
    const key = canonicalResourcePath(await guarded(path));
    if (promptSeen.has(key)) return; promptSeen.add(key);
    if (root.enabled && !await root.enabled(path)) return;
    const name = basename(path);
    if (!name.endsWith('.md')) return;
    if (!promptFilename.test(name) || reservedResourceCommands.has(name.slice(0, -3))) { warn(path, '模板名称不能包含空格、标点或与内置命令重名'); return; }
    if (snapshot.templates.length >= 64) { warn(path, '模板快照最多包含 64 个文件，请精简后刷新'); return; }
    const file = await read(path, 16 * 1024);
    if (file) { snapshot.templates.push(file); promptRanks.set(path, root.rank || 0); }
  };
  const visitPrompts = async (directory: string, root: PromptRoot, matcher = ignore(), depth = 0) => {
    if (depth > 32) throw Error('模板目录过深');
    const target = await guarded(directory), before = await lstat(target, { bigint: true });
    if (!before.isDirectory() || before.isSymbolicLink()) throw Error('模板目录不能使用符号链接');
    const entries = await readdir(target, { withFileTypes: true });
    await guarded(directory); const after = await lstat(target, { bigint: true });
    if (before.dev !== after.dev || before.ino !== after.ino || before.ctimeNs !== after.ctimeNs) throw Error('模板目录在读取时变化');
    await skillIgnore(guarded, directory, root.path, matcher, signal);
    for (const entry of entries) {
      signal?.throwIfAborted();
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const path = directory + '/' + entry.name, rel = path.slice(root.path.length + 1);
      if (matcher.ignores(rel + (entry.isDirectory() ? '/' : ''))) continue;
      if (entry.isSymbolicLink()) { warn(path, '模板发现不跟随符号链接或目录联接'); continue; }
      if (entry.isDirectory()) { if (root.mode === 'directory') await visitPrompts(path, root, matcher, depth + 1); }
      else if (entry.isFile() && entry.name.endsWith('.md')) await prompt(path, root);
    }
  };
  for (const root of promptRoots) {
    try { if (root.mode === 'file') await prompt(root.path, root); else await visitPrompts(root.path, root); }
    catch (error: any) { signal?.throwIfAborted(); if (error.code !== 'ENOENT' || root.mode !== 'auto') warn(root.path, '无法读取模板目录或文件，请检查权限、编码或符号链接'); }
  }
  snapshot.templates.sort((a, b) => promptRanks.get(a.path)! - promptRanks.get(b.path)!);
  const skillRoots = [...settings.roots.skills];
  for (const entry of [...directories].reverse()) {
    for (const folder of ['.zelos', '.claude', '.agents', '.pi']) skillRoots.push({ ...settings.automatic('skills', entry.prefix + folder + '/skills', 'project'), mode: folder === '.agents' ? 'agents' : 'pi' });
    try { await lstat(await guarded(entry.prefix + '.git')); break; }
    catch (error: any) { signal?.throwIfAborted(); if (error.code !== 'ENOENT') { warn(entry.prefix + '.git', '无法确定技能继承边界，请检查目录权限'); break; } }
  }
  if (userHome) skillRoots.push({ ...settings.automatic('skills', '$ZELOS_HOME/skills', 'user'), mode: 'pi' }, { ...settings.automatic('skills', '$USER_CLAUDE/skills', 'user'), mode: 'pi' }, { ...settings.automatic('skills', '$USER_AGENTS/skills', 'user'), mode: 'agents' });
  snapshot.skills = await discoverWorkspaceSkills(guarded, skillRoots, snapshot.diagnostics, signal);
  if (ancestry) await ancestry.guard(ancestry.cwd);
  signal?.throwIfAborted(); return snapshot;
}
