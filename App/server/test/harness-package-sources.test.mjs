import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,access,symlink} from 'node:fs/promises';
import {join,relative} from 'node:path';
import {tmpdir} from 'node:os';
import {PluginProcess} from '../dist/plugin-process.js';
import {pluginSource,packageInstallationSchema} from '../dist/plugin-source.js';

test('local snapshots, live development reload and native per-package resource filters',{timeout:30000},async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-package-source-')),source=join(root,'dev'),snapshot=join(root,'snapshot'),development=join(root,'development');
 await mkdir(source);await mkdir(join(source,'prompts'));await mkdir(join(source,'skills','example'),{recursive:true});
 await writeFile(join(source,'package.json'),JSON.stringify({name:'local-fixture',version:'1.0.0',pi:{extensions:['one.ts','two.ts'],prompts:['prompts'],skills:['skills']}}));
 const command=value=>`export default pi=>pi.registerCommand('one',{handler:()=>${JSON.stringify(value)}})`;
 await writeFile(join(source,'one.ts'),command('first'));await writeFile(join(source,'two.ts'),`export default pi=>pi.registerCommand('two',{handler:()=>2})`);
 await writeFile(join(source,'prompts','a.md'),'---\ndescription: sample\n---\nSample');await writeFile(join(source,'skills','example','SKILL.md'),'---\nname: example\ndescription: example skill\n---\nSkill');
 const worker=PluginProcess.local(root,true);const load=(directory,filters)=>worker.request({type:'load',cwd:root,packages:[{directory,filters}]});
 try{
  const a=await worker.request({type:'install',cwd:root,directory:snapshot,source:'local:dev'});assert.equal(a.development,false);
  const b=await worker.request({type:'install',cwd:root,directory:development,source:'local:dev',installation:{development:true}});assert.equal(b.development,true);
  await writeFile(join(source,'one.ts'),command('edited'));
  let catalog=await load(snapshot,{autoload:false,extensions:['one.ts']});assert.equal(catalog.extensions.length,1);assert.equal(catalog.prompts.length,0);assert.equal(catalog.bundles.length,0);
  assert.equal(await worker.request({type:'command',extension:0,name:'one',args:''}),'first');
  catalog=await load(development,{extensions:['one.ts'],skills:[],prompts:[]});assert.equal(catalog.extensions.length,1);
  assert.equal(await worker.request({type:'command',extension:0,name:'one',args:''}),'edited');
  await writeFile(join(source,'one.ts'),command('reloaded'));await load(development,{autoload:false,extensions:['one.ts']});
  assert.equal(await worker.request({type:'command',extension:0,name:'one',args:''}),'reloaded');
  catalog=await load(development);assert.equal(catalog.extensions.length,2);assert.equal(catalog.prompts.length,1);assert.equal(catalog.bundles.length,1);
  await assert.rejects(worker.request({type:'install',cwd:root,directory:join(root,'invalid'),source:'local:../'}),/工作空间/);
 }finally{await worker.close();await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});

test('explicit npm command and scoped private registry credentials reach installer without persisting secrets',{timeout:30000},async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-private-install-')),directory=join(root,'installed'),script=join(root,'npm-wrapper.mjs');
 await mkdir(join(root,'.pi'));await writeFile(join(root,'.pi','settings.json'),JSON.stringify({npmCommand:['must-not-execute']}));
 await writeFile(join(root,'.npmrc'),'registry=https://must-not-use.invalid\n');
 await writeFile(script,`import {mkdir,writeFile,readFile} from 'node:fs/promises';import {join} from 'node:path';
 const args=process.argv.slice(2),prefix=args[args.indexOf('--prefix')+1],credential=await readFile(process.env.npm_config_userconfig,'utf8');
 if(!credential.includes('//registry.fixture.test/private/:_authToken=private-package-token'))throw Error('Missing scoped token');
 if(process.env.npm_config_ignore_scripts!=='true'||process.env.npm_config_registry!=='https://registry.fixture.test/private/')throw Error('Installer settings lost');
 const pkg=join(prefix,'node_modules','private-fixture');await mkdir(pkg,{recursive:true});await writeFile(join(pkg,'package.json'),JSON.stringify({name:'private-fixture',version:'1.0.0'}));await writeFile(join(prefix,'receipt.json'),JSON.stringify({args,cwd:process.cwd(),userconfig:process.env.npm_config_userconfig}));`);
 const worker=PluginProcess.local(root,true);
 try{
  const result=await worker.request({type:'install',cwd:root,directory,source:'npm:private-fixture@1.0.0',npmCommand:[process.execPath,script],installation:{registry:'https://registry.fixture.test/private/',token:'private-package-token'}});
  assert.equal(JSON.stringify(result).includes('private-package-token'),false);
  const saved=await readFile(join(directory,'settings.json'),'utf8');assert.equal(saved.includes('private-package-token'),false);assert.equal(saved.includes('npmCommand'),false);
  await assert.rejects(access(join(directory,'installer.npmrc')));
  const receipt=JSON.parse(await readFile(join(directory,'npm','receipt.json'),'utf8'));assert.equal(receipt.cwd,directory);assert.equal(JSON.stringify(receipt.args).includes('private-package-token'),false);
 }finally{await worker.close();await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});

test('package sources and private credentials reject implicit filesystem and embedded auth',()=>{
 assert.equal(pluginSource('git:https://git.company.test/team/repo@main'),'git:https://git.company.test/team/repo@main');
 assert.equal(pluginSource('local:plugins\\sample'),'local:plugins/sample');
 for(const value of ['local:../secret','local:C:\\secret','git:https://name:secret@host/repo','git:https://host/a/../b','git:http://host/repo','C:\\folder'])assert.throws(()=>pluginSource(value));
 assert.equal(packageInstallationSchema.safeParse({registry:'https://host/npm/',token:'token\ninjected=true'}).success,false);
});
