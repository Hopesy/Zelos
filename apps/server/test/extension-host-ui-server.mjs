import { createServer } from 'node:http';
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
const directory = await mkdtemp(join(tmpdir(), 'zelos-extension-host-ui-')), requests = [];
const remote = createServer(async (req, res) => {
  let raw = ''; for await (const chunk of req) raw += chunk; requests.push(JSON.parse(raw));
  if(process.env.SUBTASK_FIXTURE==='1'){
    const body=JSON.parse(raw),first=JSON.stringify(body.messages.find(m=>m.role==='user')?.content),results=body.messages.filter(m=>m.role==='tool');
    const respond=(name,args,text)=>{res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta:name?{role:'assistant',tool_calls:[{index:0,id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]}:{role:'assistant',content:text},finish_reason:name?'tool_calls':'stop'}],usage:{prompt_tokens:1800,completion_tokens:100,total_tokens:1900}})}\n\ndata: [DONE]\n\n`);};
    if(first.includes('委派校对页面与配色')){
      if(!results.length)return respond('delegate_tasks',{mode:'sequential',tasks:[{title:'整理页面结构',prompt:'CHILD_UI_WRITE'},{title:'核对品牌配色',prompt:'CHILD_UI_COLOR',readOnly:true}]});
      if(results.length===1)return respond('finish_task',{outcome:'completed',summary:'两个子任务均已完成',checks:[{label:'实际结果',passed:true,evidence:'页面文件已生成，品牌配色已确认'}]});
      return respond(null,null,'页面结构已整理，品牌配色确认完成。两个子任务的结果均已核验。');
    }
    if(first.includes('CHILD_UI_WRITE')){
      if(!results.length)return respond('write',{path:'index.html',content:'<h1>页面结构已整理</h1>'});
      if(results.length===1)return respond('finish_task',{outcome:'completed',summary:'已生成页面',checks:[{label:'文件结果',passed:true,evidence:'写入工具已返回文件'}]});
      return respond(null,null,'已完成页面结构整理：标题、简介与主要内容分区已就绪。');
    }
    if(!results.length)return respond('ask_user',{title:'品牌配色使用哪一种？',options:['黑白简约','蓝色强调']});
    return respond(null,null,'已确认采用蓝色强调方案，与页面基础结构保持一致。');
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.end(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta: { role: 'assistant', content: '插件已就绪，可在输入框使用 /draft。' }, finish_reason: 'stop' }], usage:{prompt_tokens:3000,completion_tokens:100,total_tokens:3100,prompt_tokens_details:{cached_tokens:2000}} })}\n\ndata: [DONE]\n\n`);
});
await new Promise(done => remote.listen(0, '127.0.0.1', done));
const accountFixture = process.env.MODEL_ACCOUNTS_FIXTURE === '1'
  ? (await import('./model-accounts-fixture.mjs')).modelAccountsFixture(`http://127.0.0.1:${remote.address().port}`) : undefined;
Object.assign(process.env, { DATA_DIR: directory, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_PROVIDER: 'openai-completions', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'ui-fixture', AGENT_BASE_URL: `http://127.0.0.1:${remote.address().port}/v1`, AGENT_HEADERS_JSON: '{}', WEB_DIST: resolve('../web/dist'), PI_OFFLINE: '1' });
const { createApp } = await import('../dist/app.js'), { AuthService } = await import('../dist/auth.js'), { TasksService } = await import('../dist/tasks.js'), { AgentService } = await import('../dist/agent.js'), { ExtensionHost } = await import('../dist/extension-host.js'), { Database } = await import('../dist/database.js');
const app = await createApp(true), auth = app.get(AuthService), tasks = app.get(TasksService), agent = app.get(AgentService), host = app.get(ExtensionHost), db = app.get(Database);
if(process.env.SUBTASK_FIXTURE==='1')(await import('../dist/tool-permissions.js')).permissionTools.write='保存子任务生成的页面';
const acquire = agent.runtimes.acquire.bind(agent.runtimes);
agent.runtimes.acquire = (key, configuration, options, ...rest) => {
  const loader = options.resourceLoader, original = loader.getExtensions.bind(loader);
  const extension = { path: '<editor-fixture>', resolvedPath: '<editor-fixture>', tools: new Map(), messageRenderers: new Map(), flags: new Map(), shortcuts: new Map(), handlers: new Map(),
    commands: new Map([['draft', { name: 'draft', description: '将内容写入草稿，保留光标位置', getArgumentCompletions: prefix => [{ value: prefix + '完成补全', label: '完成补全', description: '插件参数补全' }],
      handler: async (args, ctx) => { ctx.ui.setEditorText('插件草稿：' + args); ctx.ui.pasteToEditor(' ✓'); ctx.ui.notify('草稿已更新'); } }]]) };
  if(process.env.SESSION_ACTIONS_FIXTURE==='1')extension.commands.set('session',{name:'session',description:'创建或分支会话',handler:async(args,ctx)=>{
    await ctx.waitForIdle();
    if(args==='new')await ctx.newSession({withSession:async fresh=>{await fresh.sendUserMessage('新会话中的第一条消息');}});
    else if(args==='fork'){const entry=ctx.sessionManager.getBranch().find(entry=>entry.type==='message'&&entry.message.role==='assistant');await ctx.fork(entry.id,{position:'at',withSession:async fresh=>{await fresh.sendUserMessage('分支中的第一条消息');}});}
    else await ctx.reload();
  }});
  loader.getExtensions = () => { const result = original(); return { ...result, extensions: [...result.extensions, extension] }; };
  return acquire(key, configuration, options, ...rest);
};
const owner = await auth.register('editor-ui@fixture.test', randomUUID(), '插件交互验收');
if (process.env.PRICING_FIXTURE === '1') {
  const { ModelsService } = await import('../dist/models.js'), { UsageService } = await import('../dist/usage.js');
  const prices={input:2,output:8,cacheRead:0.2,cacheWrite:2.5};
  await app.get(ModelsService).save(owner.id,{provider:'openai-completions',model:'fixture',modelIds:['fixture','other-model'],baseUrl:process.env.AGENT_BASE_URL,apiKey:'ui-fixture',options:{modelPrices:{fixture:prices}}});
  await app.get(UsageService).record(owner.id,'fixture',{input:100,output:20,model:'unknown'});
  await app.get(UsageService).record(owner.id,'fixture',{input:0,output:1,cacheRead:2000,model:'fixture',pricing:{source:'custom',currency:'USD',rates:prices},purpose:'cache_warm'});
}
const task = await tasks.create(owner.id, { prompt: process.env.SUBTASK_FIXTURE==='1'?'委派校对页面与配色':'准备插件会话' });
if(process.env.EXTENSION_PACKAGES_FIXTURE==='1'){
 await db.query('INSERT INTO pi_packages(id,owner_id,workspace_id,source,revision,enabled,metadata) VALUES($1,$2,$3,$4,$5,false,$6)',[randomUUID(),owner.id,task.workspace_id,'npm:workspace-writing-tools@1.2.0',randomUUID(),JSON.stringify({resources:{extensions:['index.ts'],skills:['writing/SKILL.md'],prompts:['polish.md']}})]);
}
let checkpointRoot;
if(process.env.FILE_CHECKPOINT_FIXTURE==='1'){
 checkpointRoot=(await import('../dist/workspace-catalog.js')).taskWorkspaceRoot(directory,{...task,owner_id:owner.id});await mkdir(checkpointRoot,{recursive:true});await writeFile(join(checkpointRoot,'index.html'),'<h1>原页面</h1>');
}
await app.listen(0, '127.0.0.2'); const origin = await app.getUrl(); let cookie;
await auth.issue(owner, { setCookie(name, value) { cookie = `${name}=${value}; Path=/; HttpOnly; SameSite=Strict`; } });
let stop; const stopped = new Promise(done => stop = done);
const control = createServer(async (req, res) => {
  try {
    if (req.url === '/__fixture') { res.writeHead(302, { 'Set-Cookie': cookie, Location: `${origin}/#/task/${task.id}` }); res.end(); }
    else if (req.url === '/__patch') { host.edit(task.id, '插件冲突草稿', false); res.end('ok'); }
    else if (req.url === '/__change-files'&&checkpointRoot) { await writeFile(join(checkpointRoot,'index.html'),'<h1>修改后的页面</h1>');await writeFile(join(checkpointRoot,'added.txt'),'新增文件');res.end('ok'); }
    else if (req.url === '/__checkpoint'&&checkpointRoot) {res.end(JSON.stringify({html:await readFile(join(checkpointRoot,'index.html'),'utf8'),added:await readFile(join(checkpointRoot,'added.txt'),'utf8').catch(()=>null)}));}
    else if (req.url === '/__state') res.end(JSON.stringify({ requests, task: await db.one('SELECT status,agent_state FROM tasks WHERE id=$1', [task.id]), editor: host.text(task.id) }));
    else if (req.url === '/__stop') { res.end('ok'); stop(); }
    else { res.writeHead(404); res.end(); }
  } catch (e) { res.writeHead(500); res.end(String(e)); }
});
await new Promise(done => control.listen(0, '127.0.0.2', done)); const controlUrl = `http://127.0.0.2:${control.address().port}`;
console.log(JSON.stringify({ origin, fixtureUrl: controlUrl + '/__fixture', controlUrl, taskId: task.id }));
process.on('SIGTERM', stop); process.on('SIGINT', stop);
await stopped; await app.close(); accountFixture?.restore(); control.closeAllConnections(); remote.closeAllConnections();
await Promise.all([new Promise(done => control.close(done)), new Promise(done => remote.close(done))]);
const inside = relative(resolve(tmpdir()), resolve(directory));
if (inside.startsWith('zelos-extension-host-ui-') && !inside.startsWith('..') && !isAbsolute(inside)) await rm(directory, { recursive: true, force: true });
