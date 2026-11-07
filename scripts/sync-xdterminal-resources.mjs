import {readFile,writeFile,mkdir,rm,lstat} from 'node:fs/promises';
import {resolve,dirname,join,relative,isAbsolute} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

const root=resolve(fileURLToPath(new URL('../',import.meta.url))),args=process.argv.slice(2);
const check=args.includes('--check'),index=args.indexOf('--source');
if(args.some((arg,i)=>arg!=='--check'&&arg!=='--source'&&!(index>=0&&i===index+1))||index>=0&&(!args[index+1]||args[index+1].startsWith('--')))throw Error('用法：node scripts/sync-xdterminal-resources.mjs [--source <XDTerminal>] [--check]');
const source=resolve(index>=0?args[index+1]:join(root,'../XDTerminal'));
const {buildZelosSkillPackage}=await import(pathToFileURL(join(source,'apps/server/api/src/infrastructure/recognition/zelos-skill-package.mjs')).href);
const bundle=await buildZelosSkillPackage();
if(bundle.name!=='extract-terminal-strip-drawings')throw Error('XDTerminal Skill 标识变化，请审核迁移');
const target=join(root,'skills',bundle.name),recordPath=join(root,'packages/scene-library/recognition-source.json');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const prior=JSON.parse(await readFile(recordPath,'utf8').catch(error=>{if(error.code==='ENOENT')return 'null';throw error;}));
const files=Object.fromEntries(bundle.files.map(file=>[file.path,hash(Buffer.from(file.data,'base64'))]));
const safe=name=>{const path=resolve(target,name),rel=relative(target,path);if(!rel||rel.startsWith('..')||isAbsolute(rel)||name.includes('\\'))throw Error('Skill 路径无效');return path;};
// Inspect all destinations before applying changes. Preserve independently edited files.
for(const name of new Set([...Object.keys(prior?.files||{}),...Object.keys(files)])){
  const path=safe(name);let parent=path;
  while(parent!==root){if((await lstat(parent).catch(e=>{if(e.code==='ENOENT')return;throw e;}))?.isSymbolicLink())throw Error('Skill 路径含链接：'+name);parent=dirname(parent);}
  const current=await readFile(path).catch(e=>{if(e.code==='ENOENT')return;throw e;});
  if(current&&hash(current)!==files[name]&&hash(current)!==prior?.files[name])throw Error('Skill 文件有独立修改，请先合并上游：'+name);
  if(check&&(!current||hash(current)!==files[name]))throw Error('Skill 尚未同步：'+name);
}
const scenePath=join(root,'packages/scene-library/scenes.json'),scenes=JSON.parse(await readFile(scenePath,'utf8'));
const scene=scenes.find(item=>item.id==='drawings');
scene.skills=[bundle.name];scene.requiredSkills=[bundle.name];
scene.guidance='使用 extract-terminal-strip-drawings 的 XDTerminal 同源资源。先读取 SKILL.md，根据任务选择原件 MCP 准备或 prepared-input 流程。完整识别读取 references/zelos-project-source.md，按完整原件预检、登记 document 页范围、四路隔离子任务、业务脚本校验及 v4 caller-result.json 交付。主任务跟进问题、恢复和逐图核验，标准项目索引由宿主发布。筛选与复核模板按用户要求处理，保留原件、实际图像证据与人工复核项。';
scene.templates.find(t=>t.id==='recognize').prompt='请完整识别我提供的项目图纸。使用 XDTerminal 同源 Skill 和配置的 RePDF/ReCAD MCP 清点、预检全部原件，按每份完整原件派发隔离子任务，默认四路并行。遵循 Skill 的 references/zelos-project-source.md，覆盖全部页的端子、连接编号、功能、短接、电缆、芯线及去向，保留原始观察、坐标证据和待复核项。使用共用业务脚本校验并交付 v4 caller-result.json、JSON、Excel 与证据，主任务核验每份成果并汇总。';
scene.projectDelivery={format:'zelos.caller-output.v1',resultFile:'caller-result.json',resultSchema:JSON.parse(Buffer.from(bundle.files.find(file=>file.path==='references/zelos-project-result.schema.json').data,'base64'))};
scene.deliveryTemplates=['recognize'];delete scene.qualityPolicy;delete scene.connectivityTemplates;
const sceneText=JSON.stringify(scenes,null,2)+'\n';
if(check&&await readFile(scenePath,'utf8')!==sceneText)throw Error('场景合同尚未同步');
const manifest={source:'XDTerminal/apps/server/recognition/resources/skill',sourceCommit:execFileSync('git',['rev-parse','HEAD'],{cwd:source,encoding:'utf8',windowsHide:true}).trim(),name:bundle.name,
  checksum:hash(Buffer.from(JSON.stringify(bundle.files.map(file=>[file.path,file.data])))),files};
if(check){if(JSON.stringify(prior)!==JSON.stringify(manifest))throw Error('来源指纹尚未同步');}
else {
  for(const file of bundle.files){const path=safe(file.path);await mkdir(dirname(path),{recursive:true});await writeFile(path,Buffer.from(file.data,'base64'));}
  for(const name of Object.keys(prior?.files||{}))if(!files[name])await rm(safe(name),{force:true});
  await writeFile(scenePath,sceneText);await writeFile(recordPath,JSON.stringify(manifest,null,2)+'\n');
}
console.log(JSON.stringify({checked:check,name:bundle.name,files:bundle.files.length,bytes:bundle.files.reduce((n,f)=>n+Buffer.from(f.data,'base64').length,0),checksum:manifest.checksum}));
