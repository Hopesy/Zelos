import { PI_COMPATIBILITY_VERSION } from '../src/pi/contracts.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {SessionManager,SettingsManager} from '@earendil-works/pi-coding-agent';
import {cacheDiagnostics,cacheMissNotice} from '../dist/harness-diagnostics.js';
import {harnessSettingsSchema,nativeHarnessSettings} from '../dist/harness-settings.js';

test('native cache diagnostics distinguish cache misses, unsupported caching, compaction and model changes',()=>{
 const manager=SessionManager.inMemory(),settings=SettingsManager.inMemory({showCacheMissNotices:true,cacheWarming:'idle'}),session={sessionManager:manager,settingsManager:settings,modelRuntime:{getModel:()=>({cost:{cacheRead:1}})}};
 const message=(model,input,cacheRead,timestamp)=>({role:'assistant',provider:'fixture',model,api:'openai-completions',stopReason:'stop',content:[{type:'text',text:'never exported'}],timestamp,usage:{input,output:1,cacheRead,cacheWrite:0,cost:{input:input/100000,output:0,cacheRead:cacheRead/1000000,cacheWrite:0,total:0}}});
 const first=message('m',30000,0,1000);assert.equal(cacheMissNotice(session,first),undefined);manager.appendMessage(first);
 assert.equal(cacheMissNotice(session,message('m',30000,0,2000)),undefined,'a provider that never reported caching is not accused of losing it');
 manager.appendMessage(message('m',0,30000,2000));
 const changed=cacheMissNotice(session,message('m2',30000,0,400000));assert.equal(changed.cacheMiss.modelChanged,true);assert.equal(changed.cacheMiss.missedTokens,30000);assert.match(changed.message,/切换模型/);
 const idle=cacheMissNotice(session,message('m',30000,0,400000));assert.match(idle.message,/空闲/);
 const override=harnessSettingsSchema.parse({showCacheMissNotices:true,notices:{cacheMisses:false}});
 const muted=SettingsManager.inMemory(nativeHarnessSettings(override));
 assert.equal(cacheMissNotice({...session,settingsManager:muted},message('m',30000,0,400000)),undefined);
 manager.appendCompaction('summary',manager.getLeafId(),30000);assert.equal(cacheMissNotice(session,message('m',30000,0,500000)),undefined);
 const decision={phase:'idle',action:'stop',warmCost:0.2,missCost:0.1,continuationProbability:0.5,expectedSavings:-0.15,economicsAvailable:true};
 session.cacheWarmingStatus={state:'inactive',reason:'stopped by extension',decision,extensionOverride:true};
 const data=cacheDiagnostics(session);assert.equal(data.mode,'idle');assert.equal(data.extensionOverride,true);assert.deepEqual(data.decision,decision);assert.match(data.reasonText,/插件/);
});

test('diagnostic export is account scoped and excludes credentials, paths, content and tool payloads',{timeout:60000},async t=>{
 const dir=await mkdtemp(join(tmpdir(),'zelos-diagnostics-'));Object.assign(process.env,{DATA_DIR:dir,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_MODEL:'',AGENT_API_KEY:''});
 const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js');const app=await createApp(true),http=app.getHttpAdapter().getInstance(),db=app.get(Database);
 t.after(async()=>{await app.close();await rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});});
 const register=async email=>{const result=await http.inject({method:'POST',url:'/api/auth/register',payload:{email,name:'Fixture',password:randomUUID()}});assert.equal(result.statusCode,201,result.body);return {id:result.json().id,cookie:result.cookies.map(item=>item.name+'='+item.value).join('; ')};};
 const owner=await register('owner@diagnostics.test'),other=await register('other@diagnostics.test'),task=randomUUID(),workspace=(await db.one('SELECT id FROM workspace_catalog WHERE owner_id=$1 LIMIT 1',[owner.id])).id;
 await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,workspace_id,agent_state) VALUES($1,$2,'Secret title','Secret prompt','completed',$3,$4)",[task,owner.id,workspace,JSON.stringify({contextOperation:{id:'op',status:'failed',error:'credential-secret'}})]);
 await db.query("INSERT INTO events(task_id,type,data) VALUES($1,'tool_end',$2)",[task,JSON.stringify({args:{key:'credential-secret'},output:'private-output',cwd:dir})]);
 await db.query('UPDATE workspace_catalog SET plugin_runtime=$2 WHERE id=$1',[workspace,JSON.stringify({version:1,sdkVersion:PI_COMPATIBILITY_VERSION,extensions:[{name:'fixture',path:dir,tools:[],commands:[],flags:[{name:'key',type:'string',configured:true,value:'credential-secret'}],terminal:[],conditions:[],adaptations:[]}],errors:[{message:'credential-secret'}]})]);
 const request=cookie=>http.inject({method:'GET',url:`/api/tasks/${task}/context/diagnostics`,headers:{cookie}});
 const result=await request(owner.cookie);assert.equal(result.statusCode,200,result.body);const data=result.json();assert.equal(data.versions.sdk,PI_COMPATIBILITY_VERSION);assert.equal(data.plugins.lastLoad.errors,1);assert.equal(data.operations.context.failed,true);assert.equal(data.events[0].count,1);
 for(const secret of ['Secret prompt','Secret title','credential-secret','private-output',dir])assert.equal(result.body.includes(secret),false);
 const denied=await request(other.cookie);assert.ok([403,404].includes(denied.statusCode),denied.body);
});
