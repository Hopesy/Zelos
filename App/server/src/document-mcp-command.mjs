import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { existsSync } from 'node:fs';

const require = createRequire(import.meta.url);
export const documentMcpCommand = 'zelos-document-mcp';
export function resolveDocumentMcp(connection, cwd) {
  if (connection.command !== documentMcpCommand) return connection;
  const kind = connection.args?.[0], root = resolve(cwd);
  if (connection.args?.length !== 1 || !['pdf', 'cad'].includes(kind)) throw Error('无效的文档连接器参数');
  const windows = process.platform === 'win32';
  const env = { ...connection.env };
  let command, args;
  if (kind === 'pdf') {
    const platforms = { 'win32-x64': 'win32-x64-msvc', 'linux-x64': 'linux-x64-gnu', 'linux-arm64': 'linux-arm64-gnu', 'darwin-x64': 'darwin-x64', 'darwin-arm64': 'darwin-arm64' };
    const platform = platforms[`${process.platform}-${process.arch}`];
    if (!platform) throw Error('当前平台暂不支持 PDF 连接器');
    command = require.resolve(`@sylphx/anymd-${platform}/anymd${windows ? '.exe' : ''}`);
    args = [`--allow-dir=${root}`];
  } else {
    const platforms = { 'win32-x64': 'x86_64-pc-windows-gnu', 'linux-x64': 'x86_64-unknown-linux-gnu', 'linux-arm64': 'aarch64-unknown-linux-gnu', 'darwin-arm64': 'aarch64-apple-darwin' };
    const platform = platforms[`${process.platform}-${process.arch}`];
    if (!platform) throw Error('当前平台暂不支持 CAD 连接器');
    const packagePath = require.resolve('@dmytro-prototypes/dwg-mcp-server/package.json');
    const { version } = require(packagePath);
    command = join(dirname(packagePath), '.native', version, platform, `dwg-mcp-server${windows ? '.exe' : ''}`);
    if (!existsSync(command)) throw Error('CAD 连接器运行文件未准备好，请更新执行环境');
    if (windows) {
      const worker = join(dirname(command), 'dwg-worker-utf8.exe');
      if (!existsSync(worker)) throw Error('CAD 连接器中文路径支持尚未准备好，请更新执行环境');
      env.DWG_WORKER_BIN = worker;
    }
    args = ['--allowed-root', root];
  }
  return { ...connection, command, args, cwd: root, env };
}
