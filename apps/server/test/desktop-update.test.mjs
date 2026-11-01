import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {inspectUpdate,launchUpdate} from '../../desktop/main/updates.cjs';

test('offline update validates exact bytes and enforces signatures outside the internal channel',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'zelos-update-test-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,'Zelos-0.1.0-win-x64-setup.exe'),bytes=Buffer.from('fixture installer');
  await writeFile(file,bytes);await writeFile(join(dir,'desktop-package.json'),JSON.stringify({schema:1,version:'0.1.0',installer:{file:'Zelos-0.1.0-win-x64-setup.exe',bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}}));
  await assert.rejects(inspectUpdate(file,{signature:async()=> 'NotSigned'}),/签名/);
  assert.equal((await inspectUpdate(file,{allowUnsigned:true,signature:async()=> 'NotSigned'})).version,'0.1.0');
  await assert.rejects(inspectUpdate(file,{allowUnsigned:true,signature:async()=> 'HashMismatch'}),/签名/);
  await writeFile(file,Buffer.alloc(bytes.length,32));await assert.rejects(inspectUpdate(file,{allowUnsigned:true,signature:async()=> 'Valid'}),/校验失败/);
});

test('prepared Windows update helper survives the launching application exit', {skip:process.platform!=='win32',timeout:90000},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'zelos-update-parent-'));t.after(()=>rm(directory,{recursive:true,force:true,maxRetries:20,retryDelay:100}));
  await writeFile(join(directory,'install.ps1'),"param([string]$Installer,[string]$Destination,[int]$WaitForPid,[switch]$AllowUnsigned)\nSet-Content -LiteralPath (Join-Path $PSScriptRoot 'ready') -Value $PID\nWait-Process -Id $WaitForPid -Timeout 10 -ErrorAction SilentlyContinue\nif (Get-Process -Id $WaitForPid -ErrorAction SilentlyContinue) { throw 'Parent still alive' }\nSet-Content -LiteralPath (Join-Path $PSScriptRoot 'survived') -Value 'yes'\n");
  const script=join(directory,'launch.mjs');
  await writeFile(script,`import {launchUpdate} from ${JSON.stringify(new URL('../../desktop/main/updates.cjs',import.meta.url).href)};await launchUpdate({directory:${JSON.stringify(directory)},installer:'fixture.exe'},{destination:${JSON.stringify(directory)},pid:process.pid,allowUnsigned:true});`);
  const parent=spawnSync(process.execPath,[script],{windowsHide:true,encoding:'utf8',timeout:60000});assert.equal(parent.status,0,parent.stderr);
  // PowerShell process-exit notification can lag under a full packaging run.
  // Wait for the complete marker and retain helper diagnostics on failure.
  let survived='';const deadline=performance.now()+30000;
  while(performance.now()<deadline){survived=await readFile(join(directory,'survived'),'utf8').catch(()=> '');if(survived.trim()==='yes')break;await new Promise(resolve=>setTimeout(resolve,100));}
  const errors=await readFile(join(directory,'update-error.log'),'utf8').catch(()=> '');
  assert.equal(survived.trim(),'yes',errors||'Update helper did not finish after its parent exited');
});

test('update helper loads Windows PowerShell modules independently of the parent shell', {skip:process.platform!=='win32'}, async t=>{
  const directory=await mkdtemp(join(tmpdir(),'zelos-update-env-'));t.after(()=>rm(directory,{recursive:true,force:true,maxRetries:20,retryDelay:100}));
  await writeFile(join(directory,'install.ps1'),"param([string]$Installer,[string]$Destination,[int]$WaitForPid,[switch]$AllowUnsigned)\n$ErrorActionPreference='Stop'\n(Get-FileHash -LiteralPath $PSCommandPath).Hash | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'loaded.txt')\nSet-Content -LiteralPath (Join-Path $PSScriptRoot 'ready') -Value $PID\n");
  const previous=process.env.PSModulePath;process.env.PSModulePath=join(directory,'foreign-powershell-modules');
  try{await launchUpdate({directory,installer:join(directory,'fixture.exe')},{destination:directory,pid:0,allowUnsigned:true}).catch(async error=>{throw Error(error.message+'\n'+await readFile(join(directory,'update.log'),'utf8'));});}
  finally{if(previous===undefined)delete process.env.PSModulePath;else process.env.PSModulePath=previous;}
  let loaded='';for(let n=0;n<100;n++){loaded=await readFile(join(directory,'loaded.txt'),'utf8').catch(()=> '');if(loaded)break;await new Promise(resolve=>setTimeout(resolve,100));}
  assert.match(loaded.trim(),/^[A-F0-9]{64}$/);
});
