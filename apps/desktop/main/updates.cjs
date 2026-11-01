const { readFile, stat, copyFile, mkdir, mkdtemp } = require('node:fs/promises');
const { join, dirname, basename } = require('node:path');
const { tmpdir } = require('node:os');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const {openSync,closeSync}=require('node:fs');
const { fileHash } = require('./file-actions.cjs');
async function inspectUpdate(installer, { allowUnsigned = false, signature } = {}) {
  if (!/^Zelos-[\w.+-]+-win-x64-setup\.exe$/i.test(basename(installer))) throw Error('请选择 Zelos Windows x64 完整安装包');
  const manifestPath=join(dirname(installer),'desktop-package.json');
  if((await stat(manifestPath)).size>32*1024*1024)throw Error('安装包清单过大');
  const manifest=JSON.parse(await readFile(manifestPath,'utf8')), item=manifest.installer;
  if(manifest.schema!==1||item?.file!==basename(installer)||!Number.isSafeInteger(item.bytes)||!/^[a-f0-9]{64}$/.test(item.sha256))throw Error('安装包清单无效');
  if((await stat(installer)).size!==item.bytes||await fileHash(installer)!==item.sha256)throw Error('安装包校验失败，请重新获取完整包和清单');
  const signed=await signature(installer);
  if(signed!=='Valid'&&!(allowUnsigned&&signed==='NotSigned'))throw Error('安装包签名校验失败');
  return {version:manifest.version,buildId:manifest.build?.buildId||manifest.version,sha256:item.sha256,signature:signed,bytes:item.bytes};
}
async function windowsSignature(file) {
  const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>name.toUpperCase()!=='PSMODULEPATH'));
  const result=await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-Command',"(Get-AuthenticodeSignature -LiteralPath $env:ZELOS_UPDATE_FILE).Status.ToString()"],{windowsHide:true,timeout:120000,env:{...env,ZELOS_UPDATE_FILE:file}});
  return result.stdout.trim();
}
async function stageUpdate(installer, options) {
  const info=await inspectUpdate(installer,options),directory=await mkdtemp(join(tmpdir(),'zelos-update-'));
  const snapshot=join(directory,basename(installer));await copyFile(installer,snapshot);
  if(await fileHash(snapshot)!==info.sha256)throw Error('准备升级时安装包内容发生变化');
  await copyFile(join(dirname(installer),'desktop-package.json'),join(directory,'desktop-package.json'));
  await copyFile(options.helper,join(directory,'install.ps1'));
  return { ...info, directory, installer:snapshot };
}
async function launchUpdate(value,{destination,pid,allowUnsigned}) {
  const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>name.toUpperCase()!=='PSMODULEPATH'));
  const log=join(value.directory,'update.log');
  const args=['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(value.directory,'install.ps1'),'-Installer',value.installer,'-Destination',destination,'-WaitForPid',String(pid),...(allowUnsigned?['-AllowUnsigned']:[])];
  // Start-Process gives Windows PowerShell its own hidden console and lets it
  // outlive Electron. DETACHED_PROCESS can make PowerShell 5 exit before -File.
  const command="$ErrorActionPreference='Stop'; $a=ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:ZELOS_UPDATE_ARGUMENTS))); $quoted=@($a | ForEach-Object { '\"'+$_+'\"' }); $p=Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList $quoted -WindowStyle Hidden -RedirectStandardOutput (Join-Path $env:ZELOS_UPDATE_DIRECTORY 'update.log') -RedirectStandardError (Join-Path $env:ZELOS_UPDATE_DIRECTORY 'update-error.log') -PassThru; $p.Id";
  const launchLog=join(value.directory,'launcher.log'),fd=openSync(launchLog,'w');
  try {
    const launcher=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,stdio:['ignore',fd,fd],env:{...env,ZELOS_UPDATE_ARGUMENTS:Buffer.from(JSON.stringify(args)).toString('base64'),ZELOS_UPDATE_DIRECTORY:value.directory}});
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{launcher.kill();reject(Error('升级程序启动超时'));},15000);launcher.once('error',error=>{clearTimeout(timer);reject(error);});launcher.once('exit',code=>{clearTimeout(timer);code===0?resolve():reject(Error('升级程序启动失败，请查看 '+launchLog));});});
  } finally {closeSync(fd);}
  const helperPid=Number((await readFile(launchLog,'utf8')).trim());if(!Number.isSafeInteger(helperPid)||helperPid<=0)throw Error('升级程序启动失败，请查看 '+log);
  try {
    for(let attempt=0;attempt<300;attempt++) {
      if(await stat(join(value.directory,'ready')).catch(()=>null))return;
      try { process.kill(helperPid,0); } catch { throw Error('升级程序启动失败，请查看 '+log); }
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw Error('升级程序准备超时，请查看 '+log);
  } catch(error) { await require('node:fs/promises').writeFile(join(value.directory,'cancel'),'cancel');throw error; }
}
module.exports={inspectUpdate,windowsSignature,stageUpdate,launchUpdate};
