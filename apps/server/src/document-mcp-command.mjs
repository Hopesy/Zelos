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
  const env = { ...connection.env };
  const cli = documentServiceCommand(kind, runtime);
  const rawOutputRoot = env[`${spec.prefix}_OUTPUT_ROOT`];
  const connectionFile = env[`${spec.prefix}_CONNECTION_FILE`]?.trim();
  const explicitRemoteUrl = (
    env[`${spec.prefix}_BACKEND_URL`] ||
    (env[`${spec.prefix}_TRANSPORT`]?.trim().toLowerCase() === 'http' ? env[`${spec.prefix}_URL`] : '')
  )?.trim();
  for (const suffix of ['_CONNECTION_FILE', '_OUTPUT_ROOT', '_BACKEND_URL', '_TRANSPORT', '_URL']) {
    delete env[`${spec.prefix}${suffix}`];
  }
  const outputRoot = rawOutputRoot ? resolve(root, rawOutputRoot) : join(root, 'output', spec.name);
  if (connectionFile) {
    return {
      ...connection,
      command: process.execPath,
      cwd: root,
      args: [cli, 'mcp', '--transport', 'stdio', '--backend', 'attached', '--connection-file', resolve(root, connectionFile), '--output-root', outputRoot],
      env,
    };
  }
  if (explicitRemoteUrl) {
    if (!env[`${spec.prefix}_BACKEND_TOKEN`] && env[`${spec.prefix}_TOKEN`]?.trim()) {
      env[`${spec.prefix}_BACKEND_TOKEN`] = env[`${spec.prefix}_TOKEN`];
    }
    delete env[`${spec.prefix}_TOKEN`];
    const remoteArgs = [cli, 'mcp', '--transport', 'stdio', '--backend', 'remote', '--url', explicitRemoteUrl, '--input-root', root, '--output-root', outputRoot];
    return { ...connection, command: process.execPath, cwd: root, args: remoteArgs, env };
  }
  return { ...connection, command: process.execPath, cwd: root,
    args: [cli, 'mcp', '--transport', 'stdio', '--backend', 'local',
      '--input-root', root, '--output-root', outputRoot, '--data-dir', join(state, spec.name)],
    env,
  };
}
