import { createRequire } from 'node:module';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
import { readFileSync } from 'node:fs';
import { documentServicePackages } from './document-service-packages.mjs';

export const documentMcpCommand = 'zelos-document-mcp';
/** Resolve the published bin from its manifest, respecting package exports. */
export function documentServiceCommand(kind, runtime) {
  const spec = documentServicePackages[kind];
  if (!spec) throw Error('无效的文档连接器参数');
  const require = createRequire(runtime ? join(runtime, 'package.json') : import.meta.url);
  let directory = dirname(require.resolve(spec.name + '/mcp'));
  while (true) {
    let manifest;
    try { manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (manifest?.name === spec.name) {
      if (manifest.version !== spec.version) throw Error(`${spec.name} 版本与资源目录不一致，请更新资源包`);
      const bin = manifest.bin?.[spec.name];
      if (typeof bin !== 'string') throw Error(`${spec.name} 缺少命令入口`);
      const command = resolve(directory, bin), local = relative(directory, command);
      if (local.startsWith('..') || isAbsolute(local)) throw Error('文档服务命令超出包目录');
      return command;
    }
    if (dirname(directory) === directory) throw Error('文档服务包清单缺失');
    directory = dirname(directory);
  }
}

// The virtual host command scopes filesystem access; Pi owns the MCP session.
export function resolveDocumentMcp(connection, cwd, runtime, stateDirectory) {
  if (connection.command !== documentMcpCommand) return connection;
  const kind = connection.args?.[0], spec = documentServicePackages[kind];
  if (connection.args?.length !== 1 || !spec) throw Error('无效的文档连接器参数');
  const root = resolve(cwd), state = resolve(stateDirectory || join(root, '.zelos', 'document-services'));
  // Windows capability archives carry the complete interpreter closure. The
  // public CLI checks it; explicit per-connection Python remains authoritative.
  const python = kind === 'cad' && runtime && process.platform === 'win32'
    ? connection.env?.RECAD_PYTHON || join(runtime, 'python', 'python.exe') : undefined;
  return { ...connection, command: process.execPath, cwd: root,
    args: [documentServiceCommand(kind, runtime), 'mcp', '--transport', 'stdio', '--backend', 'local',
      '--input-root', root, '--output-root', join(root, 'output', spec.name), '--data-dir', join(state, spec.name),
      ...(python ? ['--python', python] : [])],
    env: { ...connection.env },
  };
}
