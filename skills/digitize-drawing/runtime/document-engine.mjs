// Fixed business operations use the same published workers as REST and MCP.
// Job ownership, leases and immutable receipts remain with SkillRuntime.
import {readFile,writeFile,mkdir,mkdtemp,copyFile,stat,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const artifactName=name=>{if(typeof name!=='string'||!(/^[a-zA-Z0-9_.-]+$/.test(name))||name==='.'||name==='..')throw Error('Invalid document artifact name');return name;};
const root=dirname(fileURLToPath(import.meta.url));
const locked=JSON.parse(await readFile(join(root,'package-lock.json'),'utf8')).packages;
export async function documentEnvironment(){
  const packages={};
  for(const name of Object.keys(locked[''].dependencies)){
    // The pinned packages ship assets beside src, independently of the consumer.
    const directory=resolve(dirname(fileURLToPath(import.meta.resolve(name))),'..');
    const metadata=JSON.parse(await readFile(join(directory,'package.json'),'utf8'));
    const expectedVersion=locked['node_modules/'+name].version;
    if(metadata.name!==name||metadata.version!==expectedVersion)throw Error('Document package version differs: '+name);
    packages[name]={version:metadata.version,directory};
  }
  const fonts=join(packages['zelos-recad'].directory,'assets/fonts');
  if(!(await stat(fonts)).isDirectory())throw Error('ReCAD bundled fonts are missing');
  return {packages,fonts};
}

export async function runDocumentEngine(kind,input,output,_python,controls={}){
  await documentEnvironment();
  await mkdir(output,{recursive:true});
  let result;
  if(kind==='cad'){
    const {decodeBundle}=await import('zelos-recad/bundle');
    const {runWorker}=await import('zelos-recad/runtime');
    const bundle=decodeBundle(input),stage=await mkdtemp(join(output,'.cad-worker-')),directory=join(stage,'input');
    try{
      await mkdir(directory);
      const source=join(directory,bundle.fileName);await writeFile(source,bundle.bytes,{flag:'wx'});
      let resources;
      if(bundle.resources){
        for(const [name,bytes]of bundle.resources.files){const file=join(directory,name);await mkdir(dirname(file),{recursive:true});await writeFile(file,bytes,{flag:'wx'});}
        resources=join(directory,'resources.json');await writeFile(resources,JSON.stringify(bundle.resources.manifest),{flag:'wx'});
      }
      const native=join(stage,'native');await mkdir(native);
      result=await runWorker({source,output:native,request:bundle.request,resources,serverFonts:{bundled:true},recovery:'strict'},controls);
      for(const artifact of result.artifacts)await copyFile(join(native,artifactName(artifact.name)),join(output,artifact.name));
    }finally{await rm(stage,{recursive:true,force:true});}
  }else if(kind==='pdf'){
    const {requestSchema}=await import('zelos-repdf/protocol');
    const {runWorker}=await import('zelos-repdf/runtime');
    const source=resolve(input.source),before=hash(await readFile(source));
    result=await runWorker({source,output,request:requestSchema.parse(input.request)},controls);
    if(result.sourceSha256!==before||hash(await readFile(source))!==before)throw Error('PDF changed during processing');
  }else throw Error('Unknown document engine: '+kind);
  for(const artifact of result.artifacts){
    const bytes=await readFile(join(output,artifactName(artifact.name)));
    if(bytes.length!==artifact.bytes||hash(bytes)!==artifact.sha256)throw Error('Document artifact hash/size mismatch: '+artifact.name);
  }
  await writeFile(join(output,'result.json'),JSON.stringify(result,null,2));
  return result;
}

async function main(){
  const [command,file,output,python]=process.argv.slice(2);
  if(command==='environment')return console.log(JSON.stringify(await documentEnvironment()));
  if(command==='doctor'){
    const {prepareRecadRuntime}=await import('zelos-recad/setup');
    const {capabilities}=await import('zelos-recad/contracts');
    const {checkEngine}=await import('zelos-repdf/runtime');
    const cad=await prepareRecadRuntime(),pdf=await checkEngine();
    return console.log(JSON.stringify({environment:await documentEnvironment(),recad:{ready:cad.pdfPngProbe===true,version:capabilities.version,health:'ready'},repdf:pdf}));
  }
  const controller=new AbortController();
  const stop=()=>controller.abort();process.once('SIGTERM',stop);process.once('SIGINT',stop);
  try{await runDocumentEngine(command,JSON.parse(await readFile(file,'utf8')),output,python,{signal:controller.signal,timeoutMs:300000});}
  finally{process.removeListener('SIGTERM',stop);process.removeListener('SIGINT',stop);}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
