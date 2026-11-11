import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { LocalExecutor } from '../dist/executor/local.js';
import { previewHtml } from '../dist/executor/previews.js';
import { previewCss, previewScript } from '../dist/preview-document.js';

test('project snapshots include dependent-only revisions, keep old resources and enforce granted paths', async t => {
  const directory=await mkdtemp(join(tmpdir(),'zelos-project-test-')), root=join(directory,'files'), state=join(directory,'state');
  await mkdir(join(root,'site/assets'),{recursive:true});
  const grant={id:randomUUID(),root,name:'fixture'},taskId=randomUUID(),executor=new LocalExecutor(state,[grant],async()=>assert.fail('preview does not execute tools'));
  t.after(async()=>{await executor.close();const inside=relative(resolve(tmpdir()),resolve(directory));if(inside.startsWith('zelos-project-test-')&&!isAbsolute(inside)&&!inside.startsWith('..'))await rm(directory,{recursive:true,force:true});});
  const call=async(tool,args)=>{const value=await executor.execute({version:1,id:randomUUID(),taskId,runId:'preview',workspaceId:grant.id,tool,args,deadline:Date.now()+60000});assert.equal(value.status,'completed',value.error?.message);return value.result;};
  await writeFile(join(root,'site/index.html'),'<link rel="stylesheet" href="/assets/base.css"><script src="/app.js"></script><img src="/missing.png"><h1>Site</h1>');
  await writeFile(join(root,'site/assets/base.css'),'body{color:red}');await writeFile(join(root,'site/app.js'),'document.title="site"');await writeFile(join(root,'site/.env'),'private');
  await writeFile(join(root,'site/unrelated.json'),'private sibling');
  const first=await call('preview_snapshot',{entry:'site/index.html'});assert.equal(first.resources.length,3);assert.equal(first.root,'site');
  const css=first.resources.find(value=>value.path==='assets/base.css');
  await writeFile(join(root,'site/assets/base.css'),'body{color:blue}');
  const second=await call('preview_snapshot',{entry:'site/index.html'});assert.notEqual(first.revision,second.revision);
  assert.equal(Buffer.from((await call('preview_resource',{path:'site/assets/base.css',hash:css.hash})).body,'base64').toString(),'body{color:red}');
  await writeFile(join(root,'site/100%.css'),'body{opacity:1}');
  await writeFile(join(root,'site/index.html'),'<link href="100%25.css">');
  const encoded=await call('preview_snapshot',{entry:'site/index.html'});
  assert.equal(Buffer.from((await call('preview_resource',{path:'site/100%.css',hash:encoded.resources.find(r=>r.path==='100%.css').hash})).body,'base64').toString(),'body{opacity:1}');
  await writeFile(join(root,'site/入口 #1.html'),'<link href="100%25.css">');
  const named=await call('preview_snapshot',{entry:'site/入口 #1.html'});assert.equal(named.resources.length,2);assert.equal(named.entry,'入口 #1.html');
  for(const path of ['../site/assets/base.css','.env','site/.env','site/node_modules/a.js']){
    const value=await executor.execute({version:1,id:randomUUID(),taskId,runId:'preview',workspaceId:grant.id,tool:'preview_resource',args:{path,hash:css.hash},deadline:Date.now()+60000});assert.equal(value.status,'failed');
  }
});

test('root-relative HTML, srcset, CSS imports, fonts and module imports remain within the project route',()=>{
  const base='/api/tasks/task/workspace/preview/token/';
  const html=previewHtml('<link href="/a.css"><img src="/a.png" srcset="/a.png 1x, /b.png 2x"><div style="background:url(/bg.png)"></div><style>@import "/b.css";</style><script type="module">import("/chunk.js")</script>',base);
  for(const file of ['a.css','a.png','b.png','bg.png','b.css','chunk.js'])assert.ok(html.includes(base+file),file);
  assert.equal(previewCss('url("/font.woff2") url(data:image/png;base64,xxx)',base),'url("'+base+'font.woff2") url(data:image/png;base64,xxx)');
  assert.ok(previewScript('import {x} from "/chunk.js";new URL("/img.png",import.meta.url)',base).includes(base+'img.png'));
});
