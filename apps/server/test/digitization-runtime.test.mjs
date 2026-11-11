import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {mkdtemp,mkdir,readFile,writeFile,readdir,rm} from 'node:fs/promises';
import {join,relative} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {SkillRuntime,validateSkillCall,skillRuntimeBinding} from '../dist/skill-runtime.js';
import {nativeSkillFixture} from './helpers/skill-runtime-fixture.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {projectCompletionProblem,requiresDigitizationProject} from '../dist/project-delivery.js';
import {localAgentTools} from '../dist/local-agent-tools.js';

test('single original completion requires registration; screen/review retain their own scope',async()=>{
  for(const templateId of [undefined,'digitize']){
    const parent={id:randomUUID(),scene_context:{id:'digitize-drawings',templateId}};
    assert.equal(requiresDigitizationProject(parent),true);
    assert.match(await projectCompletionProblem({query:async()=>({rows:[parent]})},parent.id),/单张原图/);
    assert.equal(requiresDigitizationProject({...parent,parent_task_id:randomUUID()}),false);
  }
  for(const templateId of ['screen','review'])assert.equal(requiresDigitizationProject({scene_context:{id:'digitize-drawings',templateId}}),false);
});

test('tool records a host receipt before returning the compact model result',async()=>{
  const receipt={id:randomUUID(),action:'prepare',output:'deliverables/input',sourceSha256:'a'.repeat(64),toolchainChecksum:'b'.repeat(64),files:{'deliverables/input/source.png':'c'.repeat(64)},jobs:[]};
  const events=[];
  const tool=localAgentTools({call:async()=>({value:{action:receipt.action},receipt,event:'digitization_receipt'})},{},{id:randomUUID(),scene_context:{id:'digitize-drawings'}},'win32','run',async(type,data)=>events.push({type,data}),()=>{}).find(t=>t.name==='run_skill');
  await tool.execute('call',{action:'prepare',source:'original.pdf',output:'deliverables/input'});
  assert.deepEqual(events,[{type:'digitization_receipt',data:receipt}]);
});


test('skill validation checks declared paths, command arguments and registered source identity',async t=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-skill-paths-'));t.after(()=>rm(root,{recursive:true,force:true}));
 await writeFile(join(root,'source.pdf'),'source');
 const args={skill:'digitize-drawing',command:'prepare',args:{source:'source.pdf',output:'out'}};
 const seen=[];await validateSkillCall(root,args,async(path,write)=>seen.push([path,write]));
 assert.deepEqual(seen,[['source.pdf',false],['out',true]]);
 await assert.rejects(validateSkillCall(root,{...args,args:{...args.args,output:'../escape'}}));
 await assert.rejects(validateSkillCall(root,{...args,args:{...args.args,output:'input/overwrite'}}));
 await assert.rejects(validateSkillCall(root,{...args,args:{...args.args,script:'task.py'}}));
 await assert.rejects(validateSkillCall(root,args,undefined,{sha256:'f'.repeat(64),bytes:6}),/已登记原件/);
});

test('abort reaps the native skill process; restart reaps a persisted orphan',async t=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-skill-cancel-'));t.after(()=>rm(root,{recursive:true,force:true,maxRetries:5}));
 const state=join(root,'state'),runtime=new SkillRuntime(state);t.after(()=>runtime.close());
 const controller=new AbortController(),id=randomUUID();
 const skill=join(root,'fixture-skill');await nativeSkillFixture({hold:true}).write(skill);
 const pending=runtime.execute(root,{id,taskId:randomUUID(),binding:await skillRuntimeBinding(skill),args:{skill:'runtime-fixture',command:'inspect',args:{}}},controller.signal);
 const caught=assert.rejects(pending);
 let pid;for(let n=0;n<500;n++){pid=await readFile(join(root,'skill-ready'),'utf8').catch(()=>null);if(pid)break;await delay(20);}
 assert.ok(pid,'native skill reached its blocking operation');controller.abort();await caught;
 assert.throws(()=>process.kill(Number(pid),0),{code:'ESRCH'});
 const record=JSON.parse(await readFile(join(state,'skill-runs',id+'.json'),'utf8'));assert.equal(record.status,'cancelled');
 const orphanId=randomUUID(),request=join(root,'orphan-request.json');await writeFile(request,'{}');
 const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)',request],{windowsHide:true,detached:process.platform!=='win32',stdio:'ignore'});
 const ended=once(child,'exit');await writeFile(join(state,'skill-runs',orphanId+'.json'),JSON.stringify({id:orphanId,status:'running',pid:child.pid,request}));
 await runtime.flush();await ended;
 assert.equal(JSON.parse(await readFile(join(state,'skill-runs',orphanId+'.json'),'utf8')).status,'interrupted');
});
