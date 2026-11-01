import assert from 'node:assert/strict';
import { cp, mkdir, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { join, resolve, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { archiveCli } from './cli-archive.mjs';
import { cliDependencies, copyCliDependencies } from './cli-dependencies.mjs';
import { verifyPi } from '../apps/server/scripts/verify-pi.mjs';
import { readDependencyLock, lockedPackage } from './workspace-lock.mjs';
import { npmCliPath } from './package-manager.mjs';

const root = fileURLToPath(new URL('../', import.meta.url)), output = join(root, 'release');
const source = join(root, 'apps/server'), target = join(output, 'cli-win-x64');
const service = join(target, 'resources/service'), runtime = join(target, 'resources/runtime');
assert.equal(process.platform + '-' + process.arch, 'win32-x64');
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const servicePackage = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
assert.equal(pkg.version, servicePackage.version, 'CLI and desktop versions must match');
await stat(join(source, 'dist/cli/runtime.js'));
assert.equal(resolve(target), join(resolve(output), 'cli-win-x64'));
console.log('Preparing clean CLI distribution');
await rm(target, { recursive: true, force: true });
await mkdir(service, { recursive: true });
await mkdir(runtime, { recursive: true });
await mkdir(join(target, 'bin'), { recursive: true });
// Share compiled task-engine modules, without HTTP startup, web assets or business resources.
await cp(join(source, 'dist'), join(service, 'dist'), { recursive: true, filter: file => {
  const path = relative(join(source, 'dist'), file).replaceAll('\\', '/');
  return !/^(?:builtin-skills|skill-runtimes)(?:\/|$)/.test(path) &&
    !/^(?:app|main|api|a2a-api|document-worker|ocr-worker)\.(?:js|mjs)$/.test(path) && !path.endsWith('.map');
} });
for (const name of ['cli-entry.mjs', 'cli-registration.cjs', 'runtime-home.cjs', 'model-configuration.cjs', 'storage-layout.cjs', 'credential-store.cjs']) await cp(join(source, name), join(service, name));
const dependencies = Object.fromEntries(cliDependencies.map(name => [name, servicePackage.dependencies[name]]));
await writeFile(join(service, 'package.json'), JSON.stringify({ name: 'zelos-cli-runtime', version: pkg.version, type: 'module',
  engines: servicePackage.engines, zelos: { distribution: 'cli' }, dependencies }, null, 2));
const dependencyInventory = await copyCliDependencies(source, service);
console.log(`Copied ${dependencyInventory.length} locked runtime packages`);
const sourceLock = await readDependencyLock(source);
const lockedPackages = { '': { name: 'zelos-cli-runtime', version: pkg.version, dependencies, engines: servicePackage.engines } };
for (const dependency of dependencyInventory) {
  const locked = lockedPackage(sourceLock, dependency.name, dependency.version);
  assert.equal(locked?.version, dependency.version, `Installed dependency differs from lock: ${dependency.path}`);
  lockedPackages[dependency.path] = locked;
}
await writeFile(join(service, 'package-lock.json'), JSON.stringify({ name: 'zelos-cli-runtime', version: pkg.version,
  lockfileVersion: 3, requires: true, packages: lockedPackages }, null, 2));
process.env.JITI_FS_CACHE = join(root, '.qa/cli-build-jiti');
await writeFile(join(service, 'pi-runtime.json'), JSON.stringify(await verifyPi(service), null, 2));
await cp(process.execPath, join(runtime, 'node.exe'));
await writeFile(join(runtime, 'version.txt'), process.version + ' (win32-x64)\n');
// Generic extension installation can use the bundled npm, even with no global Node.
await cp(dirname(dirname(npmCliPath())), join(runtime, 'node_modules/npm'), { recursive: true });
for (const command of ['npm', 'npx']) await writeFile(join(runtime, command + '.cmd'), `@echo off\r\n"%~dp0node.exe" "%~dp0node_modules\\npm\\bin\\${command}-cli.js" %*\r\n`);
const cachedLicense = join(root, 'apps/desktop/.stage/runtime/LICENSE.txt');
const cachedVersion = await readFile(join(root, 'apps/desktop/.stage/runtime/version.txt'), 'utf8').catch(() => '');
if (cachedVersion.startsWith(process.version + ' ')) await cp(cachedLicense, join(runtime, 'LICENSE.txt'));
else {
  const response = await fetch('https://raw.githubusercontent.com/nodejs/node/' + process.version + '/LICENSE');
  assert.ok(response.ok, 'Node license download failed'); await writeFile(join(runtime, 'LICENSE.txt'), await response.text());
}
const prepared = spawnSync(process.execPath, [join(root, 'scripts/prepare-executor-tools.mjs'), join(service, 'executor-tools')], { stdio: 'inherit', windowsHide: true });
assert.equal(prepared.status, 0, 'Prepare generic search tools');
await writeFile(join(target, 'bin/zelos.cmd'), '@echo off\r\nsetlocal\r\n"%~dp0..\\resources\\runtime\\node.exe" "%~dp0..\\resources\\service\\cli-entry.mjs" %*\r\nexit /b %errorlevel%\r\n');
for (const action of ['install', 'uninstall'])
  await writeFile(join(target, action + '-cli.cmd'), '@echo off\r\nsetlocal\r\n"%~dp0resources\\runtime\\node.exe" "%~dp0resources\\service\\cli-registration.cjs" ' + action + ' "%~dp0."\r\nexit /b %errorlevel%\r\n');
await writeFile(join(target, 'README.txt'), 'Zelos ' + pkg.version + ' — Windows x64 CLI\n\n解压到固定目录，运行 bin\\zelos.cmd --help。install-cli.cmd 登记用户 PATH；迁移目录后重新登记。uninstall-cli.cmd 清理本目录登记并保留共享配置与会话。\n\n默认与桌面版共用 %USERPROFILE%\\.zelos；ZELOS_HOME 可指定共享目录。沿用桌面当前账号的主、子模型配置。已有桌面登录可直接使用，也可 configure --server <地址> 后 login --email <邮箱> --password-stdin。服务由桌面版或独立后端运行。\n\n  zelos exec --cwd "C:\\项目" --json --skill "C:\\项目\\skills\\SKILL.md" -\n  zelos resume <session-id> -\n\n提示词、Skill、Python、Recad、符号库、字体及 MCP 服务沿用调用方项目已有环境。包内提供 Node、通用文件/命令工具、任务调度和 MCP 客户端。使用 cli-package.json 校验 SHA256。\n');
await archiveCli(root, target, dependencyInventory);
