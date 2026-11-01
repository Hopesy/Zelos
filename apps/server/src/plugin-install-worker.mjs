import {mkdir,readFile,writeFile,realpath,cp,rm,lstat} from './guarded-fs.mjs';
import {execFileSync} from 'node:child_process';
import {resolve,relative,isAbsolute,basename,extname} from 'node:path';
import {DefaultPackageManager,SettingsManager} from '@earendil-works/pi-coding-agent';
import {materializePackageBundle,capturePackageBundle} from './plugin-bundle.mjs';

export async function captureInstalledPackage(directory,cwd,publicPrefix){
 const base=await realpath(directory);if(base!==resolve(directory))throw Error('旧扩展目录不能是链接');
 const saved=JSON.parse(await readFile(resolve(base,'settings.json'),'utf8'));
 if(saved.zelosLocalSource)return capturePackageBundle(await packageLocalRoot(cwd,saved.zelosLocalSource));
 const configured=saved.packages?.[0],source=typeof configured==='string'?configured:configured?.source;if(!source)throw Error('旧扩展安装记录无效');
 const manager=new DefaultPackageManager({cwd:base,agentDir:base,settingsManager:SettingsManager.inMemory(saved)});
 let path=manager.getInstalledPath(source,'user')||source;
 if(publicPrefix&&path.startsWith(publicPrefix+'/'))path=resolve(base,path.slice(publicPrefix.length+1));
 const actual=await realpath(path),inside=relative(base,actual);if(inside.startsWith('..')||isAbsolute(inside))throw Error('旧扩展源文件超出安装目录');
 return capturePackageBundle(actual);
}

export async function installedPackageRoot(directory,cwd){
 const saved=JSON.parse(await readFile(resolve(directory,'settings.json'),'utf8'));
 if(saved.zelosLocalSource)return packageLocalRoot(cwd,saved.zelosLocalSource);
 const configured=saved.packages?.[0],source=typeof configured==='string'?configured:configured?.source;
 if(!source)throw Error('插件安装配置缺少来源');
 const manager=new DefaultPackageManager({cwd:directory,agentDir:directory,settingsManager:SettingsManager.inMemory(saved)});
 const path=await realpath(manager.getInstalledPath(source,'user')||source),inside=relative(await realpath(directory),path);
 if(inside.startsWith('..')||isAbsolute(inside))throw Error('插件清单超出安装目录');
 return (await lstat(path)).isFile()?resolve(path,'..'):path;
}

export async function packageLocalRoot(cwd,path){
 const base=await realpath(cwd),candidate=resolve(base,path),inside=relative(base,candidate);
 if(!path||inside==='..'||inside.startsWith('..\\')||inside.startsWith('../')||isAbsolute(inside))throw Error('本地插件必须位于所选工作空间内');
 const actual=await realpath(candidate),resolved=relative(base,actual);
 if(resolved==='..'||resolved.startsWith('..\\')||resolved.startsWith('../')||isAbsolute(resolved))throw Error('本地插件不能通过链接越过工作空间');
 const stat=await lstat(actual);if(!stat.isDirectory()&&!(stat.isFile()&&['.ts','.js','.mjs','.cjs'].includes(extname(actual))))throw Error('本地插件来源必须是目录或 JS/TS 文件');
 return actual;
}

/** Explicit installer credentials live only for this operation. No workspace
 * npmrc or command settings are inherited, and secrets never enter argv. */
export async function installPackage(message,proxy){
 const cwd=resolve(message.cwd),directory=resolve(message.directory),options=message.installation||{},settings=SettingsManager.inMemory(message.npmCommand?{npmCommand:message.npmCommand}:{});
 await mkdir(directory,{recursive:true});
 const saved={...process.env},previousCwd=process.cwd();let credentialFile,source=message.source,localSource;
 const secrets=[options.token,options.token&&Buffer.from(`${options.username||'oauth2'}:${options.token}`).toString('base64')].filter(Boolean);
 try{
  Object.assign(process.env,{HOME:directory,USERPROFILE:directory,npm_config_cache:resolve(directory,'cache'),npm_config_ignore_scripts:'true',npm_config_omit:'dev',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:resolve(directory,'empty-gitconfig')});
  if(proxy){
   // With no container network, npm/Git use a loopback proxy whose pipe broker
   // validates and pins public destinations. No Docker socket is exposed.
   Object.assign(process.env,{HTTP_PROXY:proxy,HTTPS_PROXY:proxy,http_proxy:proxy,https_proxy:proxy,NO_PROXY:'',no_proxy:'',npm_config_proxy:proxy,npm_config_https_proxy:proxy,npm_config_noproxy:'',GIT_ALLOW_PROTOCOL:'https:http'});
   const count=Number(process.env.GIT_CONFIG_COUNT||0);process.env.GIT_CONFIG_COUNT=String(count+2);
   process.env[`GIT_CONFIG_KEY_${count}`]='http.proxy';process.env[`GIT_CONFIG_VALUE_${count}`]=proxy;
   process.env[`GIT_CONFIG_KEY_${count+1}`]='http.noProxy';process.env[`GIT_CONFIG_VALUE_${count+1}`]='';
  }
  if(process.platform==='win32'){
   const count=Number(process.env.GIT_CONFIG_COUNT||0);process.env.GIT_CONFIG_COUNT=String(count+1);process.env[`GIT_CONFIG_KEY_${count}`]='core.longpaths';process.env[`GIT_CONFIG_VALUE_${count}`]='true';
  }
  if(message.bundle){
   localSource=source.slice(6);source=await materializePackageBundle(resolve(directory,'local'),message.bundle);
   if(message.bundle.entry!=='.'){
    source=resolve(directory,'local');
    await writeFile(resolve(source,'package.json'),JSON.stringify({name:'zelos-imported-extension',private:true,pi:{extensions:[message.bundle.entry]}}));
   }
  }else if(source.startsWith('local:')){
   localSource=source.slice(6);const local=await packageLocalRoot(cwd,localSource);
   if(options.development)source=local;
   else{source=(await lstat(local)).isFile()?resolve(directory,'local',basename(local)):resolve(directory,'local');await mkdir(resolve(directory,'local'),{recursive:true});await cp(local,source,{recursive:true,filter:async path=>{if(path===directory||path.startsWith(directory+'/')||path.startsWith(directory+'\\'))return false;if((await lstat(path)).isSymbolicLink())throw Error('本地快照包含符号链接，请使用普通文件');return !['.git'].includes(path.split(/[/\\]/).at(-1));}});}
  }
  if(options.registry){process.env.npm_config_registry=options.registry;}
  // An explicit empty file prevents a project .npmrc from supplying auth or
  // lifecycle settings. The selected registry credential is narrowly scoped.
  credentialFile=resolve(directory,'installer.npmrc');let npmrc='ignore-scripts=true\n';
  if(options.registry)npmrc+=`registry=${options.registry}\n`;
  if(options.token&&message.source.startsWith('npm:')){
   if(!options.registry)throw Error('私有 npm 凭据必须同时指定仓库地址');
   const registry=new URL(options.registry);npmrc+=`//${registry.host}${registry.pathname.replace(/\/?$/,'/')}:_authToken=${options.token}\n`;
  }
  await writeFile(credentialFile,npmrc,{mode:0o600});process.env.npm_config_userconfig=credentialFile;
  if(options.token&&message.source.startsWith('git:')){
   const count=Number(process.env.GIT_CONFIG_COUNT||0),url=new URL(message.source.slice(4).replace(/@[^/]+$/,''));
   process.env.GIT_CONFIG_COUNT=String(count+1);process.env[`GIT_CONFIG_KEY_${count}`]=`http.${url.origin}/.extraheader`;process.env[`GIT_CONFIG_VALUE_${count}`]=`Authorization: Basic ${secrets[1]}`;
  }
  // cwd also controls npm's project config discovery. It is the private
  // installation generation, not the potentially untrusted workspace.
  const manager=new DefaultPackageManager({cwd:directory,agentDir:directory,settingsManager:settings});
  // Preserve Git/npm diagnostics in the operation result; the worker's stderr
  // alone is not visible in the UI. The catch below redacts installer secrets.
  if(typeof manager.runCommandCapture==='function')manager.runCommand=(...args)=>manager.runCommandCapture(...args).then(()=>{});
  process.chdir(directory);
  // Imported source is portable; dependencies must be installed for this host.
  // Reuse the pinned SDK's Git dependency policy, including peer suppression.
  if(message.bundle&&message.bundle.entry==='.'){
   const manifest=await readFile(resolve(source,'package.json'),'utf8').then(JSON.parse).catch(error=>{if(error.code==='ENOENT')return {};throw error;});
   if(Object.keys(manifest.dependencies||{}).length){
    if(typeof manager.runNpmCommand!=='function'||typeof manager.getGitDependencyInstallArgs!=='function')throw Error('当前 SDK 不支持扩展依赖安装');
    await manager.runNpmCommand([...manager.getGitDependencyInstallArgs(),'--ignore-scripts'],{cwd:source});
   }
  }
  await manager.installAndPersist(source);
  const persisted=settings.getSettings();delete persisted.npmCommand;
  if(localSource&&options.development)persisted.zelosLocalSource=localSource;
  await writeFile(resolve(directory,'settings.json'),JSON.stringify(persisted));
  let resolvedSource=message.source;
  const installed=manager.getInstalledPath(source,'user');
  if(installed&&source.startsWith('npm:')){const manifest=JSON.parse(await readFile(resolve(installed,'package.json'),'utf8'));if(manifest.name&&manifest.version)resolvedSource=`npm:${manifest.name}@${manifest.version}`;}
  if(installed&&source.startsWith('git:')){const commit=execFileSync('git',['-C',installed,'rev-parse','HEAD'],{encoding:'utf8',windowsHide:true}).trim();if(/^[a-f0-9]{40,64}$/.test(commit))resolvedSource=source.replace(/@[^/@]+$/,'')+'@'+commit;}
  return {resolvedSource,development:!!(localSource&&options.development),...(localSource?{localSource}:{})};
 }catch(error){let text=String(error.message||error);for(const secret of secrets)text=text.split(secret).join('[已隐藏]');throw Error(text);}
 finally{process.chdir(previousCwd);if(credentialFile)await rm(credentialFile,{force:true});for(const key of Object.keys(process.env))if(!(key in saved))delete process.env[key];Object.assign(process.env,saved);}
}
