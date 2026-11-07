import {readFile,access,realpath} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {findPackageJSON} from 'node:module';
import {piInternalContracts,assertPiShape,assertPiVersion,assertPiMembers} from '../src/pi/contracts.mjs';
import {readDependencyLock} from '../../../scripts/workspace-lock.mjs';

export async function verifyPi(service,{installed=true,reference}={}){
 const read=async name=>JSON.parse(await readFile(resolve(service,name),'utf8'));
 const manifest=await read('package.json'),lock=await readDependencyLock(service),declared=Object.entries(manifest.dependencies).filter(([name])=>name.startsWith('@earendil-works/pi-'));
 const version=manifest.dependencies['@earendil-works/pi-coding-agent'];
 if(!/^\d+\.\d+\.\d+$/.test(version)||reference&&version!==reference)throw Error(`Pi SDK 版本不一致：${service} (${version} / ${reference})`);
 for(const [name,pinned]of declared){if(pinned!==version||lock.packages?.['node_modules/'+name]?.version!==pinned||lock.packages?.['']?.dependencies?.[name]!==pinned)throw Error(`Pi SDK 未统一锁定：${name}`);}
 for(const [path,entry]of Object.entries(lock.packages||{}))if(/node_modules\/@earendil-works\/(?:chord|pi-(?:ai|agent-core|coding-agent|mcp|codemode|tui|telemetry))$/.test(path)&&entry.version!==version)throw Error(`Pi SDK 存在不同版本副本：${path}@${entry.version}`);
 assertPiVersion(version);
 const piCodeVersion=manifest.dependencies['pi-code'];
 if(piCodeVersion){
  for(const name of ['pi-code','jiti']){const pinned=manifest.dependencies[name];if(!/^\d+\.\d+\.\d+$/.test(pinned)||lock.packages?.['node_modules/'+name]?.version!==pinned||lock.packages?.['']?.dependencies?.[name]!==pinned)throw Error(`Hook 适配依赖未锁定：${name}`);}
  if(installed){
   for(const name of ['pi-code','jiti'])if((await read('node_modules/'+name+'/package.json')).version!==manifest.dependencies[name])throw Error(`Hook 适配依赖版本不一致：${name}`);
   const {createJiti}=await import(pathToFileURL(resolve(service,'node_modules/jiti/lib/jiti.mjs')).href),jiti=createJiti(pathToFileURL(resolve(service,'package.json')).href,{interopDefault:false});
    const contracts={'hooks/matcher.ts':['matchingCommands','passesIfFilter'],'hooks/decisions.ts':['tryParseJson','jsonBlockVerdict'],'hooks/runners.ts':['runPromptHook','runAgentHook','timeoutMs','sessionEndTimeoutMs'],'internal/agent-run.ts':['setAgentRunner']};
   for(const [path,names]of Object.entries(contracts)){const module=await jiti.import('pi-code/extensions/'+path);for(const name of names)if(typeof module[name]!=='function')throw Error(`pi-code Hook 接口已变化：${path}:${name}`);}
  }
 }
 const files=Object.values(piInternalContracts).map(contract=>contract.path);
 if(installed){
  const packageRoot=await realpath(resolve(service,'node_modules/@earendil-works/pi-coding-agent')),metadata=JSON.parse(await readFile(resolve(packageRoot,'package.json'),'utf8'));
  const entry=resolve(packageRoot,metadata.exports['.'].import),dir=dirname(entry);
  for(const [name]of declared){const actual=JSON.parse(await readFile(resolve(service,'node_modules',name,'package.json'),'utf8'));if(actual.version!==version)throw Error(`已安装 ${name}@${actual.version}，需要 pnpm install --frozen-lockfile`);}
  const visited=new Set();
  async function checkInstalledPi(path){
   path=await realpath(path);
   if(visited.has(path))return;visited.add(path);
   const actual=JSON.parse(await readFile(path,'utf8'));
   if(actual.version!==version)throw Error(`已安装的 Pi 依赖副本不一致：${actual.name}@${actual.version}`);
   for(const name of Object.keys(actual.dependencies||{}))if(/^@earendil-works\/(?:chord|pi-(?:ai|agent-core|coding-agent|mcp|codemode|tui|telemetry))$/.test(name))await checkInstalledPi(findPackageJSON(name,pathToFileURL(path).href));
  }
  for(const [name]of declared)await checkInstalledPi(findPackageJSON(name,pathToFileURL(resolve(service,'package.json')).href));
  for(const contract of Object.values(piInternalContracts)){
   await access(resolve(dir,contract.path));
   const module=await import(pathToFileURL(resolve(dir,contract.path)).href);
   assertPiShape(contract.path,module,contract.exports);
  }
  const aiRoot=dirname(findPackageJSON('@earendil-works/pi-ai',pathToFileURL(entry).href));
  const aiMetadata=JSON.parse(await readFile(resolve(aiRoot,'package.json'),'utf8'));
  const ai=await import(pathToFileURL(resolve(aiRoot,aiMetadata.exports['.'].import)).href);
  assertPiShape('pi-ai',ai,{getCurrentSystemMessage:'function',getCurrentTools:'function'});
  const estimates=await import(pathToFileURL(resolve(aiRoot,aiMetadata.exports['./utils/*'].import.replace('*','estimate'))).href);
  assertPiShape('pi-ai/utils/estimate',estimates,{estimateContextTokens:'function',estimateTextTokens:'function'});
  const sdk=await import(pathToFileURL(entry).href);
  for(const name of ['createAgentSession','createExtensionRuntime','DefaultResourceLoader','DefaultPackageManager','ModelRuntime','createMcpExtension','createToolSearchExtension','createCodemodeExtension','buildContextEntries','buildSessionProjection'])if(typeof sdk[name]!=='function')throw Error(`Pi SDK 接口已变化：${name}`);
  assertPiVersion(sdk.VERSION);
  assertPiShape('pi-coding-agent',sdk,{detectSupportedImageMimeTypeFromFile:'function'});
  assertPiMembers('maintenance',sdk.AgentSession.prototype);
  assertPiMembers('nestedTools',sdk.AgentSession.prototype);
  assertPiMembers('pluginEntries',sdk.SessionManager.inMemory(service));
  await access(resolve(dir,'../docs/codemode.md'));
  const runtime=sdk.createExtensionRuntime();
  for(const name of ['register','unregister','list'])if(typeof runtime.mcpServers[name]!=='function')throw Error(`Pi MCP 注册接口已变化：${name}`);
  runtime.invalidate();
 }
 return {version,...(piCodeVersion?{piCodeVersion}:{}),packages:declared.map(([name])=>name),internalAdapters:files};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const service=process.argv[2]?resolve(process.argv[2]):resolve(dirname(fileURLToPath(import.meta.url)),'..');
 const result=await verifyPi(service);console.log(`Pi ${result.version}：依赖锁、安装版本及宿主适配接口一致。`);
}
