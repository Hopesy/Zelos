import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

// Keep the fast path free of native display, Office, Python and Docker fixtures.
const smoke = ['pi-compatibility', 'agent-coordination-contract', 'model-protocols'];
const areas = [
  [/a2a|service-|task-|scheduler/, ['a2a-observation-node', 'task-file-references', 'execution-scheduler']],
  [/agent|model|\/pi\/|harness/, ['agent-observation', 'model-headers', 'pi-tool-contract']],
  [/storage|file-|project-/, ['storage-budget', 'file-checkpoints', 'project-contracts']],
  [/cli|acp/, ['cli-acp', 'cli-configuration']],
  [/desktop/, ['desktop-identity', 'desktop-connection']],
  [/plugin|skills\/|scene-/, ['plugin-wire', 'scene-skills']],
];
export function quickScope(paths) {
  const shared = paths.some(path => !/^(apps\/|skills\/|docs\/|.*\.md$)/.test(path));
  const tests = new Set(smoke);
  for (const [pattern, names] of areas) {
    if (shared || paths.some(path => pattern.test(path))) for (const name of names) tests.add(name);
  }
  return {web: shared || paths.some(p => p.startsWith('apps/web/')), tests: [...tests]};
}

const serviceTests = [
  'a2a*', 'agent-coordination-contract', 'agent-observation', 'agent-durability', 'agent-input-attachments',
  'pi-compatibility', 'pi-tool-contract', 'pi-tool-pipeline', 'execution-scheduler', 'executor-admission',
  'project-parallel', 'project-recovery', 'project-scheduling', 'project-contracts', 'service-*',
  'task-storage-admission', 'task-file-references', 'file-checkpoints*', 'storage-budget', 'storage-account-index',
  'model-*', 'auth-password-compat', 'plugin-wire', 'browser-network', 'installer-network',
];

function changedPaths(base) {
  if (!/^[a-f0-9]{40}$/.test(base) || /^0+$/.test(base)) return ['package.json'];
  const diff = execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', base, 'HEAD'],
    {encoding: 'utf8', windowsHide: true});
  return diff.split('\0').filter(Boolean);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const suite = process.argv[2];
  if (!['quick', 'server'].includes(suite)) throw Error('Expected quick or server');
  const scope = suite === 'quick' ? quickScope(changedPaths(process.env.BASE_SHA)) : {tests: serviceTests};
  const run = (args, cwd) => execFileSync(process.execPath, args, {cwd, stdio: 'inherit', windowsHide: true});
  console.log('Selected checks', scope);
  run(['--test', '--test-concurrency=' + (suite === 'quick' ? 2 : 1), '--test-timeout=180000',
    ...scope.tests.map(name => 'test/' + name + '.test.mjs')], 'apps/server');
  if (scope.web) {
    run(['node_modules/vue-tsc/bin/vue-tsc.js', '-b'], 'apps/web');
    run(['--test', 'tests/api-request.test.mjs', 'tests/agent-question.test.mjs', 'tests/agent-recovery.test.mjs'], 'apps/web');
  }
}
