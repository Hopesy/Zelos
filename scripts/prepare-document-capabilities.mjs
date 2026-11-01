import {mkdir,readFile,writeFile,readdir,stat,utimes,cp,copyFile} from 'node:fs/promises';
import {join,resolve,relative} from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {copyInstalledDependencies} from './cli-dependencies.mjs';
import {pruneContainer} from './prune-container.mjs';
import {requireBuildSpace,withBuildScratch,cleanBuildPath} from './build-scratch.mjs';
import {hashFile} from '../apps/server/src/native-runtime.mjs';
import {manifestSchema} from '../apps/server/src/capability-artifacts.mjs';
import {builtinCapabilityLabels} from '../apps/server/src/builtin-capabilities.mjs';
import {cadNativeDirectory,resolveDocumentMcp} from '../apps/server/src/document-mcp-command.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
export const documentCapabilityPackages={
  cad:['@dmytro-prototypes/dwg-mcp-server'],
  ocr:['tesseract.js','tesseract.js-core','@tesseract.js-data/chi_sim','@tesseract.js-data/eng'],
  documents:['pdfjs-dist','pdfkit','exceljs','docx','pptxgenjs','mammoth','ssf'],
  'pdf-connector':['@sylphx/anymd'],
  'legacy-storage':['@electric-sql/pglite'],
};
export const detachedDesktopPackages=Object.values(documentCapabilityPackages).flat();

/** Build one capability at a time; all jobs release their scratch files. */
export async function prepareDocumentCapabilities(service,output,baseUrl=process.env.ZELOS_CAPABILITY_BASE_URL,options={}){
  const names=options.names||Object.keys(documentCapabilityPackages);
  for(const name of names)if(!Object.hasOwn(documentCapabilityPackages,name))throw Error('未知的能力包：'+name);
  if(baseUrl){const url=new URL(baseUrl);if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error('能力资源发布地址须为 HTTPS 目录');baseUrl=url.href.replace(/\/$/,'');}
  const urls=name=>baseUrl?[baseUrl+'/'+name]:[];
  const stage=resolve(options.scratchRoot||join(root,'apps/desktop/.stage/document-capabilities')),artifacts=resolve(output,'capabilities');
  await requireBuildSpace(stage);await requireBuildSpace(output);
  const require=createRequire(new URL('../apps/desktop/package.json',import.meta.url)),builder=createRequire(require.resolve('electron-builder'));
  const {getPath7za}=builder('app-builder-lib/out/toolsets/7zip.js');
  const registry={schema:1,capabilities:{}},entries=[];
  for(const name of names){
    const entry=await withBuildScratch(stage,name+'-',async scratch=>{
      await requireBuildSpace(scratch);
      const runtime=join(scratch,'runtime');await mkdir(runtime);
      await writeFile(join(runtime,'package.json'),JSON.stringify({name:'@zelos/capability-'+name,private:true,type:'module'}));
      if(name==='cad'){
        let packageFile=createRequire(join(service,'package.json')).resolve('@dmytro-prototypes/dwg-mcp-server/package.json');
        if(!await stat(cadNativeDirectory(packageFile)).catch(()=>null)){
          const provisioning=join(runtime,'.cad-source');await mkdir(provisioning);
          await writeFile(join(provisioning,'package.json'),JSON.stringify({name:'@zelos/cad-provisioning'}));
          await copyInstalledDependencies(service,provisioning,documentCapabilityPackages.cad);
          const result=spawnSync(process.execPath,[join(root,'scripts/prepare-document-mcp.mjs'),provisioning],{stdio:'inherit',windowsHide:true});
          if(result.status!==0)throw Error('CAD 连接器准备失败');
          packageFile=createRequire(join(provisioning,'package.json')).resolve('@dmytro-prototypes/dwg-mcp-server/package.json');
        }
        await cp(cadNativeDirectory(packageFile),join(runtime,'cad'),{recursive:true});
        await writeFile(join(runtime,'upstream-package.json'),await readFile(packageFile));
        await cleanBuildPath(runtime,join(runtime,'.cad-source'));
      }else await copyInstalledDependencies(service,runtime,documentCapabilityPackages[name]);
      await pruneContainer(runtime);
      if(name==='cad'){
        const connection=resolveDocumentMcp({command:'zelos-document-mcp',args:['cad'],env:{}},runtime,runtime);
        const smoke=spawnSync(connection.command,['--help'],{env:{...process.env,...connection.env},windowsHide:true,encoding:'utf8',timeout:15000});
        if(smoke.status!==0)throw Error(smoke.stderr||'CAD 原生运行环境检查失败');
      }
      const files=[],epoch=new Date('2000-01-01T00:00:00Z');
      async function visit(dir){
        for(const entry of (await readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name,'en'))){
          const path=join(dir,entry.name),local=relative(runtime,path).replaceAll('\\','/');
          if(entry.isSymbolicLink())throw Error('工具资源包含链接');
          // Tesseract 7's Node loader also needs the combined OCR engines.
          const unused=(name==='ocr'&&(/\/tesseract\.js\/(?:dist|docs)\//.test(local)||/\/@tesseract\.js-data\/[^/]+\/4\.0\.0_best_int\//.test(local)))||
            (name==='cad'&&(/\/libiconv-package\//.test(local)||/\/dwg-worker\.exe$/.test(local)));
          if(unused){await cleanBuildPath(runtime,path);continue;}
          if(entry.isDirectory())await visit(path);
          else{const info=await stat(path);files.push({path:local,bytes:info.size,sha256:await hashFile(path)});await utimes(path,epoch,epoch);}
        }
        await utimes(dir,epoch,epoch);
      }
      await visit(runtime);
      const sourceFiles=Object.fromEntries(files.map(file=>[file.path,file.sha256]));
      const sourceIndex={checksum:createHash('sha256').update(JSON.stringify(sourceFiles)).digest('hex'),files:sourceFiles};
      const temporary=join(scratch,'capability.zip');
      const packed=spawnSync(await getPath7za(),['a','-tzip','-mx=6',temporary,...(await readdir(runtime)).sort()],{cwd:runtime,windowsHide:true,encoding:'utf8'});
      if(packed.status!==0)throw Error(packed.stderr||'工具能力包压缩失败');
      const archiveHash=await hashFile(temporary),archiveName=archiveHash+'.zip',archiveBytes=(await stat(temporary)).size;
      const manifest=manifestSchema.parse({schema:1,name:builtinCapabilityLabels[name],platform:process.platform,arch:process.arch,
        archive:{sha256:archiveHash,bytes:archiveBytes,urls:urls(archiveName)},files,sourceIndex});
      const bytes=Buffer.from(JSON.stringify(manifest)),sha256=createHash('sha256').update(bytes).digest('hex'),manifestName=sha256+'.capability.json';
      await mkdir(artifacts,{recursive:true});
      await copyFile(temporary,join(artifacts,archiveName));await writeFile(join(artifacts,manifestName),bytes);
      const reference={platform:process.platform,arch:process.arch,manifest:{sha256,bytes:bytes.length,urls:urls(manifestName)}};
      console.log('Detached '+name+': '+files.length+' files / '+(archiveBytes/1048576).toFixed(2)+' MiB');
      return {name,kind:'builtin',reference,archive:archiveName,manifest:manifestName,bytes:archiveBytes};
    });
    registry.capabilities[name]=entry.reference;entries.push(entry);
  }
  const descriptorDirectory=options.descriptorDirectory||output;await mkdir(descriptorDirectory,{recursive:true});
  const descriptor=join(descriptorDirectory,'builtin-capabilities.json');
  const previous=await readFile(descriptor,'utf8').then(JSON.parse).catch(error=>{if(error.code==='ENOENT')return {schema:1,capabilities:{}};throw error;});
  if(previous.schema!==1||!previous.capabilities)throw Error('内置能力目录格式无效');
  registry.capabilities={...previous.capabilities,...registry.capabilities};
  await writeFile(descriptor,JSON.stringify(registry,null,2)+'\n');
  const catalogPath=join(artifacts,'catalog.json');
  const catalog=await readFile(catalogPath,'utf8').then(JSON.parse).catch(error=>{if(error.code==='ENOENT')return {schema:1,entries:[]};throw error;});
  catalog.entries=[...catalog.entries.filter(entry=>!names.includes(entry.name)),...entries];
  await writeFile(catalogPath,JSON.stringify(catalog,null,2)+'\n');return entries;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))
  await prepareDocumentCapabilities(resolve(process.argv[2]),resolve(process.argv[3]||'release'),undefined,{names:process.argv.slice(4).length?process.argv.slice(4):undefined});
