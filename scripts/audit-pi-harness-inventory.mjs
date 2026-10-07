// Inventory, not a compatibility test. Keep every declared surface visible so
// subsequent audits cannot silently sample only a few convenient SDK APIs.
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'server/node_modules/@earendil-works/pi-coding-agent/dist');
const sources = {};
async function source(path) {
  const text = await readFile(join(dist, path), 'utf8');
  sources[path] = createHash('sha256').update(text).digest('hex');
  return text;
}
function declarations(text, names) {
  return Object.fromEntries(names.map(name => {
    const found = new RegExp('^export (?:declare )?(?:interface|class) ' + name + '\\b[^\\n]*\\{([\\s\\S]*?)^}', 'm').exec(text);
    if (!found) throw Error('Missing declaration: ' + name);
    const members = [...found[1].matchAll(/^    (?:(?:readonly|get|set|static|async) )?([A-Za-z_$][\w$]*)(?=[?<( :])/gm)]
      .map(match => match[1]).filter(name => !['private','protected','constructor'].includes(name));
    return [name, [...new Set(members)]];
  }));
}
const extensions = await source('core/extensions/types.d.ts');
const sessionManager = await source('core/session-manager.d.ts');
const result = {
  note: 'Inventory only. Presence in this list does not imply Zelos support or tested parity.',
  sdkVersion: JSON.parse(await readFile(join(dist, '../package.json'), 'utf8')).version,
  surfaces: {
    ...declarations(extensions, ['ExtensionAPI','ExtensionUIContext','ExtensionContext','ExtensionToolContext','ExtensionCommandContext','ReplacedSessionContext','ToolDefinition']),
    ...declarations(await source('core/model-registry.d.ts'), ['ModelRegistry']),
    ...declarations(await source('core/agent-session.d.ts'), ['AgentSession']),
    ...declarations(await source('core/settings-manager.d.ts'), ['Settings','CompactionSettings','BranchSummarySettings','RetrySettings','ProviderRetrySettings','ImageSettings','ThinkingBudgetsSettings','CodemodeSettings']),
    ReadonlySessionManager:[...sessionManager.match(/^export type ReadonlySessionManager = [^\n]+/m)[0].matchAll(/"([^"]+)"/g)].map(match=>match[1]),
  },
  extensionEvents: [...extensions.matchAll(/on\(event: "([^"]+)"/g)].map(match => match[1]),
  builtInCommands: [...(await source('core/slash-commands.js')).matchAll(/name: "([^"]+)"/g)].map(match => match[1]),
  builtInExtensions: [...(await source('extensions/index.js')).matchAll(/name: "([^"]+)"/g)].map(match => match[1]),
  sources,
};
result.zelosSourceHashes={};
for(const name of ['agent.ts','agent-execution.ts','agent-sessions.ts','plugin-worker.mjs','plugin-bridge.ts','model-runtime.ts','model-accounts.ts','models.ts','agent-native-extensions.ts','agent-codemode.ts','agent-context-native.ts','agent-attachments.ts','mcp-schema.ts','mcp-runtime.ts','mcp-runner.mjs','plugin-packages.ts','workspace-resource-settings.ts']) {
  result.zelosSourceHashes[name]=createHash('sha256').update(await readFile(join(root,'server/src',name))).digest('hex');
}
// The installed package also carries the official docs and examples; these
// are the same 1.0.2 baseline rather than a moving upstream checkout.
for (const folder of ['docs','examples/extensions']) {
  const entries = await readdir(join(dist, '..', folder), { withFileTypes:true });
  result[folder === 'docs' ? 'officialDocuments' : 'officialExamples'] = entries.map(entry => entry.name).sort();
}
const examplesRoot=join(dist,'..','examples/extensions');
async function codeFiles(path) {
  const entries=await readdir(path,{withFileTypes:true});
  return (await Promise.all(entries.filter(entry=>!['node_modules','.git'].includes(entry.name)).map(entry=>entry.isDirectory()?codeFiles(join(path,entry.name)):/\.(ts|js|mjs)$/.test(entry.name)?[join(path,entry.name)]:[]))).flat();
}
result.exampleSourceIndex={};
for(const entry of await readdir(examplesRoot,{withFileTypes:true})) {
  if(entry.name==='README.md')continue;
  const files=entry.isDirectory()?await codeFiles(join(examplesRoot,entry.name)):[join(examplesRoot,entry.name)];
  const contents=await Promise.all(files.map(path=>readFile(path,'utf8'))),text=contents.join('\n');
  const matches=regex=>[...new Set([...text.matchAll(regex)].map(match=>match[1]))].sort();
  result.exampleSourceIndex[entry.name]={files:files.map(path=>path.slice(examplesRoot.length+1).replaceAll('\\','/')),
    hash:createHash('sha256').update(text).digest('hex'),
    apiReferences:matches(/\bpi\.(\w+)\s*[(<]/g),uiReferences:matches(/\bui\.(\w+)\s*[(<]/g),
    modelRegistryReferences:matches(/\bmodelRegistry\.(\w+)\s*[(<]/g),
    eventReferences:matches(/\.on\(\s*["']([^"']+)["']/g),
    usesChildProcess:/node:child_process/.test(text),usesTerminatingResult:/terminate:\s*true/.test(text)};
}
const output = resolve(root, 'web/qa/pi-harness-full-2026-10-06/inventory.json');
await mkdir(dirname(output), { recursive:true });
await writeFile(output, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({version:result.sdkVersion,counts:Object.fromEntries(Object.entries(result.surfaces).map(([key,value])=>[key,value.length])),events:result.extensionEvents.length,commands:result.builtInCommands.length,examples:result.officialExamples.length,output},null,2));
