import {readFile,access,realpath} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {findPackageJSON} from 'node:module';
import {readDependencyLock} from '../../../scripts/workspace-lock.mjs';

export async function verifyPi(service,{installed=true,reference}={}){
 const read=async name=>JSON.parse(await readFile(resolve(service,name),'utf8'));
 const manifest=await read('package.json'),lock=await readDependencyLock(service),declared=Object.entries(manifest.dependencies).filter(([name])=>name.startsWith('@earendil-works/pi-'));
 const version=manifest.dependencies['@earendil-works/pi-coding-agent'];
 if(!/^\d+\.\d+\.\d+$/.test(version)||reference&&version!==reference)throw Error(`Pi SDK 版本不一致：${service} (${version} / ${reference})`);
 for(const [name,pinned]of declared){if(pinned!==version||lock.packages?.['node_modules/'+name]?.version!==pinned||lock.packages?.['']?.dependencies?.[name]!==pinned)throw Error(`Pi SDK 未统一锁定：${name}`);}
 for(const [path,entry]of Object.entries(lock.packages||{}))if(/node_modules\/@earendil-works\/(?:chord|pi-(?:ai|agent-core|coding-agent|mcp|codemode|tui|telemetry))$/.test(path)&&entry.version!==version)throw Error(`Pi SDK 存在不同版本副本：${path}@${entry.version}`);
 const piCodeVersion=manifest.dependencies['pi-code'];
 if(piCodeVersion){
  for(const name of ['pi-code','jiti']){const pinned=manifest.dependencies[name];if(!/^\d+\.\d+\.\d+$/.test(pinned)||lock.packages?.['node_modules/'+name]?.version!==pinned||lock.packages?.['']?.dependencies?.[name]!==pinned)throw Error(`Hook 适配依赖未锁定：${name}`);}
  if(installed){
   for(const name of ['pi-code','jiti'])if((await read('node_modules/'+name+'/package.json')).version!==manifest.dependencies[name])throw Error(`Hook 适配依赖版本不一致：${name}`);
   const {createJiti}=await import(pathToFileURL(resolve(service,'node_modules/jiti/lib/jiti.mjs')).href),jiti=createJiti(pathToFileURL(resolve(service,'package.json')).href,{interopDefault:false});
   const contracts={'hooks/matcher.ts':['matchingCommands','passesIfFilter'],'hooks/decisions.ts':['tryParseJson','jsonBlockVerdict'],'hooks/runners.ts':['runPromptHook','runAgentHook'],'internal/agent-run.ts':['setAgentRunner']};
   for(const [path,names]of Object.entries(contracts)){const module=await jiti.import('pi-code/extensions/'+path);for(const name of names)if(typeof module[name]!=='function')throw Error(`pi-code Hook 接口已变化：${path}:${name}`);}
  }
 }
 const adapters={'core/extensions/loader.js':['loadExtensions'],'core/http-dispatcher.js':['configureHttpDispatcher'],'core/output-guard.js':['takeOverStdout'],'core/prompt-templates.js':['loadPromptTemplates','expandPromptTemplate'],
  'core/cache-stats.js':['computeCacheWaste','detectCacheMiss'],'core/mcp-servers.js':['getMcpToolExposure','validateMcpServerConfig'],
  'core/compaction/compaction.js':['prepareCompaction','estimateProjectedContextTokens'],'core/tools/path-utils.js':['resolveToCwd'],
  'utils/mime.js':['detectSupportedImageMimeTypeFromFile'],'utils/tools-manager.js':['ensureTool'],'utils/paths.js':['resolvePath'],
  'core/models-store.js':['FileModelsStore','InMemoryCodingAgentModelsStore'],'core/provider-composer.js':['composeModelProvider','validateExtensionProvider'],'core/model-config.js':['ModelConfig'],
  'extensions/llama/client.js':['LlamaClient','normalizeLlamaServerUrl'],'extensions/llama/huggingface.js':['HuggingFaceClient'],'extensions/llama/provider.js':['createLlamaProvider']};
 const files=Object.keys(adapters);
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
  for(const [file,names]of Object.entries(adapters)){await access(resolve(dir,file));const module=await import(pathToFileURL(resolve(dir,file)).href);for(const name of names)if(typeof module[name]!=='function')throw Error(`Pi 内部适配接口已变化：${file}:${name}`);}
  const aiRoot=dirname(findPackageJSON('@earendil-works/pi-ai',pathToFileURL(entry).href));
  const ai=await import(pathToFileURL(resolve(aiRoot,'dist/utils/transcript.js')).href);if(typeof ai.getCurrentSystemMessage!=='function')throw Error('Pi AI 消息投影接口已变化');
  const sdk=await import(pathToFileURL(entry).href);
  for(const name of ['createAgentSession','createExtensionRuntime','DefaultResourceLoader','DefaultPackageManager','ModelRuntime','createMcpExtension','createToolSearchExtension','createCodemodeExtension','buildContextEntries','buildSessionProjection'])if(typeof sdk[name]!=='function')throw Error(`Pi SDK 接口已变化：${name}`);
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
