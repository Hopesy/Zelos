import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm,realpath,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {join,resolve,relative} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {load} from 'js-yaml';
import {quickScope} from '../../scripts/ci-checks.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url)),run=promisify(execFile);
const hash=value=>createHash('sha256').update(value).digest('hex');

const workflow = async name => load(await readFile(join(root,'.github/workflows',name+'.yml'),'utf8'));

test('quick checks cover touched areas without pulling native test environments',async()=>{
 const scope=quickScope(['apps/server/src/a2a/router.ts']);
 assert.ok(scope.tests.includes('a2a-observation-node'));
 assert.ok(!scope.web && !scope.tests.includes('desktop-identity'));
 assert.ok(quickScope(['apps/web/src/app.ts']).web);
 const shared=quickScope(['pnpm-lock.yaml']);
 assert.ok(shared.web && shared.tests.includes('cli-acp') && shared.tests.includes('desktop-identity'));
 const quick=await workflow('quick-checks');
 assert.equal(quick.concurrency['cancel-in-progress'],true);
 assert.doesNotMatch(JSON.stringify(quick.jobs),/prepare-runtime\.sh (drawing|graphics)|build-push-action/);
});

test('only explicit publication can push the verified server image',async()=>{
 const {on,permissions,jobs}=await workflow('server-release');
 assert.deepEqual(Object.keys(on),['workflow_dispatch']);
 assert.equal(on.workflow_dispatch.inputs.publish.default,false);
 assert.deepEqual(permissions,{contents:'read'});
 assert.equal(jobs.publish.needs,'verify');
 assert.match(jobs.publish.if,/inputs\.publish/);
 assert.equal(jobs.publish.permissions.packages,'write');
 const checks=jobs.verify.steps.map(s=>s.run || s.uses).join('\n');
 assert.match(checks,/git merge-base --is-ancestor/);
 assert.match(checks,/verify-app-agent\.mjs/);
 assert.match(checks,/verify-managed-execution\.mjs/);
 assert.doesNotMatch(checks,/docker push|docker\/login-action/);
 assert.equal(jobs.publish.env.EXPECTED,'${{ needs.verify.outputs.image-id }}');
 assert.doesNotMatch(JSON.stringify(jobs.publish.steps),/docker build|build-push-action/);
});

test('formal releases wait for the full regression of the exact tag commit',async()=>{
 const {jobs}=await workflow('release');
 assert.equal(jobs.regression.uses,'./.github/workflows/full-regression.yml');
 assert.ok(jobs.images.needs.includes('regression'));
 const gate=jobs.images.steps.findIndex(s=>s.env?.TESTED===jobs.regression.with.revision);
 assert.ok(gate>=0 && gate<jobs.images.steps.findIndex(s=>s.uses?.startsWith('docker/login-action')));
});

test('immutable source runtime has a tracked index matching its published checksum and file bytes',async()=>{
 const base=join(root,'skills/extract-terminal-strip-drawings'),path=join(base,'runtime/runtime-manifest.json');
 const descriptor=JSON.parse(await readFile(join(base,'runtime.json'),'utf8')),index=JSON.parse(await readFile(path,'utf8'));
 assert.equal(index.checksum,descriptor.checksum);assert.equal(hash(JSON.stringify(index.files)),descriptor.checksum);
 await run('git',['ls-files','--error-unmatch','--',relative(root,path)],{cwd:root,windowsHide:true});
 for(const [name,expected]of Object.entries(index.files))assert.equal(hash(await readFile(join(base,'runtime',name))),expected,name);
});

test('CI initializes canonical isolated homes and temporary directories for child processes',async t=>{
 const work=await mkdtemp(join(tmpdir(),'zelos-ci-contract-'));t.after(()=>rm(work,{recursive:true,force:true}));const envFile=join(work,'job.env');
 await writeFile(join(work,'package.json'),JSON.stringify({type:'module'}));
 await run(process.execPath,[join(root,'scripts/prepare-ci-tests.mjs'),'fixture'],{cwd:work,env:{...process.env,RUNNER_TEMP:work,GITHUB_ENV:envFile},windowsHide:true});
 const env=Object.fromEntries((await readFile(envFile,'utf8')).trim().split('\n').map(line=>{const i=line.indexOf('=');return [line.slice(0,i),line.slice(i+1)];}));
 for(const name of ['TEMP','TMP','TMPDIR','ZELOS_TEST_TEMP','ZELOS_HOME','ZELOS_USER_DATA','ZELOS_TEST_USER_HOME','XDG_CONFIG_HOME','XDG_CACHE_HOME']){assert.equal(env[name],await realpath(env[name]));assert.ok(relative(await realpath(work),env[name]).startsWith('.Zelos-temp'));}
 assert.equal(env.TEMP,env.TMP);assert.equal(env.TEMP,env.TMPDIR);assert.equal(env.ZELOS_HOME,env.ZELOS_USER_DATA);
 for(const [name,code] of [['common.js',"console.log(typeof require('node:fs').readFile)"],['module.js',"import {readFile} from 'node:fs';console.log(typeof readFile)"]]){
  const file=join(env.TEMP,name);await writeFile(file,code);assert.equal((await run(process.execPath,[file],{windowsHide:true})).stdout.trim(),'function');
 }
});

test('a clean checkout preserves both pinned digitization toolchain byte indices',async t=>{
 const checkout=await mkdtemp(join(tmpdir(),'zelos-pinned-checkout-'));t.after(()=>rm(checkout,{recursive:true,force:true}));
 const snapshots=['skills/digitize-drawing/runtime/engine','skills/digitize-drawing/vendor/xdtrace'];
 const entries=[];
 for(const base of snapshots){
  const provenance=JSON.parse(await readFile(join(root,base,'source.json'),'utf8'));
  for(const [name,expected]of Object.entries(provenance.files))entries.push({path:base+'/'+name,expected});
 }
 await run('git',['checkout-index','--prefix='+checkout.replaceAll('\\','/')+'/','--',...entries.map(entry=>entry.path)],{cwd:root,windowsHide:true});
 for(const {path,expected}of entries){
  assert.equal(hash(await readFile(join(root,path))),expected,'source: '+path);
  assert.equal(hash(await readFile(join(checkout,path))),expected,'checkout: '+path);
 }
});

test('installed npm CLI tests run in the canonical Windows fixture root before OIDC publication',async()=>{
 const {jobs}=load(await readFile(join(root,'.github/workflows/npm-cli.yml'),'utf8'));
 const steps=jobs.verify.steps;
 const prepare=steps.findIndex(s=>s.run?.includes('prepare-ci-tests.mjs'));
 assert.ok(prepare>=0 && prepare<steps.findIndex(s=>s.run==='pnpm run cli:npm:verify'));
 assert.equal(jobs.publish.needs,'verify');
 assert.equal(jobs.publish.permissions['id-token'],'write');
 assert.equal(jobs.promote.permissions['id-token'],'write');
});

test('desktop CI builds the imported service before tests and server shards receive the fixture root',async()=>{
 const {jobs}=await workflow('full-regression');
 const steps=jobs.desktop.steps,build=steps.findIndex(s=>s.run==='pnpm run build'),testStep=steps.findIndex(s=>s.run==='pnpm run test:desktop');assert.ok(build>=0&&testStep>build);
 assert.ok(steps.some(s=>s.run?.includes('prepare-ci-tests.mjs')));
 const server=jobs.server.steps.find(s=>s.name?.startsWith('Run all server tests'));assert.match(server.run,/ZELOS_TEST_TEMP="\$ZELOS_TEST_TEMP"/);
 assert.match(server.run,/run-ci-graphics\.sh node --test/);
 assert.equal(jobs.server.needs,'image');
 assert.equal(jobs.image.steps.filter(s=>s.uses==='./deploy/ci/candidate').length,1);
 assert.deepEqual(jobs.server.strategy.matrix.shard,['1/4','2/4','3/4','4/4']);
 assert.match(server.run,/--test-shard=\$CI_TEST_SHARD test\/\*\.test\.mjs/);
});
