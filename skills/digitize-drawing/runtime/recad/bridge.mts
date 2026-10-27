import {readFileSync,mkdirSync,writeFileSync,copyFileSync} from 'node:fs';
import path from 'node:path';
import {decodeBundle} from './src/bundle.ts';
import {runWorker} from './src/runner.ts';
const [file,output,python]=process.argv.slice(2);
const bundle=decodeBundle(JSON.parse(readFileSync(file,'utf8')));
const input=path.join(output,'input');mkdirSync(input);
const source=path.join(input,bundle.fileName);writeFileSync(source,bundle.bytes,{flag:'wx'});
let resources:string|undefined;
if(bundle.resources){
  for(const [name,bytes] of bundle.resources.files){const target=path.join(input,name);mkdirSync(path.dirname(target),{recursive:true});writeFileSync(target,bytes,{flag:'wx'});}
  resources=path.join(input,'resources.json');writeFileSync(resources,JSON.stringify(bundle.resources.manifest),{flag:'wx'});
}
const native=path.join(output,'native');mkdirSync(native);
const controller=new AbortController();
process.once('SIGINT',()=>controller.abort());process.once('SIGTERM',()=>controller.abort());
const result=await runWorker({source,output:native,request:bundle.request,resources,python,serverFonts:{bundled:true}}, {signal:controller.signal});
for(const artifact of result.artifacts)copyFileSync(path.join(native,artifact.name),path.join(output,artifact.name));
writeFileSync(path.join(output,'result.json'),JSON.stringify(result,null,2));
