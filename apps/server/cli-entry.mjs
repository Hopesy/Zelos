#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

// Shared entry for source, installed desktop, npm and portable CLI distributions.
if (Number(process.versions.node.split('.')[0]) < 24) {
  process.stderr.write('Zelos CLI 需要 Node.js 24 或更高版本，请升级 Node.js 后重试。\n');
  process.exit(2);
}
const service = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
// Storage commands resolve their explicit home themselves. In particular, inspection must
// leave even an absent home untouched and must not initialize unrelated model credentials.
if (!['storage','--version','configuration'].includes(process.argv[2])) {
  const home = require('./runtime-home.cjs').initializeHome();
  require('./model-configuration.cjs').initialize(home.home);
}
const tools = join(service, 'executor-tools');
const pkg = JSON.parse(readFileSync(join(service, 'package.json'), 'utf8'));
const version = pkg.version;
if (process.argv.length === 3 && process.argv[2] === '--version') {
  process.stdout.write(`zelos ${version}\n`);
} else {
  process.env.PATH = [dirname(process.execPath), join(tools, 'bin'), process.env.PATH || ''].join(delimiter);
  if (existsSync(tools)) process.env.PI_CODING_AGENT_DIR = tools;
  const entry = new URL('./dist/cli/main.js', import.meta.url);
  if (!existsSync(entry)) {
    process.stderr.write('Zelos CLI 运行文件缺失，请重新安装；源码环境请运行 npm --prefix apps/server run build\n');
    process.exitCode = 2;
  } else if (process.argv[2] === 'configuration') {
    try{const {configurationQuery}=await import('./dist/cli/configuration-query.js');process.stdout.write(JSON.stringify(await configurationQuery(process.argv.slice(3)))+'\n');}
    catch(error){process.stderr.write(error.message+'\n');process.exitCode=2;}
  } else if (process.argv[2] === 'storage') {
    try { const { storageCommand } = await import('./dist/cli/storage.js'); process.exitCode = await storageCommand(process.argv.slice(3)); }
    catch (error) { process.stderr.write(error.message+'\n'); process.exitCode=2; }
  } else if (['init', 'configure', 'login', 'serve'].includes(process.argv[2])) {
    if (process.argv[2] === 'serve' && pkg.zelos?.distribution === 'cli') {
      process.stderr.write('轻量 CLI 连接已有 Zelos 服务读取共享配置；启动服务请使用桌面版或服务端发行包。\n');
      process.exitCode = 2;
    } else {
    if (process.argv[2] === 'serve') {
      // The packaged service and web assets follow the same relative layout as source.
      process.env.WEB_DIST ??= existsSync(join(service, '../web/index.html')) ? join(service, '../web') : join(service, '../web/dist');
      process.chdir(service);
    }
    const { setupCommand } = await import('./dist/cli/setup.js');
    process.exitCode = await setupCommand(process.argv.slice(2));
    }
  } else await import(entry.href);
}
