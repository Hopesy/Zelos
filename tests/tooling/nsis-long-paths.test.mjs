import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,mkdtemp,access,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {longPathUninstaller,currentUpgradeUninstaller,prepareInstallerIncludes} from '../../scripts/nsis-long-paths.mjs';
import {cleanBuildPath} from '../../scripts/build-scratch.mjs';

const root=resolve(import.meta.dirname,'../..');
const require=createRequire(join(root,'apps/desktop/package.json'));
const builder=createRequire(require.resolve('electron-builder'));
const {nsisTemplatesDir}=builder('app-builder-lib/out/targets/nsis/nsisUtil.js');
const source=await readFile(join(nsisTemplatesDir,'uninstaller.nsh'),'utf8');
const header=await readFile(join(root,'apps/desktop/installer-long-paths.nsh'),'utf8');

test('NSIS overrides fail closed if pinned template changes',async()=>{
 assert.throws(()=>longPathUninstaller(source.replace('RMDir /r $INSTDIR','RMDir $INSTDIR'),header),/template changed/);
 const install=await readFile(join(nsisTemplatesDir,'include/installUtil.nsh'),'utf8');
 assert.match(currentUpgradeUninstaller(install),/UNINSTALLER_OUT_FILE/);
 assert.throws(()=>currentUpgradeUninstaller(install.replace('  !insertmacro copyFile "$uninstallerFileName" "$uninstallerFileNameTemp"','')),/template changed/);
});

test('pinned builder compiles its standard uninstaller flow with the real template overlay',{skip:process.platform!=='win32',timeout:60000},async()=>{
 const directory=await mkdtemp(join(tmpdir(),'zelos-nsis-build-test-'));
 try{
  const includes=join(directory,'includes'),payload=join(directory,'payload'),output=join(directory,'output');
  await mkdir(join(payload,'resources'),{recursive:true});await prepareInstallerIncludes({includes,templates:nsisTemplatesDir,root});
  const nsis=await builder('app-builder-lib/out/toolsets/windows.js').getMakeNsisPath();
  await writeFile(join(directory,'stub.nsi'),`Unicode true\nOutFile "${join(payload,'Zelos.exe')}"\nRequestExecutionLevel user\nSection\nSectionEnd\n`);
  const compile=spawnSync(nsis.path,['/V2',join(directory,'stub.nsi')],{encoding:'utf8',windowsHide:true});assert.equal(compile.status,0,compile.stderr);
  const {build,Platform,Arch}=require('electron-builder');
  const extractor=await builder('app-builder-lib/out/toolsets/7zip.js').getPath7za();
  const {nsisEscapeString}=builder('app-builder-lib/out/targets/nsis/nsisScriptGenerator.js');
  await build({projectDir:root,prepackaged:payload,targets:Platform.WINDOWS.createTarget(['nsis'],Arch.x64),
   effectiveOptionComputed:async([defines,commands])=>{defines.ZELOS_7ZA_PATH=extractor;commands['!cd']=`"${nsisEscapeString(includes)}"`;commands['!addincludedir']=[includes,nsisTemplatesDir].map(path=>`"${nsisEscapeString(path)}"`);return false;},
   config:{extends:join(root,'apps/desktop/electron-builder.yml'),electronVersion:require('electron/package.json').version,directories:{output},forceCodeSigning:false,nsis:{useZip:false}}});
  const {version}=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
  await access(join(output,`Zelos-${version}-win-x64-setup.exe`));
 }finally{await cleanBuildPath(tmpdir(),directory);}
});

test('real NSIS moves, restores locked upgrades and removes Unicode paths beyond MAX_PATH',{skip:process.platform!=='win32'},async()=>{
 const nsis=await builder('app-builder-lib/out/toolsets/windows.js').getMakeNsisPath();
 const directory=await mkdtemp(join(tmpdir(),'zelos-nsis-test-'));
 const results=[];
 try{
  for(const mode of ['stock','move','locked','remove']){
   const base=join(directory,mode),input=join(base,'程序安装目录'),deep='resources/service/node_modules/@earendil-works/pi-coding-agent/node_modules/@earendil-works/pi-agent-core/node_modules/@earendil-works/pi-ai/node_modules/openai/src/resources/admin/organization/projects/service-accounts/service-accounts.ts';
   await mkdir(join(input,deep,'..'),{recursive:true});
   await writeFile(join(input,deep),'deep content');await writeFile(join(input,'a.txt'),'early moved');await writeFile(join(input,'z-locked.txt'),'locked content');
   assert.ok(join(input,deep).length>260);
   const patched=mode!=='stock';
   const transformed=patched?longPathUninstaller(source,header):source;
   const functions=transformed.slice(transformed.indexOf('Function un.atomicRMDir'),transformed.indexOf('!ifndef UNINSTALL_SECTION_NAME')).replaceAll('un.','');
   const setup=patched?header.replaceAll('un.','')+'\n':'';
   const code=`Unicode true\n!include LogicLib.nsh\n!define UNINSTALL_FILENAME "\\Uninstall Zelos.exe"\nOutFile "${join(base,'probe.exe')}"\nRequestExecutionLevel user\nSilentInstall silent\n${setup}\n${functions}\nSection\nInitPluginsDir\nStrCpy $INSTDIR "${input}"\n${patched?'Call zelosPreparePaths':''}\nCreateDirectory "$PLUGINSDIR\\old-install"\n${mode==='locked'?`System::Call 'kernel32::CreateFileW(w "${join(input,'z-locked.txt')}", i 0x80000000, i 1, p 0, i 3, i 0, p 0) p.r9'`:''}\n${mode==='remove'?'StrCpy $0 0\nRMDir /r "$zelosLongInstallPath"':'Push ""\nCall atomicRMDir\nPop $0'}\nFileOpen $1 "${join(base,'result.txt')}" w\nFileWrite $1 "$0"\nFileClose $1\n${mode==='locked'?"System::Call 'kernel32::CloseHandle(p r9)'":''}\n${mode!=='remove'?'Push ""\nCall restoreFiles\nPop $0':''}\nSectionEnd`;
   const proof=(mode==='move'||mode==='locked')?`FileOpen $2 "$zelosLongBackupPath\\${deep.replaceAll('/','\\')}" r\nFileRead $2 $3\nFileClose $2\nFileOpen $2 "${join(base,'moved.txt')}" w\nFileWrite $2 "$3"\nFileClose $2\n`:'';
   await writeFile(join(base,'probe.nsi'),'\uFEFF'+code.replace('FileOpen $1',proof+'FileOpen $1'));
   const compile=spawnSync(nsis.path,['/V2',join(base,'probe.nsi')],{encoding:'utf8',windowsHide:true});
   assert.equal(compile.status,0,String(compile.error||'')+compile.stdout+compile.stderr);
   const run=spawnSync(join(base,'probe.exe'),['/S'],{encoding:'utf8',windowsHide:true,timeout:20000});assert.equal(run.status,0,String(run.error||run.stderr));
   const result=await readFile(join(base,'result.txt'),'utf8');results.push({mode,result});
   if(mode==='stock')assert.notEqual(result,'0','Stock algorithm should reproduce MAX_PATH failure');
   if(mode==='move')assert.equal(result,'0');
   if(mode==='locked')assert.ok(result.endsWith('z-locked.txt'),result);
   if(mode==='move'||mode==='locked')assert.equal(await readFile(join(base,'moved.txt'),'utf8'),'deep content');
   if(mode==='remove')await assert.rejects(access(input),{code:'ENOENT'});
   else{
    assert.equal(await readFile(join(input,deep),'utf8'),'deep content');
    assert.equal(await readFile(join(input,'a.txt'),'utf8'),'early moved');
    assert.equal(await readFile(join(input,'z-locked.txt'),'utf8'),'locked content');
   }
  }
 }finally{await cleanBuildPath(tmpdir(),directory);}
});
