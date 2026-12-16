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
import {requireBusinessRun} from '../../scripts/check-business-ci.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url)),run=promisify(execFile);
const hash=value=>createHash('sha256').update(value).digest('hex');

test('image promotion requires a successful full business run for the checked-out revision',()=>{
 const run={head_sha:'candidate',event:'push',status:'completed',conclusion:'success',html_url:'run'};
 assert.equal(requireBusinessRun([run],'candidate'),'run');
 assert.throws(()=>requireBusinessRun([run],'other'),/before publishing/);
 assert.throws(()=>requireBusinessRun([{...run,event:'pull_request'}],'candidate'),/before publishing/);
 assert.throws(()=>requireBusinessRun([{...run,status:'in_progress',conclusion:null},run],'candidate'),/in_progress/);
 assert.throws(()=>requireBusinessRun([{...run,conclusion:'failure'},run],'candidate'),/failure/);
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
 const workflow=load(await readFile(join(root,'.github/workflows/business-checks.yml'),'utf8'));
 const steps=workflow.jobs.desktop.steps,build=steps.findIndex(s=>s.run==='pnpm run build'),testStep=steps.findIndex(s=>s.run==='pnpm run test:desktop');assert.ok(build>=0&&testStep>build);
 assert.ok(steps.some(s=>s.run?.includes('prepare-ci-tests.mjs')));
 const server=workflow.jobs.business.steps.find(s=>s.name?.startsWith('Run all server tests'));assert.match(server.run,/ZELOS_TEST_TEMP="\$ZELOS_TEST_TEMP"/);
 assert.match(server.run,/run-ci-graphics\.sh node --test/);
 assert.equal(workflow.concurrency['cancel-in-progress'],true);
});
