import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { executionPath, decodeMount, validateContainerSpec } from '../dist/execution-layout.mjs';
test('unified account directories preserve role and account mount checks',()=>{
  const value=valid();value.mounts=value.mounts.map(m=>({...m,path:m.path.replace(`workspaces/${owner}/${workspace}`,`accounts/${owner}/projects/${workspace}/workspace`)}));
  assert.deepEqual(validateContainerSpec(value).mounts,value.mounts);
  const other=structuredClone(value);other.mounts[1].path=other.mounts[1].path.replace(owner,randomUUID());assert.throws(()=>validateContainerSpec(other),/Cross-account/);
  for(const path of [`accounts/${owner}/state/auth`,`accounts/${owner}/projects/${workspace}/sessions`,`accounts/${owner}/projects/${workspace}/workspace/../sessions`])assert.throws(()=>executionPath(path));
});
import { managedExecution, containerSpec } from '../dist/managed-execution.mjs';
import { sandboxIsolation, deploymentLabels } from '../dist/sandbox-policy.mjs';
const owner = randomUUID(), workspace = randomUUID();
const valid = () => ({ role: 'workspace', name: 'zelos-test-' + randomUUID(), labels: ['zelos.workspace=abcdef123456'],
  mounts: [{ path: `workspaces/${owner}/${workspace}`, target: '/work', readOnly: false }, { path: `workspaces/${owner}/${workspace}/input`, target: '/work/input', readOnly: true }] });

test('deployment grouping preserves the managed execution scope and mount authority', () => {
  const name = 'zelos-test-' + randomUUID();
  const args = env => ['run', '-d', '--name', name, '--label', 'zelos.workspace=abcdef123456', ...sandboxIsolation('workspace', env),
    '--mount', `type=zelos,source=workspaces/${owner}/${workspace},target=/work`,
    '--mount', `type=zelos,source=workspaces/${owner}/${workspace}/input,target=/work/input,readonly`,
    '--entrypoint', 'node', 'fixture-image', '-e', 'setInterval(()=>{},60000)'];
  assert.deepEqual(containerSpec(args({ ZELOS_COMPOSE_PROJECT: 'zelos' })), containerSpec(args({})));
  assert.ok(args({ ZELOS_COMPOSE_PROJECT: 'zelos' }).includes('com.docker.compose.oneoff=True'));
  for (const project of ['../other', 'two groups', 'bad\nlabel']) assert.throws(() => deploymentLabels({ ZELOS_COMPOSE_PROJECT: project }));
});

test('skill execution accepts only a private account scope and immutable image identity',()=>{
 const spec={...valid(),role:'skill',labels:['zelos.skill=abcdef123456'],image:'sha256:'+'a'.repeat(64)};
 spec.mounts.push({path:`skill-runs/${owner}/${randomUUID()}`,target:'/private',readOnly:false});
 assert.doesNotThrow(()=>validateContainerSpec(spec));
 assert.throws(()=>validateContainerSpec({...spec,image:'arbitrary:latest'}));
 assert.throws(()=>validateContainerSpec({...spec,mounts:spec.mounts.map(m=>m.target==='/private'?{...m,path:`skill-runs/${randomUUID()}/${randomUUID()}`}:m)}));
 assert.throws(()=>validateContainerSpec({...spec,mounts:spec.mounts.filter(m=>m.target!=='/work/input')}));
});
test('execution scope rejects traversal, protocol delimiters and raw host authority', () => {
  for (const path of ['/etc', `workspaces/${owner}/../other`, `workspaces/${owner}/a,target=/host`, `workspaces/${owner}\\etc`, `workspaces/${owner}/a\0b`, 'uploads/' + owner]) assert.throws(() => executionPath(path));
  assert.throws(() => decodeMount('type=bind,source=/,target=/host'));
  for (const extra of [{ privileged: true }, { env: {} }, { image: 'evil' }, { owner: randomUUID() }, { command: ['sh'] }]) assert.throws(() => validateContainerSpec({ ...valid(), ...extra }));
  const spec = valid(); spec.mounts[1].path = `workspaces/${randomUUID()}/${workspace}/input`;
  assert.throws(() => validateContainerSpec(spec), /Cross-account/);
});
test('read-only input, file search and installer generation cannot gain broader mounts', () => {
  const spec = valid(); spec.mounts[1].readOnly = false; assert.throws(() => validateContainerSpec(spec));
  const files = valid(); files.role = 'files'; files.labels = ['zelos.files=abcdef123456'];
  assert.throws(() => validateContainerSpec(files)); files.mounts[0].readOnly = true; assert.doesNotThrow(() => validateContainerSpec(files));
  const install = valid(); install.role = 'installer'; install.labels = ['zelos.plugin=abcdef123456']; install.mounts[0].readOnly = true;
  install.mounts.push({ path: `plugins/${owner}/_account`, target: '/account-plugins', readOnly: false });
  assert.throws(() => validateContainerSpec(install));
  const id = randomUUID(), revision = randomUUID(); install.mounts[2] = { path: `plugins/${owner}/_account/${id}/${revision}`, target: `/account-plugins/${id}/${revision}`, readOnly: false };
  assert.doesNotThrow(() => validateContainerSpec(install));
});
test('unknown execution mode never silently selects the legacy backend', () => {
  const previous = process.env.ZELOS_SANDBOX_BROKER_MODE;
  try { process.env.ZELOS_SANDBOX_BROKER_MODE = 'misspelled'; assert.throws(managedExecution, /Unknown/); }
  finally { if (previous === undefined) delete process.env.ZELOS_SANDBOX_BROKER_MODE; else process.env.ZELOS_SANDBOX_BROKER_MODE = previous; }
});
