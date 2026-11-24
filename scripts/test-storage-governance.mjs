import { mkdir, mkdtemp, rm, realpath, lstat } from 'node:fs/promises';
import { join, relative, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { inspectStorage } from '../apps/server/src/storage-inventory.mjs';

// Reusable verification entry; all process data stays in the project-owned temporary namespace.
const repository = fileURLToPath(new URL('../', import.meta.url));
// Keep the capsule prefix short: real Windows interpreters still exercise
// MAX_PATH-sensitive sibling imports beneath the full desktop state layout.
const temporary = join(repository, '.Zelos-temp');
const budgetBytes = 128 * 1024 * 1024;
let observedPeakBytes = 0;
let tests = ['storage-inventory', 'storage-budget', 'storage-ledger', 'storage-execution', 'storage-resources', 'storage-gc', 'storage-resource-lifecycle', 'storage-maintenance', 'storage-history', 'storage-roots', 'storage-writes', 'storage-workspace', 'storage-subtask', 'resource-preparation-locks', 'capability-artifacts', 'builtin-capabilities', 'desktop-native-runtime', 'runtime-home'];
if (process.argv.includes('--consumers')) tests.push('documents', 'local-documents', 'skill-runtime-resources', 'local-space-binding', 'cli');
tests.push('storage-desktop', 'runtime-storage', 'executor-admission', 'local-executor');
tests.push('agent-coordination-contract', 'agent-durability', 'project-sources', 'project-delivery');
tests.push('storage-owned-write', 'file-checkpoints', 'file-checkpoints-api', 'storage-checkpoints', 'project-output');
tests.push('native-process-owner','local-skills');
tests.push('sqlite-catalog-upgrade','device-receipt-lifecycle','account-backup','local-command-logs');
tests.push('execution-release','agent-completion-review','executor-search','device-execution');
tests.push('task-management','agent-coordination','project-recovery');
tests.push('execution-run-authority');
tests.push('storage-tool-output','project-preview','local-preview');
tests.push('storage-emergency');
tests.push('storage-process','local-render','mcp','mcp-native');
tests.push('desktop-browser','browser-download-storage','browser-contract','browser-agent');
tests.push('plugin-storage','harness-large-wire','harness-enterprise-models','harness-cached-transport','harness-http-proxy','harness-temporary');
tests.push('harness-output-recovery','digitize-delivery');
tests.push('harness-audit-regressions');
tests.push('harness-virtual-maintenance','pi-harness-conformance');
tests.push('desktop-update','storage-update');
tests.push('storage-process-resources');
tests.push('native-shell');
tests.push('native-tools');
tests.push('storage-account-index','storage-root-migration');
tests.push('storage-root-copy','task-file-references');
tests.push('storage-home-migration','storage-control-migration','storage-account-recovery','storage-pressure','task-storage-admission','storage-pressure-ui','storage-metrics','storage-device','fixture-link');
const only=process.argv.slice(2).find(value=>value.startsWith('--only='))?.slice(7).split(',');
const pattern=process.argv.slice(2).find(value=>value.startsWith('--pattern='))?.slice(10);
const pi=process.argv.includes('--pi');
if (process.argv.slice(2).some(value => value !== '--consumers'&&value!=='--pi'&&!value.startsWith('--only=')&&!value.startsWith('--pattern='))||only?.some(value=>!tests.includes(value))||pattern!==undefined&&(!pattern||!only)||pi&&(only||process.argv.includes('--consumers'))) throw Error('支持 --consumers、--only=<已知测试名,测试名> [--pattern=<完整测试名称正则>]，或独立 --pi');
if(pi&&!process.env.npm_execpath)throw Error('Pi 预算验收通过 pnpm run test:storage-governance --pi 启动');
if(only)tests=tests.filter(value=>only.includes(value));
await mkdir(temporary, { recursive: true });
const directory = await mkdtemp(join(temporary, 'st-'));
try {
  for (const args of pi?[
    [process.env.npm_execpath,'run','verify:pi'],
    [process.env.npm_execpath,'run','test:pi'],
  ]:[
    ...(tests.some(name=>name!=='account-backup')?[['--test', '--test-concurrency=1',...(pattern?['--test-name-pattern',pattern]:[]), ...tests.filter(name=>name!=='account-backup').map(name => `apps/server/test/${name}.test.mjs`)]]:[]),
    ...(tests.includes('account-backup')?[['--test','--test-name-pattern','backup preserves account sources','apps/server/test/account-packages.test.mjs']]:[]),
    ['--test', '--test-name-pattern', 'manual and automatic cleanup', 'apps/server/test/sqlite-storage.test.mjs'],
  ]) {
    const child = spawn(process.execPath, args, { cwd: repository,
      env: { ...process.env, TEMP: directory, TMP: directory, TMPDIR: directory, ZELOS_TEST_TEMP: directory },
      stdio: 'inherit', windowsHide: true, detached: process.platform !== 'win32' });
    let checking = null, violation = null, stopped = false;
    const timer = setInterval(() => {
      if (checking || stopped) return;
      checking = inspectStorage(directory, { kind: 'development', maxEntries: 25000, timeoutMs: 2000 }).then(report => {
        observedPeakBytes = Math.max(observedPeakBytes, report.bytes);
        if (report.bytes > budgetBytes || report.stopReason === 'entry-limit') violation = '测试数据超过128MiB或25000个条目的预算';
        if (violation && child.exitCode === null && child.signalCode === null) {
          if (process.platform === 'win32') execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
          else process.kill(-child.pid, 'SIGKILL');
        }
      }).catch(error => { violation ||= error.message; }).finally(() => { checking = null; });
    }, 1000); timer.unref();
    let code;
    try { [code] = await once(child, 'exit'); }
    finally { stopped = true; clearInterval(timer); await checking; }
    if (violation) throw Error(violation);
    if (code !== 0) { process.exitCode = code || 1; break; }
  }
} finally {
  const path = resolve(directory), rel = relative(resolve(temporary), path);
  if (!rel || rel.startsWith('..') || isAbsolute(rel) || (await lstat(path)).isSymbolicLink() || (await realpath(path)).toLowerCase() !== path.toLowerCase()) throw Error('测试数据回收路径校验失败');
  await rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  process.stdout.write(JSON.stringify({ storageTestBudget: { limitBytes: budgetBytes, observedPeakBytes, ownedRunRemoved: true } }) + '\n');
}
