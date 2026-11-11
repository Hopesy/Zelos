const { readFile, stat, lstat } = require('node:fs/promises');
const { join, dirname, basename } = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const {openSync,closeSync,createReadStream,createWriteStream}=require('node:fs');
const {pipeline}=require('node:stream/promises');
const {pathToFileURL}=require('node:url');
const {createHash}=require('node:crypto');
const { fileHash } = require('./file-actions.cjs');
const sourceService=join(__dirname,'../../server');
const storageModule=(serviceRoot=sourceService)=>import(pathToFileURL(join(serviceRoot,'dist/storage-update.mjs')).href);
async function inspectUpdate(installer, { allowUnsigned = false, signature } = {}) {
  if (!/^Zelos-[\w.+-]+-win-x64-setup\.exe$/i.test(basename(installer))) throw Error('请选择 Zelos Windows x64 完整安装包');
  const manifestPath=join(dirname(installer),'desktop-package.json');
  if((await stat(manifestPath)).size>32*1024*1024)throw Error('安装包清单过大');
  const manifestBytes=await readFile(manifestPath),manifest=JSON.parse(manifestBytes.toString('utf8')), item=manifest.installer;
  if(manifest.schema!==1||item?.file!==basename(installer)||!Number.isSafeInteger(item.bytes)||!/^[a-f0-9]{64}$/.test(item.sha256))throw Error('安装包清单无效');
  if((await stat(installer)).size!==item.bytes||await fileHash(installer)!==item.sha256)throw Error('安装包校验失败，请重新获取完整包和清单');
  const signed=await signature(installer);
  if(signed!=='Valid'&&!(allowUnsigned&&signed==='NotSigned'))throw Error('安装包签名校验失败');
  return {version:manifest.version,buildId:manifest.build?.buildId||manifest.version,sha256:item.sha256,manifestSha256:createHash('sha256').update(manifestBytes).digest('hex'),signature:signed,bytes:item.bytes};
}
async function windowsSignature(file) {
  const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>name.toUpperCase()!=='PSMODULEPATH'));
  const result=await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-Command',"(Get-AuthenticodeSignature -LiteralPath $env:ZELOS_UPDATE_FILE).Status.ToString()"],{windowsHide:true,timeout:120000,env:{...env,ZELOS_UPDATE_FILE:file}});
  return result.stdout.trim();
}
async function stageUpdate(installer, options) {
  const info=await inspectUpdate(installer,options),home=options.home||require('../../server/runtime-home.cjs').layout().home;
  const inputs=[[installer,basename(installer)],[join(dirname(installer),'desktop-package.json'),'desktop-package.json'],[options.helper,'install.ps1']];
  const sizes=await Promise.all(inputs.map(async([path])=>{const value=await lstat(path);if(!value.isFile()||value.isSymbolicLink()||value.nlink!==1)throw Error('升级输入文件类型无效');return value.size;}));
  const hashes=[info.sha256,info.manifestSha256,await fileHash(options.helper)];
  const serviceRoot=options.serviceRoot||sourceService;
  const {prepareUpdateStorage}=await storageModule(serviceRoot),owned=await prepareUpdateStorage(home,{bytes:sizes.reduce((sum,n)=>sum+n,0),files:inputs.length,sha256:info.sha256,installer:basename(installer)});
  const directory=owned.directory,snapshot=join(directory,basename(installer));
  try{
    const {storageByteLimit}=await import(pathToFileURL(join(serviceRoot,'dist/storage-governance.mjs')).href);
    for(let i=0;i<inputs.length;i++){const target=join(directory,inputs[i][1]);await pipeline(createReadStream(inputs[i][0]),storageByteLimit(sizes[i]),createWriteStream(target,{flags:'wx',mode:0o600}),{signal:owned.signal});if((await stat(target)).size!==sizes[i]||await fileHash(target)!==hashes[i])throw Error('准备升级时输入文件内容发生变化');}
    await owned.prepared();return {...info,directory,installer:snapshot,owned};
  }catch(error){await owned.cancel().catch(()=>{});throw error;}
}
async function launchUpdate(value,{destination,pid,allowUnsigned}) {
  await value.owned?.launching();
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
      if(await stat(join(value.directory,'ready')).catch(()=>null)){await value.owned?.handedOff();return;}
      try { process.kill(helperPid,0); } catch { throw Error('升级程序启动失败，请查看 '+log); }
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw Error('升级程序准备超时，请查看 '+log);
  } catch(error) { await require('node:fs/promises').writeFile(join(value.directory,'cancel'),'cancel');throw error; }
}
async function cancelUpdate(value){await value?.owned?.cancel();}
async function recoverUpdates(home,{serviceRoot}={}){return (await storageModule(serviceRoot)).recoverUpdateStorage(home);}
module.exports={inspectUpdate,windowsSignature,stageUpdate,launchUpdate,cancelUpdate,recoverUpdates};
