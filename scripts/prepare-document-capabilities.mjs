import {mkdir,readFile,writeFile,readdir,rm,stat,utimes,cp} from 'node:fs/promises';
import {join,resolve,relative} from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {copyInstalledDependencies} from './cli-dependencies.mjs';
import {pruneContainer} from './prune-container.mjs';
import {hashFile} from '../apps/server/src/native-runtime.mjs';
import {manifestSchema} from '../apps/server/src/capability-artifacts.mjs';
import {cadNativeDirectory,resolveDocumentMcp} from '../apps/server/src/document-mcp-command.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
export const documentCapabilityPackages={cad:['@dmytro-prototypes/dwg-mcp-server'],ocr:['tesseract.js','tesseract.js-core','@tesseract.js-data/chi_sim','@tesseract.js-data/eng']};
export async function prepareDocumentCapabilities(service,output,baseUrl=process.env.ZELOS_CAPABILITY_BASE_URL){
  if(baseUrl){const url=new URL(baseUrl);if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error('能力资源发布地址须为 HTTPS 目录');baseUrl=url.href.replace(/\/$/,'');}
  const urls=name=>baseUrl?[baseUrl+'/'+name]:[];
  const stage=resolve(root,'apps/desktop/.stage/document-capabilities'),artifacts=resolve(output,'capabilities');
  const require=createRequire(new URL('../apps/desktop/package.json',import.meta.url)),builder=createRequire(require.resolve('electron-builder'));
  const {getPath7za}=builder('app-builder-lib/out/toolsets/7zip.js');
  const registry={schema:1,capabilities:{}},entries=[];
  for(const [name,packages]of Object.entries(documentCapabilityPackages)){
    const runtime=resolve(stage,name);if(relative(stage,runtime)!==name)throw Error('无效的工具暂存目录');
    await rm(runtime,{recursive:true,force:true});await mkdir(runtime,{recursive:true});
    await writeFile(join(runtime,'package.json'),JSON.stringify({name:'@zelos/capability-'+name,private:true,type:'module'}));
    if(name==='cad'){
      const sourceRequire=createRequire(join(service,'package.json'));
      const packageFile=sourceRequire.resolve('@dmytro-prototypes/dwg-mcp-server/package.json');
      await cp(cadNativeDirectory(packageFile),join(runtime,'cad'),{recursive:true});
      await writeFile(join(runtime,'upstream-package.json'),await readFile(packageFile));
    }else await copyInstalledDependencies(service,runtime,packages);
    await pruneContainer(runtime);
    if(name==='cad'){
      const connection=resolveDocumentMcp({command:'zelos-document-mcp',args:['cad'],env:{}},runtime,runtime);
      const smoke=spawnSync(connection.command,['--help'],{env:{...process.env,...connection.env},windowsHide:true,encoding:'utf8',timeout:15000});
      if(smoke.status!==0)throw Error(smoke.stderr||'CAD 原生运行环境检查失败');
    }
    const files=[];const epoch=new Date('2000-01-01T00:00:00Z');
    async function visit(dir){
      for(const entry of (await readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name,'en'))){
        const path=join(dir,entry.name),local=relative(runtime,path).replaceAll('\\','/');
        if(entry.isSymbolicLink())throw Error('工具资源包含链接');
        // Keep the upstream engine variants: v7 passes a boolean to getCore,
        // whose Node implementation compares numeric OEM values. Real OCR uses
        // the combined engine even with OEM=1; preserve that tested behavior.
        const unused=(name==='ocr'&&(/\/tesseract\.js\/(?:dist|docs)\//.test(local)||/\/@tesseract\.js-data\/[^/]+\/4\.0\.0_best_int\//.test(local)))||
          (name==='cad'&&(/\/libiconv-package\//.test(local)||/\/dwg-worker\.exe$/.test(local)));
        if(entry.isDirectory())await visit(path);
        else if(unused)await rm(path);
        else {const info=await stat(path);files.push({path:local,bytes:info.size,sha256:await hashFile(path)});await utimes(path,epoch,epoch);}
      }
      await utimes(dir,epoch,epoch);
    }
    await visit(runtime);
    const sourceFiles=Object.fromEntries(files.map(file=>[file.path,file.sha256]));
    const sourceIndex={checksum:createHash('sha256').update(JSON.stringify(sourceFiles)).digest('hex'),files:sourceFiles};
    const temporary=join(stage,name+'.zip');await rm(temporary,{force:true});
    const packed=spawnSync(await getPath7za(),['a','-tzip','-mx=6',temporary,...(await readdir(runtime)).sort()],{cwd:runtime,windowsHide:true,encoding:'utf8'});
    if(packed.status!==0)throw Error(packed.stderr||'工具能力包压缩失败');
    const archiveHash=await hashFile(temporary),archiveName=archiveHash+'.zip',archiveBytes=(await stat(temporary)).size;
    const manifest=manifestSchema.parse({schema:1,name:name==='cad'?'CAD 图纸解析':'OCR 文字识别',platform:process.platform,arch:process.arch,
      archive:{sha256:archiveHash,bytes:archiveBytes,urls:urls(archiveName)},files,sourceIndex});
    const bytes=Buffer.from(JSON.stringify(manifest)),sha256=createHash('sha256').update(bytes).digest('hex'),manifestName=sha256+'.capability.json';
    await mkdir(artifacts,{recursive:true});await (await import('node:fs/promises')).copyFile(temporary,join(artifacts,archiveName));await writeFile(join(artifacts,manifestName),bytes);
    const reference={platform:process.platform,arch:process.arch,manifest:{sha256,bytes:bytes.length,urls:urls(manifestName)}};
    registry.capabilities[name]=reference;entries.push({name,kind:'builtin',reference,archive:archiveName,manifest:manifestName,bytes:archiveBytes});
    console.log(`Detached ${name}: ${files.length} files / ${(archiveBytes/1048576).toFixed(2)} MiB`);
  }
  await writeFile(join(service,'dist','builtin-capabilities.json'),JSON.stringify(registry,null,2)+'\n');
  const catalogPath=join(artifacts,'catalog.json'),catalog=JSON.parse(await readFile(catalogPath,'utf8'));
  catalog.entries=[...catalog.entries.filter(entry=>!registry.capabilities[entry.name]),...entries];
  await writeFile(catalogPath,JSON.stringify(catalog,null,2)+'\n');return entries;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await prepareDocumentCapabilities(resolve(process.argv[2]),resolve(process.argv[3]||'release'));
