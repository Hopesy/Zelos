import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { builtinSkill } from '../dist/builtin-skills.js';
import { SkillPackagesService } from '../dist/skill-packages.js';
import { AgentResources } from '../dist/agent-resources.js';
import { resolveScene } from '../dist/task-scenes.js';

test('native scene bundles work without an installed skill, source checkout or global installation', async()=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-scene-skills-'));
  try {
    const bundle=await builtinSkill('extract-terminal-strip-drawings');
    assert.ok(bundle.files.some(file=>file.path==='scripts/run.py'));
    assert.ok(bundle.files.some(file=>file.path==='references/terminal-result.schema.json'));
    assert.ok(bundle.files.some(file=>file.path==='scripts/import_mcp_pages.py'));
    assert.ok(bundle.files.every(file=>!/(^|\/)(__pycache__|bin|obj|\.venv)(\/|$)/.test(file.path)));
    await assert.rejects(()=>builtinSkill('../escape'),/未提供内置技能/);
    await assert.rejects(()=>builtinSkill('terminal-strip'),/未提供内置技能/);
    const db={rows:async()=>[]};
    const packages=new SkillPackagesService(db,{dataDir:root});
    const plain=await packages.forTask('owner',root,'ordinary');assert.deepEqual(plain.skills,[]);assert.deepEqual(plain.bundles,[]);
    const required=await packages.forTask('owner',root,'scene',[],['extract-terminal-strip-drawings']);
    assert.equal(required.skills.length,1);assert.equal(required.bundles[0].builtin,true);
    assert.match(await readFile(required.skills[0].filePath,'utf8'),/Extract Terminal Strip Drawings/);
    const again=await packages.forTask('owner',root,'followup',[],['extract-terminal-strip-drawings']);
    assert.equal(again.bundles[0].checksum,required.bundles[0].checksum);
    await assert.rejects(()=>packages.forTask('owner',root,'broken',[],['not-installed']),/场景必需技能.*加载失败/);
    // A user's same-name package cannot replace an application scene's contract.
    const collisions=new SkillPackagesService({rows:async()=>[{name:'extract-terminal-strip-drawings',package_files:[]} ]},{dataDir:root});
    const stable=await collisions.forTask('owner',root,'collision',[],['extract-terminal-strip-drawings']);
    assert.equal(stable.skills.length,1);assert.equal(stable.bundles[0].checksum,required.bundles[0].checksum);

    const calls=[];
    const devices={call:async(_owner,request)=>{
      calls.push(request);assert.equal(request.tool,'install_skill');
      const baseDir='C:\\Zelos\\skills\\'+request.args.name;
      return {checksum:request.args.checksum,baseDir,filePath:baseDir+'\\SKILL.md',path:'skills/'+request.args.name+'/SKILL.md'};
    }};
    const service=new AgentResources({dataDir:root},db,devices,{},packages,{task:async()=>undefined});
    const task={id:randomUUID(),owner_id:randomUUID(),scene_context:resolveScene({id:'drawings'})};
    const snapshot=target=>({metadata:{target,diagnostics:[],skills:[]},discoveredSkills:[],prompts:[]});
    const cloud=await service.prepare(task,'cloud',new AbortController().signal,false,undefined,snapshot('cloud'));
    assert.match(cloud.scenePrompt,/location="\.zelos\/runtime\/skills\/[a-f0-9]+\/extract-terminal-strip-drawings\/SKILL.md"/);
    assert.equal((cloud.scenePrompt.match(/# Extract Terminal Strip Drawings/g)||[]).length,1);
    assert.doesNotMatch(cloud.scenePrompt,/zelos-scene-skills-/);
    assert.equal(cloud.metadata.skills[0].source,'builtin');
    const local=await service.prepare(task,'local',new AbortController().signal,false,undefined,snapshot('desktop'));
    assert.match(local.scenePrompt,/location="C:\\Zelos\\skills\\extract-terminal-strip-drawings\\SKILL.md"/);
    assert.equal(calls.length,1);assert.equal(calls[0].args.files.length,bundle.files.length);
    const digitalTask={...task,scene_context:resolveScene({id:'digitize-drawings',templateId:'digitize'})};
    for(const target of ['cloud','desktop']) {
      const digital=await service.prepare(digitalTask,'digital',new AbortController().signal,false,undefined,snapshot(target));
      assert.match(digital.scenePrompt,/<skill name="digitize-drawing"/);
      assert.doesNotMatch(digital.scenePrompt,/<skill name="extract-terminal-strip-drawings"/);
      assert.match(digital.scenePrompt,/digitization-result.json/);
      assert.equal(digitalTask.scene_context.qualityPolicy,undefined);
      const loaded=digital.nativeSkills.skills.find(skill=>skill.name==='digitize-drawing');
      assert.ok(loaded.filePath.replaceAll('\\','/').endsWith('digitize-drawing/SKILL.md'));
    }
    const ordinary=await service.prepare({...task,scene_context:null},'ordinary',new AbortController().signal,false,undefined,snapshot('cloud'));
    assert.equal(ordinary.scenePrompt,'');assert.deepEqual(ordinary.nativeSkills.skills,[]);
    for(const request of [{agent_state:{resourceChoices:[{kind:'skill',id:'builtin:digitize-drawing',name:'digitize-drawing'}]}},{prompt:'/skill:digitize-drawing run'}]){
      const chosen=await service.prepare({...task,...request,scene_context:null},'selected',new AbortController().signal,false,undefined,snapshot('cloud'));
      assert.deepEqual(chosen.nativeSkills.skills.map(value=>value.name),['digitize-drawing']);
    }
    await assert.rejects(()=>packages.forTask('owner',root,'missing-plugin',[],['digitize-drawing'],['digitize-drawing'],false),/加载失败/);
  } finally {
    const inside=relative(tmpdir(),root);
    if(inside.startsWith('zelos-scene-skills-')&&!inside.startsWith('..')&&!isAbsolute(inside))await rm(root,{recursive:true,force:true});
  }
});
