import test from 'node:test';import assert from 'node:assert/strict';import{mkdtemp,rm}from'node:fs/promises';import{tmpdir}from'node:os';import{join}from'node:path';import{randomUUID}from'node:crypto';
test('preview tickets require a running site, isolate sandbox assets and revoke with account sessions',{timeout:30000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'zelos-preview-access-'));Object.assign(process.env,{DATA_DIR:dir,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_API_KEY:'',AGENT_MODEL:''});
 const{createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{WorkspacesService}=await import('../dist/workspaces.js');const app=await createApp(true),server=app.getHttpAdapter().getInstance();let cookie='';
 const api=async(method,url,payload,auth=cookie,origin)=>server.inject({method,url:'/api'+url,payload,headers:{...(auth?{cookie:auth}:{}),...(origin?{origin}:{})}});
 try{
  const a=await api('POST','/auth/register',{email:'preview@test.example',password:'Preview-test-2026',name:'Preview'});cookie=a.cookies.map(c=>c.name+'='+c.value).join('; ');
  const b=await api('POST','/auth/register',{email:'other@test.example',password:'Preview-test-2026',name:'Other'},'');const other=b.cookies.map(c=>c.name+'='+c.value).join('; ');
  const id=randomUUID();await app.get(Database).query("INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES($1,$2,'Preview','Preview','completed')",[id,a.json().id]);
  app.get(WorkspacesService).preview=async(_task,path)=>({status:200,type:path.endsWith('.js')?'text/javascript':'text/html',body:Buffer.from(path.endsWith('.js')?'export const ok=true;':'<html><head></head><body><script type="module" src="/app.js"></script></body></html>').toString('base64')});
  assert.equal((await api('POST',`/tasks/${id}/workspace/ticket`,undefined,other)).statusCode,404);
  assert.equal((await api('POST',`/tasks/${id}/workspace/ticket`,undefined,'')).statusCode,401);
  const stopped=await api('POST',`/tasks/${id}/workspace/ticket`);assert.equal(stopped.statusCode,400);assert.match(stopped.json().message,/网站预览当前未运行/);
  app.get(WorkspacesService).status=async()=>({running:true,busy:false,previewPort:4173,workspace:'preview-test'});
  const issued=await api('POST',`/tasks/${id}/workspace/ticket`);assert.equal(issued.statusCode,201,issued.body);const grant=issued.json(),url=grant.url.slice(4);assert.ok(grant.expires>Date.now());
  assert.equal((await api('POST',`/tasks/${id}/workspace/ticket/renew`,{url:grant.url},other)).statusCode,404);
  assert.equal((await api('POST',`/tasks/${id}/workspace/ticket/renew`,{url:grant.url},'')).statusCode,401);
  const renewed=await api('POST',`/tasks/${id}/workspace/ticket/renew`,{url:grant.url});assert.equal(renewed.statusCode,201);assert.ok(renewed.json().expires>=grant.expires);
  const page=await api('GET',url,undefined,'');assert.equal(page.statusCode,200,page.body);assert.match(page.headers['content-security-policy'],/sandbox allow-scripts/);assert.ok(!page.headers['content-security-policy'].includes('allow-same-origin'));assert.match(page.body,/crossorigin="anonymous"/);assert.ok(page.body.includes(grant.url+'app.js'));
  const script=await api('GET',url+'app.js',undefined,'','null');assert.equal(script.statusCode,200);assert.equal(script.headers['access-control-allow-origin'],'null');assert.equal(script.headers['access-control-allow-credentials'],undefined);
  assert.equal((await api('GET',url.replace(id,randomUUID()),undefined,'')).statusCode,401);
  assert.equal((await api('GET','/tasks',undefined,'','null')).statusCode,401);
  await api('POST','/auth/logout');assert.equal((await api('GET',url+'app.js',undefined,'','null')).statusCode,401);
  assert.equal((await api('POST',`/tasks/${id}/workspace/ticket/renew`,{url:grant.url})).statusCode,401);
 }finally{await app.close();await rm(dir,{recursive:true,force:true});}
});
