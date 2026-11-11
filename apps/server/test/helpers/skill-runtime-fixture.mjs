import {createHash} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {skillChecksum} from '../../dist/skill-bundle.js';
const hash=value=>createHash('sha256').update(value).digest('hex');

/** A real, immutable Node skill with no business-package downloads. */
export function nativeSkillFixture({hold=false}={}){
  const entry=`import {readFile,writeFile} from 'node:fs/promises';import {join} from 'node:path';
const request=JSON.parse(await readFile(process.argv[2],'utf8'));
${hold?"await writeFile(join(request.root,'skill-ready'),String(process.pid));setInterval(()=>{},1000);":"await writeFile(join(request.private,'result.json'),JSON.stringify({value:{ready:true,pid:process.pid}}));"}`;
  const files={'entry.mjs':hash(entry)},checksum=hash(JSON.stringify(files));
  const content={
    'SKILL.md':'---\nname: runtime-fixture\ndescription: Exercise a native skill process\n---\nRun the inspect command.',
    'runtime.json':JSON.stringify({format:'zelos.skill-runtime.v2',entry:'entry.mjs',checksum,commands:{inspect:{parameters:{type:'object',additionalProperties:false},paths:[]}}}),
    'runtime/entry.mjs':entry,'runtime/runtime-manifest.json':JSON.stringify({checksum,files}),
  };
  const bundle={name:'runtime-fixture',files:Object.entries(content).map(([path,text])=>({path,data:Buffer.from(text).toString('base64')}))};
  return {...bundle,checksum:skillChecksum(bundle.files),async write(root){for(const [path,text]of Object.entries(content)){await mkdir(dirname(join(root,path)),{recursive:true});await writeFile(join(root,path),text);}}};
}
