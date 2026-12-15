import {readdir,readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {resolve,join} from 'node:path';
for(const file of await readdir('apps/server/dist/builtin-skills')){
 const bundle=JSON.parse(await readFile(join('apps/server/dist/builtin-skills',file),'utf8'));
 const descriptor=bundle.files.find(item=>item.path==='runtime.json');if(!descriptor)continue;
 const manifest=JSON.parse(Buffer.from(descriptor.data,'base64').toString('utf8'));
 if(manifest.format==='zelos.skill-runtime.v2'&&!manifest.image)continue;
 const source=resolve('skills',bundle.name,'runtime');
 const result=spawnSync('docker',['build','--label','io.zelos.skill-runtime='+manifest.checksum,'-t',manifest.image,source],{stdio:'inherit',windowsHide:true});
 if(result.status!==0)throw Error('Skill image build failed: '+bundle.name);
 console.log('Skill runtime image ready: '+manifest.image);
}
