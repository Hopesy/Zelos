const fs = require('node:fs/promises');
const { join, relative, resolve, basename } = require('node:path');
const { homedir } = require('node:os');
const { createHash } = require('node:crypto');
const { parse: parseToml } = require('smol-toml');
const runtime = require('./runtime-home.cjs');
const digest = value => createHash('sha256').update(value).digest('hex');
const ignored = new Set(['node_modules', '.git', '.system', '__pycache__', '.venv']);

function createLocalResources({ home, userHome = homedir() }) {
  let known = new Map();
  async function text(path, max = 1024 * 1024) {
    const stat = await fs.lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > max) throw Error('文件格式或大小不受支持');
    return fs.readFile(path, 'utf8');
  }
  async function list() {
    const { skillPackageLimits } = await import('./dist/skill-package-limits.mjs');
    const items = [], errors = [], next = new Map();
    const add = (item, privateData) => { const id = digest(item.path + ':' + item.name).slice(0, 24); items.push({ ...item, id }); next.set(id, privateData); };
    const sources = [{ name: 'Zelos', path: home }, { name: 'Codex', path: join(userHome, '.codex') }, { name: 'Claude', path: join(userHome, '.claude') }];
    let visited = 0;
    const scan = async (directory, source, depth) => {
      if (depth < 0 || ++visited > 2000) return;
      const stat = await fs.lstat(directory).catch(() => null);
      if (!stat?.isDirectory() || stat.isSymbolicLink()) return;
      const manifest = join(directory, 'SKILL.md');
      try {
        const content = await text(manifest, skillPackageLimits.maxFileBytes);
        const name = content.match(/^name:\s*["']?([a-z0-9]+(?:-[a-z0-9]+)*)["']?\s*$/m)?.[1];
        if (!name) throw Error('SKILL.md 缺少有效的 name');
        const description = (content.match(/^description:\s*(.+)$/m)?.[1] || '').replace(/^["']|["']$/g, '').slice(0, 240);
        add({ kind: 'skill', name, description, source, path: directory, version: digest(content).slice(0, 12) }, { kind: 'skill', name, directory }); return;
      } catch (e) { if (e.code !== 'ENOENT') { errors.push({ path: manifest, message: e.message }); return; } }
      for (const entry of (await fs.readdir(directory, { withFileTypes: true })).sort((a,b) => a.name.localeCompare(b.name))) {
        if (entry.isDirectory() && !ignored.has(entry.name) && !entry.name.startsWith('.')) await scan(join(directory, entry.name), source, depth - 1);
      }
    };
    for (const source of sources) {
      await scan(join(source.path, 'skills'), source.name, 1);
      await scan(join(source.path, 'plugins'), source.name + ' 插件', 5);
    }
    for (const config of [
      { source: 'Zelos', path: join(home, 'mcp.json'), kind: 'json' },
      { source: 'Claude', path: join(userHome, '.claude.json'), kind: 'json' },
      { source: 'Codex', path: join(userHome, '.codex', 'config.toml'), kind: 'toml' },
    ]) {
      try {
        const content = await text(config.path, 4 * 1024 * 1024), data = config.kind === 'toml' ? parseToml(content) : JSON.parse(content);
        for (const [name, value] of Object.entries(data.mcpServers || data.mcp_servers || {})) {
          if (!value || typeof value !== 'object') continue;
          const transport = value.url ? 'http' : value.command ? 'stdio' : null;
          if (!transport) continue;
          // Authentication remains owned by the source application. Import only connection structure.
          const secrets = Object.keys(value.headers || value.http_headers || value.env || {});
          if (value.bearer_token_env_var) secrets.push('Authorization');
          if (value.env_http_headers) secrets.push(...Object.keys(value.env_http_headers));
          const cleanArgs = Array.isArray(value.args) ? value.args.map((arg, i, args) => /(?:token|secret|password|api[-_]key)/i.test(args[i - 1] || '') ? '' : String(arg).replace(/((?:token|secret|password|api[-_]key)=)[^\s]+/ig, '$1')) : [];
          const connection = transport === 'http' ? { transport, url: value.url, headers: Object.fromEntries(secrets.map(k => [k, ''])) } : { transport, command: value.command, args: cleanArgs, env: Object.fromEntries(secrets.map(k => [k, ''])) };
          add({ kind: 'mcp', name, description: transport === 'http' ? '远程 MCP 服务' : '本机 MCP 命令', source: config.source, path: config.path, requiredSecretKeys: secrets }, { kind: 'mcp', name, connection });
        }
      } catch (e) { if (e.code !== 'ENOENT') errors.push({ path: config.path, message: '配置无法解析，请检查文件格式' }); }
    }
    known = next;
    return { items, errors, skillsDir: join(home, 'skills'), pluginsDir: join(home, 'plugins') };
  }
  async function prepare(id) {
    const item = known.get(id);
    if (!item) throw Error('本地资源列表已变化，请刷新后重试');
    if (item.kind === 'mcp') return structuredClone(item);
    const { skillPackageLimits } = await import('./dist/skill-package-limits.mjs');
    let bytes = 0; const files = [];
    const walk = async directory => {
      const info = await fs.lstat(directory);
      if (!info.isDirectory() || info.isSymbolicLink()) throw Error('技能目录不能使用符号链接');
      for (const entry of (await fs.readdir(directory, { withFileTypes: true })).sort((a,b) => a.name.localeCompare(b.name))) {
        if (ignored.has(entry.name) || entry.name.startsWith('.')) continue;
        const path = join(directory, entry.name), info = await fs.lstat(path);
        if (info.isSymbolicLink()) throw Error('技能文件不能使用符号链接');
        if (info.isDirectory()) await walk(path);
        else if (info.isFile()) {
          bytes += info.size;
          if (bytes > skillPackageLimits.maxBytes || info.size > skillPackageLimits.maxFileBytes || files.length >= skillPackageLimits.maxFiles)
            throw Error('技能包最多 512 个文件、合计 4 MiB');
          const data = await fs.readFile(path); if (data.length !== info.size) throw Error('技能文件发生变化，请重新导入');
          files.push({ path: relative(item.directory, path).split('\\').join('/'), data: data.toString('base64') });
        }
      }
    };
    await walk(item.directory);
    return { kind: 'skill', name: item.name, files, source: item.directory };
  }
  function record({ origin, owner, id, name, source, files }) {
    const file = join(home, 'plugins', 'installed.json');
    const registry = runtime.json(file, { version: 1, entries: [] });
    const account = digest(origin + ':' + owner), checksum = digest(JSON.stringify(files));
    registry.entries = registry.entries.filter(item => item.account !== account || item.name !== name);
    registry.entries.push({ account, name, id, source, checksum, importedAt: new Date().toISOString() });
    runtime.atomicJson(file, registry);
  }
  return { list, prepare, record };
}
module.exports = { createLocalResources };
