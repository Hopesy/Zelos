import {readFile,writeFile,rename,rm} from 'node:fs/promises';
import {join,toNamespacedPath} from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

// Only provision the execution environment. Business scripts keep their single
// public run.mjs entry and use the host's ordinary authorized shell tool.
const request=JSON.parse(await readFile(process.argv[2],'utf8'));
if(request.command!=='prepare')throw Error('Unknown runtime command');
const specification=JSON.parse(await readFile(new URL('./python.json',import.meta.url),'utf8'));
const {python:version,...versions}=specification.versions;
if(Object.keys(versions).some(name=>!request.resources[name]))throw Error('Python dependency resource is missing');
const config={format:'xdterminal.python.v1',python:join(request.resources.python,'python.exe'),
  paths:Object.keys(versions).map(name=>toNamespacedPath(request.resources[name])),version,versions};
const probe='import sys,json,importlib.metadata as m; c=json.loads(sys.argv[1]); sys.path[:0]=c["paths"]; import PIL.Image,jsonschema,openpyxl; assert sys.version.split()[0]==c["version"]; assert all(m.version(k)==v for k,v in c["versions"].items()); print(json.dumps({"version":sys.version.split()[0],"versions":{k:m.version(k) for k in c["versions"]}}))';
const {stdout}=await promisify(execFile)(config.python,['-I','-B','-X','utf8','-c',probe,JSON.stringify(config)],{windowsHide:true,timeout:30000,encoding:'utf8'});
const target=join(request.environmentDirectory,'python.json'),temporary=target+'.'+randomUUID()+'.partial';
try{await writeFile(temporary,JSON.stringify(config),{flag:'wx'});await rename(temporary,target);}finally{await rm(temporary,{force:true});}
await writeFile(join(request.private,'result.json'),JSON.stringify({value:{ready:true,runtime:target,...JSON.parse(stdout),
  usage:'node <skill>/scripts/run.mjs --runtime '+JSON.stringify(target)+' <script.py> [arguments]'}}));
