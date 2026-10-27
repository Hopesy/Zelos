import './executor/tool-runtime.js';
import { createHash } from 'node:crypto';
import { access, lstat, mkdir, open, readdir, realpath } from './guarded-fs.mjs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createReadToolDefinition, createWriteToolDefinition, createEditToolDefinition, createLsToolDefinition, createFindToolDefinition, createGrepToolDefinition, defineTool, type ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Check } from 'typebox/value';
import { Type } from 'typebox';
import { bufferSnapshot, fileDifference } from './agent-observation.js';
import { workspacePath } from './workspace.js';
import { windowsGlob } from './executor/find.js';
import { readResultMetadata } from './tool-summary.js';
import { managedExecution } from './managed-execution.mjs';
import { isolatedFileTool } from './isolated-file-tools.mjs';

const sdkDist = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
const { resolveToCwd } = await import(pathToFileURL(join(sdkDist, 'core/tools/path-utils.js')).href);
const { detectSupportedImageMimeType } = await import(pathToFileURL(join(sdkDist, 'utils/mime.js')).href);
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const canonical = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path;
type Host = {
  root: string; taskId: string; runId: string; logRoot?: string;
  save: (path: string, bytes: Buffer) => Promise<{ id: string }>;
  emit: (type: string, data: any) => Promise<void>;
};

/** Pi owns schemas, edit preparation, pagination, truncation and image handling.
 * The host owns scoped filesystem access, current-version checks and artifacts.
 * Calls run inside WorkspacesService.withFrozenFiles, including metadata writes. */
export class CloudFileTools {
  private versions = new Map<string, Map<string, string>>();
  release(taskId: string) { this.versions.delete(taskId); }
  private known(taskId: string) {
    let versions = this.versions.get(taskId);
    if (!versions) { versions = new Map(); this.versions.set(taskId, versions); }
    return versions;
  }
  create(host: Host): ToolDefinition<any, any>[] {
    const root = resolve(host.root);
    const guard = async (input: string, writing = false, log = false) => {
      const portable = input.replaceAll('\\', '/');
      if (log && host.logRoot) {
        const logPath = portable.startsWith('/logs/') ? portable.slice(6) : relative(host.logRoot, resolveToCwd(input, root)).replaceAll('\\', '/');
        if (/^[a-f0-9]{64}\/pi-bash-[\w.-]+\.log$/.test(logPath)) {
          if (canonical(await realpath(host.logRoot)) !== canonical(resolve(host.logRoot))) throw Error('命令日志目录位置已变化');
          return workspacePath(host.logRoot, logPath);
        }
      }
      if (/^\/work(?:\/|$)/.test(portable)) input = portable.slice(6) || '.';
      const target = resolveToCwd(input, root), path = relative(root, target).replaceAll('\\', '/');
      if (canonical(await realpath(root)) !== canonical(root)) throw Error('工作空间目录位置已变化');
      if (path === '..' || path.startsWith('../') || path.includes(':') || /[\x00-\x1f]/.test(path)) throw Error('文件路径必须位于当前任务工作空间内');
      if (writing && path.split('/')[0]?.toLowerCase() === 'input') throw Error('输入资料为只读，请另存文件');
      if (writing && /\.(docx|xlsx|pptx|pdf)$/i.test(path)) throw Error('原生写入与编辑仅处理文本，Office/PDF 请使用对应文档工具');
      return path ? workspacePath(root, path) : root;
    };
    const read = async (path: string, signal?: AbortSignal) => {
      signal?.throwIfAborted();
      const target = await guard(path, false, true), before = await lstat(target);
      if (!before.isFile() || before.size > 128 * 1024 * 1024) throw Error('只能读取 128 MB 以内的普通文件');
      const file = await open(target, 'r');
      try {
        const opened = await file.stat();
        if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.size > 128 * 1024 * 1024) throw Error('文件在读取时变化，请重试');
        const bytes = await file.readFile(), after = await file.stat();
        await guard(path, false, true); const current = await lstat(target);
        signal?.throwIfAborted();
        if (after.size !== opened.size || after.mtimeMs !== opened.mtimeMs || after.ctimeMs !== opened.ctimeMs || current.dev !== opened.dev || current.ino !== opened.ino) throw Error('文件在读取时变化，请重试');
        return bytes;
      } finally { await file.close(); }
    };
    const labels: Record<string, string> = { read: '读取文件', write: '写入文件', edit: '编辑文件', ls: '列出目录', find: '查找文件', grep: '搜索内容' };
    // Metadata is taken directly from the installed SDK. Per-call operations
    // below prevent mutable IDs/signals from being shared by concurrent calls.
    const definitions: ToolDefinition<any, any>[] = [createReadToolDefinition(root), createWriteToolDefinition(root), createEditToolDefinition(root), createLsToolDefinition(root), createFindToolDefinition(root), createGrepToolDefinition(root)];
    const tools: ToolDefinition<any, any>[] = definitions.map(definition => ({ ...definition, label: labels[definition.name]!, execute: async (id, raw, signal, update, ctx) => {
      signal?.throwIfAborted();
      const args = structuredClone(raw);
      const prepared: any = (definition.prepareArguments ? await definition.prepareArguments(args) : args) ?? args;
      if (!Boolean(Check(definition.parameters, prepared))) throw Error('工具参数不符合 Pi schema');
      for (const name of ['offset', 'limit', 'context']) if (prepared[name] !== undefined && (!Number.isInteger(prepared[name]) || prepared[name] < (name === 'context' ? 0 : 1))) throw Error(name + ' 必须为有效整数');
      prepared.path = await guard(prepared.path || '.', ['write', 'edit'].includes(definition.name), definition.name === 'read');
      if (['write', 'edit'].includes(definition.name) && prepared.path === root) throw Error('写入目标必须是文件');
      const key = (path: string) => canonical(path);
      let modified = false, saved: { id: string } | undefined, readBytes: Buffer | undefined, readImage = false, entries = 0;
      let detected: { path: string; bytes: Buffer } | undefined;
      const requireVersion = (path: string, bytes: Buffer) => {
        if (this.known(host.taskId).get(key(path)) !== hash(bytes)) throw Error('文件尚未读取或已被其他程序修改，请重新 read 后再修改');
      };
      const write = async (path: string, content: string) => {
        signal?.throwIfAborted();
        const target = await guard(path, true), bytes = Buffer.from(content);
        if (bytes.length > 20 * 1024 * 1024) throw Error('云端单个成果不能超过 20 MB');
        let before: ReturnType<typeof bufferSnapshot> = { exists: false, bytes: 0, text: '' };
        let file, existed = false;
        try {
          const existing = await read(target, signal); existed = true; requireVersion(target, existing); before = bufferSnapshot(existing);
          file = await open(target, 'r+');
          // Recheck the opened file before truncation, rather than trusting a
          // previous pathname read while another writer replaces the file.
          const initial = await file.stat();
          if (!initial.isFile() || initial.size > 128 * 1024 * 1024) throw Error('文件版本已变化，请重新 read');
          const current = await file.readFile(); requireVersion(target, current);
          await guard(target, true);
          const opened = await file.stat(), atPath = await lstat(target);
          if (opened.dev !== atPath.dev || opened.ino !== atPath.ino) throw Error('文件版本已变化，请重新 read');
        } catch (error: any) {
          if (file) { await file.close(); file = undefined; }
          if (error.code !== 'ENOENT') throw error;
          if (existed) throw Error('文件在写入前被删除，请重新核对目标');
          await guard(target, true); signal?.throwIfAborted();
          file = await open(target, 'wx'); modified = true;
        }
        try {
          signal?.throwIfAborted(); modified = true;
          await file.truncate(0);
          let position = 0;
          while (position < bytes.length) { const { bytesWritten } = await file.write(bytes, position, bytes.length - position, position); if (!bytesWritten) throw Error('文件写入未完成'); position += bytesWritten; }
          await file.sync();
        } finally { await file.close(); }
        this.known(host.taskId).set(key(target), hash(bytes));
        const pathName = relative(root, target).split(sep).join('/');
        const change = fileDifference(pathName, before, bufferSnapshot(bytes));
        if (change) await host.emit('file_change', { id, runId: host.runId, change });
        saved = await host.save(pathName, bytes);
        await host.emit('artifact', saved);
      };
      const operations = {
        access: async (path: string) => { signal?.throwIfAborted(); await access(await guard(path, false, definition.name === 'read')); },
        readFile: async (path: string) => {
          const bytes = detected?.path === path ? detected.bytes : await read(path, signal);
          if (definition.name === 'read') readBytes = bytes;
          if (definition.name === 'edit') requireVersion(path, bytes);
          else this.known(host.taskId).set(key(path), hash(bytes));
          return bytes;
        },
        detectImageMimeType: async (path: string) => { detected = { path, bytes: await read(path, signal) }; const mime = detectSupportedImageMimeType(detected.bytes); readImage = !!mime; return mime; },
        writeFile: write,
        mkdir: async (path: string) => { signal?.throwIfAborted(); await mkdir(await guard(path, true), { recursive: true }); },
      };
      const tool: ToolDefinition<any, any> = definition.name === 'read' ? createReadToolDefinition(root, { operations })
        : definition.name === 'write' ? createWriteToolDefinition(root, { operations })
          : definition.name === 'edit' ? createEditToolDefinition(root, { operations })
            : definition.name === 'grep' ? createGrepToolDefinition(root, { operations: {
              isDirectory: async path => (await lstat(await guard(path))).isDirectory(),
              readFile: async path => (await read(await guard(path), signal)).toString('utf8'),
            } }) : definition.name === 'find' ? createFindToolDefinition(root, process.platform === 'win32' ? { operations: {
              exists: async path => { try { await lstat(await guard(path)); return true; } catch (error: any) { if (error.code === 'ENOENT') return false; throw error; } },
              glob: async (pattern, path, options) => windowsGlob(pattern, await guard(path), options.limit, signal || new AbortController().signal),
            } } : undefined) : createLsToolDefinition(root, { operations: {
              exists: async path => { try { await lstat(await guard(path)); return true; } catch (error: any) { if (error.code === 'ENOENT') return false; throw error; } },
              stat: async path => { const stat = await lstat(await guard(path)); if (canonical(path) !== canonical(prepared.path)) entries++; return stat; }, readdir: async path => readdir(await guard(path)),
            } });
      try {
        // Keep model-facing file paths relative to the same /work directory as
        // shell commands. Task-private logs retain their guarded physical path.
        const relativePath = relative(root, prepared.path);
        const input = !relativePath.startsWith('..') && !relativePath.includes(':') ? { ...prepared, path: relativePath || '.' } : prepared;
        const result = managedExecution() && ['grep', 'find'].includes(definition.name)
          ? await isolatedFileTool(root, definition.name, input, signal)
          : await tool.execute(id, input, signal, update, { ...ctx, cwd: root });
        if (readBytes) result.details = { ...result.details, zelosRead: readResultMetadata(readBytes, readImage, prepared) };
        if(readBytes&&readImage)result.details={...result.details,visualSource:{sha256:createHash('sha256').update(readBytes).digest('hex'),path:input.path}};
        if (definition.name === 'ls') result.details = { ...result.details, zelosEntries: entries };
        if (definition.name === 'write') result.details = { ...result.details, zelosWriteBytes: Buffer.byteLength(prepared.content, 'utf8') };
        if (saved) result.content.push({ type: 'text', text: `已登记成果，文件 ID: ${saved.id}，用户可以下载。` });
        return result;
      } catch (cause) {
        if (modified) throw Object.assign(Error('文件可能已修改，但执行或成果登记未确认完成；请先核对文件，不能自动重复写入', { cause }), { code: 'EXECUTION_UNCERTAIN' });
        throw cause;
      }
    } }));
    const publish = defineTool({ name: 'publish_file', label: '登记成果', description: '将命令生成的工作空间文件登记为可下载成果，保留当前文件快照。path 与 read/write/bash 使用相同工作目录。',
      parameters: Type.Object({ path: Type.String({ minLength: 1, maxLength: 240 }) }),
      execute: async (_id, args, signal) => {
        const path = await guard(args.path), bytes = await read(path, signal);
        if (bytes.length > 20 * 1024 * 1024) throw Error('云端单个成果不能超过 20 MB');
        signal?.throwIfAborted();
        try {
          const file = await host.save(relative(root, path).split(sep).join('/'), bytes);
          await host.emit('artifact', file); await host.emit('artifact_present', { fileIds: [file.id], runId: host.runId });
          return { content: [{ type: 'text', text: JSON.stringify({ fileId: file.id, path: args.path, hash: hash(bytes) }) }], details: {} };
        } catch { throw Object.assign(Error('成果登记未确认，请先核对已有成果，不能自动重复登记'), { code: 'EXECUTION_UNCERTAIN' }); }
      },
    });
    return [...tools, publish];
  }
}
