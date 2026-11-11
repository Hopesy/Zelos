import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rename,rmdir,unlink} from 'node:fs/promises';
import {join} from 'node:path';import {createHash} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';import {once} from 'node:events';import {setTimeout as delay} from 'node:timers/promises';
import {stageUpdate,cancelUpdate,recoverUpdates} from '../../desktop/main/updates.cjs';
import {openStorageLedger} from '../dist/storage-ledger.mjs';import {storageLocation} from '../dist/storage-governance.mjs';
const options={allowUnsigned:true,signature:async()=> 'NotSigned'};
async function fixture(limit){
 assert.ok(process.env.ZELOS_TEST_TEMP);const base=await mkdtemp(join(process.env.ZELOS_TEST_TEMP,'up-')),home=join(base,'home'),source=join(base,'source');
 await mkdir(join(home,'state'),{recursive:true});await mkdir(source);await writeFile(join(home,'state','layout.json'),JSON.stringify({version:3,scope:'local'}));
 await writeFile(join(home,'settings.json'),JSON.stringify({storage:{cleanup:{enabled:false},budget:{limits:{instanceMiB:limit??null}}}}));
 const name='Zelos-0.1.0-win-x64-setup.exe',installer=join(source,name),bytes=Buffer.alloc(800000,7),sha256=createHash('sha256').update(bytes).digest('hex'),helper=join(source,'install.ps1');
 await writeFile(installer,bytes);await writeFile(join(source,'desktop-package.json'),JSON.stringify({schema:1,version:'fixture',installer:{file:name,bytes:bytes.length,sha256}}));await writeFile(helper,'fixture helper');
 return {base,home,source,installer,helper,sha256,options:{...options,home,helper}};
}
async function held(home){const ledger=await openStorageLedger((await storageLocation(home)).directory);try{return ledger.db.prepare("SELECT COUNT(*) AS n FROM operations WHERE status='held'").get().n;}finally{ledger.close();}}
async function wait(run){for(let n=0;n<150;n++){const value=await run();if(value)return value;await delay(30);}throw Error('Update fixture timed out');}
test('update staging reserves concurrent copies atomically and cancellation returns the full allowance',async()=>{
 const f=await fixture(4),results=await Promise.allSettled([stageUpdate(f.installer,f.options),stageUpdate(f.installer,f.options)]);
 const accepted=results.filter(r=>r.status==='fulfilled');assert.equal(accepted.length,1);assert.equal(results.find(r=>r.status==='rejected').reason.code,'STORAGE_BUDGET_EXCEEDED');
 const value=accepted[0].value;assert.ok(value.directory.startsWith(join(f.home,'cache','updates')));assert.equal((await readFile(value.installer)).length,800000);assert.equal(await held(f.home),1);
 await cancelUpdate(value);assert.equal(await held(f.home),0);assert.deepEqual(await readdir(join(f.home,'cache','updates')),[]);assert.equal((await readFile(f.installer)).length,800000);
});
test('replaced update directories preserve their files and retain recovery state',async()=>{
 const f=await fixture(),value=await stageUpdate(f.installer,f.options),saved=value.directory+'-saved';await rename(value.directory,saved);await mkdir(value.directory);await writeFile(join(value.directory,'sentinel'),'keep');
 await assert.rejects(cancelUpdate(value),{code:'STORAGE_ROOT_CHANGED'});assert.equal(await readFile(join(value.directory,'sentinel'),'utf8'),'keep');assert.equal(await held(f.home),1);
 await unlink(join(value.directory,'sentinel'));await rmdir(value.directory);await rename(saved,value.directory);assert.deepEqual(await recoverUpdates(f.home),{recovered:1,pending:0});assert.equal(await held(f.home),0);
});
test('an installer changed after verification rejects staging and releases its partial copy',async()=>{
 const f=await fixture();await assert.rejects(stageUpdate(f.installer,{...f.options,signature:async()=>{await writeFile(f.installer,Buffer.alloc(800000,9));return 'NotSigned';}}),/输入文件内容发生变化/);
 assert.equal(await held(f.home),0);assert.deepEqual(await readdir(join(f.home,'cache','updates')),[]);assert.equal((await readFile(f.installer))[0],9);
});
test('staging and startup recovery load storage from the desktop-selected service root',async()=>{
 const f=await fixture(),serviceRoot=join(f.base,'resources','service'),dist=join(serviceRoot,'dist'),marker=join(f.base,'selected-service');await mkdir(dist,{recursive:true});
 const actual=new URL('../dist/storage-update.mjs',import.meta.url).href,governance=new URL('../dist/storage-governance.mjs',import.meta.url).href;
 await writeFile(join(dist,'storage-update.mjs'),`import{appendFile}from'node:fs/promises';import*as actual from ${JSON.stringify(actual)};export async function prepareUpdateStorage(...args){await appendFile(${JSON.stringify(marker)},'prepare\\n');return actual.prepareUpdateStorage(...args);}export async function recoverUpdateStorage(...args){await appendFile(${JSON.stringify(marker)},'recover\\n');return actual.recoverUpdateStorage(...args);}`);
 await writeFile(join(dist,'storage-governance.mjs'),`export{storageByteLimit}from ${JSON.stringify(governance)};`);
 const value=await stageUpdate(f.installer,{...f.options,serviceRoot});await cancelUpdate(value);assert.deepEqual(await recoverUpdates(f.home,{serviceRoot}),{recovered:0,pending:0});assert.equal(await readFile(marker,'utf8'),'prepare\nrecover\n');
});
test('a killed staging application recovers its copied installer and reservation',{timeout:12000},async t=>{
 const f=await fixture(),ready=join(f.base,'ready.json'),module=new URL('../../desktop/main/updates.cjs',import.meta.url).href;
 const code=`import {stageUpdate} from ${JSON.stringify(module)};import {writeFile} from 'node:fs/promises';const value=await stageUpdate(${JSON.stringify(f.installer)},{home:${JSON.stringify(f.home)},helper:${JSON.stringify(f.helper)},allowUnsigned:true,signature:async()=> 'NotSigned'});await writeFile(${JSON.stringify(ready)},JSON.stringify({directory:value.directory}));setInterval(()=>{},1000);`;
 const child=spawn(process.execPath,['--input-type=module','-e',code],{windowsHide:true,stdio:['ignore','ignore','pipe']});t.after(()=>{if(child.exitCode===null)child.kill();});
 const value=await wait(()=>readFile(ready,'utf8').then(JSON.parse).catch(()=>null));assert.deepEqual(await recoverUpdates(f.home),{recovered:0,pending:1});
 const exited=once(child,'exit');child.kill();await exited;assert.deepEqual(await recoverUpdates(f.home),{recovered:1,pending:0});assert.equal(await held(f.home),0);await assert.rejects(readdir(value.directory),{code:'ENOENT'});
});
for(const terminal of ['installed','rolled-back'])test(`managed helper survives parent exit and ${terminal} recovery releases staging; uncertain outcomes retain it`,{skip:process.platform!=='win32',timeout:20000},async()=>{
 const f=await fixture(),ready=join(f.base,'candidate.json');
 await writeFile(f.helper,`param([string]$Installer,[string]$Destination,[int]$WaitForPid,[switch]$AllowUnsigned)\nSet-Content -LiteralPath (Join-Path $PSScriptRoot 'ready') -Value $PID\nWait-Process -Id $WaitForPid -Timeout 10 -ErrorAction SilentlyContinue\n@{status='${terminal}';installerSha256='${f.sha256}'} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'result.json') -Encoding UTF8\n`);
 const module=new URL('../../desktop/main/updates.cjs',import.meta.url).href,code=`import{stageUpdate,launchUpdate}from ${JSON.stringify(module)};import{writeFile}from'node:fs/promises';const value=await stageUpdate(${JSON.stringify(f.installer)},{home:${JSON.stringify(f.home)},helper:${JSON.stringify(f.helper)},allowUnsigned:true,signature:async()=> 'NotSigned'});await writeFile(${JSON.stringify(ready)},JSON.stringify({directory:value.directory}));await launchUpdate(value,{destination:${JSON.stringify(f.source)},pid:process.pid,allowUnsigned:true});`;
 const parent=spawnSync(process.execPath,['--input-type=module','-e',code],{windowsHide:true,encoding:'utf8',timeout:12000});assert.equal(parent.status,0,parent.stderr);
 await wait(async()=>{const result=await recoverUpdates(f.home);return result.recovered===1;});assert.equal(await held(f.home),0);
 const unknown=await stageUpdate(f.installer,f.options);await unknown.owned.launching();await assert.rejects(cancelUpdate(unknown),{code:'UPDATE_RECOVERY_PENDING'});assert.deepEqual(await recoverUpdates(f.home),{recovered:0,pending:1});assert.equal(await held(f.home),1);assert.equal((await readFile(unknown.installer)).length,800000);
});
