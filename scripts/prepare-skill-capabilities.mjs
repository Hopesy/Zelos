import {mkdir,readFile,writeFile,copyFile,readdir,rm,realpath,stat} from 'node:fs/promises';
import {join,resolve,relative,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {hashFile} from '../apps/server/src/native-runtime.mjs';
import {manifestSchema,acquireArtifact} from '../apps/server/src/capability-artifacts.mjs';
import {withBuildScratch} from './build-scratch.mjs';

/** Export the exact embedded manifests and upstream archives for one Skill.
 * Online preparation and offline import retain the same content identity. */
export async function exportEmbeddedSkillCapabilities(bundle,artifacts){
  const files=new Map(bundle.files.map(file=>[file.path,Buffer.from(file.data,'base64')]));
  const descriptor=files.has('runtime.json')?JSON.parse(files.get('runtime.json')):null;
  if(!descriptor?.resources?.length)return [];
  await mkdir(artifacts,{recursive:true});
  return withBuildScratch(artifacts,'.skill-resources-',async scratch=>{
    const entries=[];
    for(const resource of descriptor.resources.filter(item=>item.platform===process.platform&&item.arch===process.arch)){
      const bytes=files.get((descriptor.runtimeDirectory||'runtime')+'/'+resource.manifest);
      if(!bytes)throw Error('技能依赖清单缺失：'+resource.manifest);
      const manifest=manifestSchema.parse(JSON.parse(bytes));
      if(manifest.platform!==resource.platform||manifest.arch!==resource.arch)throw Error('技能依赖清单平台不匹配');
      const sha256=createHash('sha256').update(bytes).digest('hex'),manifestName=sha256+'.capability.json',archiveName=manifest.archive.sha256+'.zip';
      const archive=await acquireArtifact(manifest.archive,scratch);
      await copyFile(archive,join(artifacts,archiveName));await writeFile(join(artifacts,manifestName),bytes);
      entries.push({name:manifest.name,skill:bundle.name,reference:{platform:manifest.platform,arch:manifest.arch,manifest:{sha256,bytes:bytes.length,urls:[]}},
        archive:archiveName,manifest:manifestName,bytes:manifest.archive.bytes});
    }
    return entries;
  });
}

// Run after native runtime compression. Only generated staging files are changed.
export async function prepareSkillCapabilities(target, output, baseUrl=process.env.ZELOS_CAPABILITY_BASE_URL) {
  if(baseUrl){const url=new URL(baseUrl);if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error('能力资源发布地址须为 HTTPS 目录');baseUrl=url.href.replace(/\/$/,'');}
  const urls=name=>baseUrl?[baseUrl+'/'+name]:[];
  const root=await realpath(join(target,'skill-runtimes')), artifacts=join(output,'capabilities');
  await mkdir(artifacts,{recursive:true});const entries=[];
  for(const name of await readdir(root)){
    const runtime=join(root,name),descriptor=await readFile(join(runtime,'native-runtime.json'),'utf8').then(JSON.parse).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
    if(!descriptor)continue;
    const archive=join(runtime,'native-runtime.zip'),archiveName=descriptor.sha256+'.zip';
    if(await hashFile(archive)!==descriptor.sha256)throw Error('运行环境归档已改变');
    const manifest=manifestSchema.parse({schema:1,name,platform:process.platform,arch:process.arch,
      archive:{sha256:descriptor.sha256,bytes:(await stat(archive)).size,urls:urls(archiveName)},
      files:descriptor.files,sourceIndex:JSON.parse(await readFile(join(runtime,'runtime-manifest.json'),'utf8'))});
    const bytes=Buffer.from(JSON.stringify(manifest)),sha256=createHash('sha256').update(bytes).digest('hex'),manifestName=sha256+'.capability.json';
    await copyFile(archive,join(artifacts,archiveName));await writeFile(join(artifacts,manifestName),bytes);
    const reference={platform:process.platform,arch:process.arch,manifest:{sha256,bytes:bytes.length,urls:urls(manifestName)}};
    const bundlePath=join(target,'builtin-skills',name+'.json'),bundle=JSON.parse(await readFile(bundlePath,'utf8'));
    const file=bundle.files.find(file=>file.path==='runtime.json'),old=JSON.parse(Buffer.from(file.data,'base64').toString());
    if(old.checksum!==manifest.sourceIndex.checksum)throw Error('技能与运行环境版本不同');
    file.data=Buffer.from(JSON.stringify({...old,format:'zelos.skill-runtime.v2',native:[reference]},null,2)+'\n').toString('base64');
    await writeFile(bundlePath,JSON.stringify(bundle));
    entries.push({name,reference,archive:archiveName,manifest:manifestName,bytes:manifest.archive.bytes});
    const real=await realpath(runtime),inside=relative(root,real);
    if(real!==resolve(runtime)||inside!==name||inside.includes(sep))throw Error('运行环境暂存目录无效');
    await rm(real,{recursive:true,force:true});
  }
  for(const file of await readdir(join(target,'builtin-skills'))){
    if(!file.endsWith('.json'))continue;
    entries.push(...await exportEmbeddedSkillCapabilities(JSON.parse(await readFile(join(target,'builtin-skills',file),'utf8')),artifacts));
  }
  await writeFile(join(artifacts,'catalog.json'),JSON.stringify({schema:1,entries},null,2)+'\n');
  // A standard Pi package can also be imported through the existing package UI.
  const plugin=resolve(output,'plugins','zelos-drawing-scenes');
  const prior=await realpath(plugin).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
  if(prior){if(prior!==plugin||relative(resolve(output),prior)!==join('plugins','zelos-drawing-scenes'))throw Error('业务插件暂存目录无效');await rm(prior,{recursive:true,force:true});}
  await mkdir(join(plugin,'skills'),{recursive:true});
  const scenes=JSON.parse(await readFile(join(target,'scenario-packages','scene-library','scenes.json'),'utf8')).filter(scene=>scene.requiredSkills?.length);
  for(const name of new Set(scenes.flatMap(scene=>scene.requiredSkills))){
    const bundle=JSON.parse(await readFile(join(target,'builtin-skills',name+'.json'),'utf8'));
    for(const file of bundle.files){const path=join(plugin,'skills',name,file.path);await mkdir(resolve(path,'..'),{recursive:true});await writeFile(path,Buffer.from(file.data,'base64'));}
  }
  await writeFile(join(plugin,'scenes.json'),JSON.stringify(scenes,null,2)+'\n');
  const version=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8')).version;
  await writeFile(join(plugin,'package.json'),JSON.stringify({name:'@zelos/drawing-scenes',version,type:'module',pi:{extensions:[],skills:['./skills'],prompts:[]},zelos:{scenes:'scenes.json',activation:'on-demand'}},null,2)+'\n');
  return entries;
}
