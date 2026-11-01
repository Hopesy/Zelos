import {McpClient,StdioTransport} from '@earendil-works/pi-mcp';
import {resolveDocumentMcp} from './document-mcp-command.mjs';
import {prepareBuiltinCapability} from './builtin-capabilities.mjs';
import {readFile,writeFile,mkdir,realpath,stat} from 'node:fs/promises';
import {dirname,basename,join,resolve} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
function nativeEnv(connection){
  const env={};for(const key of ['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','LANG'])if(process.env[key])env[key]=process.env[key];
  return {...env,...connection.env};
}
export async function checkCad(signal){
  const runtime=await prepareBuiltinCapability('cad',{signal});
  const cwd=process.cwd(),connection=resolveDocumentMcp({command:'zelos-document-mcp',args:['cad'],env:{}},cwd,runtime);
  const client=new McpClient({name:'zelos-drawing-check',version:'1.0.0',requestTimeoutMs:15000});
  try{await client.connect(new StdioTransport({command:connection.command,args:connection.args,cwd,env:nativeEnv(connection),inheritEnv:false,closeTimeoutMs:750}));
    const catalog=await client.listTools();for(const name of ['dwg.open_file','dwg.query_objects','dwg.list_render_views','dwg.render_view'])if(!catalog.some(t=>t.name===name))throw Error('CAD MCP 缺少工具：'+name);
    return {ready:true,backend:'dwg-mcp/0.2.3',command:connection.command};
  }finally{await client.close();}
}
const bookkeeping=new Set(['block_begin','block_end','seqend']);
const target=view=>view.kind==='model'?{kind:'model'}:{kind:'layout',layoutHandle:view.layoutHandle};
function bounds(value){const box=[...value?.min||[],...value?.max||[]];if(box.length!==4||box.some(v=>!Number.isFinite(v))||box[2]<=box[0]||box[3]<=box[1])throw Error('CAD 视图范围无效');return box;}

/** Thin document adapter: parsing, geometry and rendering stay in the existing
 * DWG MCP server; transport, requests, timeouts and closure use public Pi MCP. */
export async function readCad({source,output,maxSide=4096},signal){
  signal=signal?AbortSignal.any([signal,AbortSignal.timeout(180000)]):AbortSignal.timeout(180000);
  signal.throwIfAborted();
  source=await realpath(source);if(!/\.(dwg|dxf)$/i.test(source)||(await stat(source)).size>200*1024*1024)throw Error('CAD 原件类型或大小无效');
  const sourceHash=digest(await readFile(source)),cwd=dirname(source);
  const runtime=await prepareBuiltinCapability('cad',{signal});
  const connection=resolveDocumentMcp({command:'zelos-document-mcp',args:['cad'],env:{}},cwd,runtime);
  const client=new McpClient({name:'zelos-drawing-adapter',version:'1.0.0',requestTimeoutMs:60000});
  let log='',documentId;
  const transport=new StdioTransport({command:connection.command,args:connection.args,cwd,env:nativeEnv(connection),inheritEnv:false,maxMessageBytes:64*1024*1024,closeTimeoutMs:750,onStderr:value=>{log=(log+value).slice(-16000);}});
  const cancel=()=>{void client.close().catch(()=>{});};signal?.throwIfAborted();signal?.addEventListener('abort',cancel,{once:true});
  async function call(name,args){signal?.throwIfAborted();const result=await client.callTool(name,args,{signal});if(result.isError)throw Error(result.content?.filter(p=>p.type==='text').map(p=>p.text).join('\n')||'CAD MCP 调用失败');return result;}
  try{
    await client.connect(transport);signal?.throwIfAborted();
    const roots=(await call('dwg.list_roots',{})).structuredContent;
    const rootUri=pathToFileURL(cwd).href;
    if(!roots?.roots?.some(root=>root.uri===rootUri))throw Error('CAD MCP 原件目录授权失败');
    const opened=(await call('dwg.open_file',{rootUri,relativePath:basename(source)})).structuredContent;documentId=opened.documentId;
    const listed=(await call('dwg.list_render_views',{documentId})).structuredContent;
    const views=listed.views.filter(v=>v.kind==='model'||v.kind==='layout');
    if(!views.length||views.length>200||new Set(views.map(v=>v.name)).size!==views.length)throw Error('CAD 布局清单为空、重名或超过预算');
    if(views.some(view=>/[\u0000-\u001f\ufffd]/.test(view.name)))throw Error('CAD MCP 布局名称出现编码异常，请检查原件格式与上游解析器');
    if(output){output=resolve(output);await mkdir(output,{recursive:true});}
    const layouts=[];let page=0,documentEntities=0;
    async function query(scope){
      const entities=[];let cursor,queried=0,total;const cursors=new Set();
      do{
        const result=(await call('dwg.query_objects',{documentId,scope,mode:'full',select:['invisible','layer','id','on_off','status_flag','block_header'],limit:1000,...(cursor?{cursor}:{})})).structuredContent;
        if(!Array.isArray(result.items))throw Error('CAD 图元查询响应无效');
        if(total!==undefined&&total!==result.total)throw Error('CAD 图元查询总数发生变化');
        queried+=result.items.length;documentEntities+=result.items.length;total=result.total;
        entities.push(...result.items.filter(e=>e.kind==='entity'&&!bookkeeping.has(e.genericType)));
        if(documentEntities>200000)throw Error('CAD 图元超过处理预算');
        cursor=result.nextCursor;if(cursor){if(cursors.has(cursor))throw Error('CAD 图元查询游标重复');cursors.add(cursor);}
      }while(cursor);
      if(!Number.isInteger(total)||queried!==total)throw Error('CAD 图元清单分页不完整');
      return entities;
    }
    const blockEntities=new Map();
    async function leaves(entities,ancestors=[]){
      const result=[];
      for(const entity of entities.filter(e=>!e.properties?.invisible&&e.genericType!=='viewport')){
        if(entity.genericType!=='block_reference'){result.push(entity.handle);continue;}
        const block=entity.properties?.block_header;
        if(!block||ancestors.includes(block)||ancestors.length>=32)throw Error('CAD 块引用缺失、循环或超过处理预算');
        if(!blockEntities.has(block))blockEntities.set(block,await query({blockHandle:block}));
        result.push(...await leaves(blockEntities.get(block),[...ancestors,block]));
        if(result.length>200000)throw Error('CAD 展开图元超过处理预算');
      }
      return result;
    }
    for(const view of views){
      const entities=await query(view.kind==='model'?{space:'modelSpace'}:{layoutHandle:view.layoutHandle});
      const content=entities.filter(e=>!e.properties?.invisible&&e.genericType!=='viewport');
      const cameras=entities.filter(e=>e.genericType==='viewport'&&e.properties?.id!==1&&e.properties?.on_off!==0&&!(e.properties?.status_flag&131072));
      const layout={name:view.name,paperSpace:view.kind==='layout',viewId:view.id,target:target(view),entityCount:content.length,viewportCount:cameras.length,emptyVerified:content.length===0&&cameras.length===0,sourceHandles:content.map(e=>e.handle).sort(),pages:[],issues:{}};
      if(!layout.emptyVerified){
        const box=bounds(view.bounds),ratio=(box[2]-box[0])/(box[3]-box[1]),side=Math.max(1024,Math.min(4096,Number(maxSide)||4096));
        const width=Math.max(1,Math.round(ratio>=1?side:side*ratio)),height=Math.max(1,Math.round(ratio>=1?side/ratio:side));
        const renderArgs={documentId,target:target(view),width,height,background:'white',padding:0.02};
        const svg=await call('dwg.render_view',{...renderArgs,format:'svg'}),meta=svg.structuredContent;
        const vector=svg.content?.find(p=>p.type==='image'&&p.mimeType==='image/svg+xml');if(!vector)throw Error('CAD MCP 未返回 SVG 证据');
        const xml=Buffer.from(vector.data,'base64').toString('utf8');
        if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd]/.test(xml))throw Error('CAD MCP 矢量证据出现编码异常，请检查原件格式与上游解析器');
        const renderedHandles=new Map();for(const [,handle]of xml.matchAll(/\bdata-handle="([^"]+)"/g))renderedHandles.set(handle,(renderedHandles.get(handle)||0)+1);
        const missing=[];for(const handle of await leaves(content)){const count=renderedHandles.get(handle)||0;if(count)renderedHandles.set(handle,count-1);else missing.push(handle);}
        const issues=[];
        if(/\\?U\+[0-9a-f]{4}/i.test(xml))issues.push({code:'cad-text-encoding',severity:'blocking',scope:'page',reason:'MCP 渲染仍包含未解码的 CAD Unicode 转义文字'});
        if(missing.length)issues.push({code:'cad-unrendered-entities',severity:'blocking',scope:'page',reason:'部分原图图元未出现在 MCP 渲染证据中',handles:missing});
        if(!meta.renderedEntities)issues.push({code:'cad-empty-render',severity:'blocking',scope:'page',reason:'原图包含内容，MCP 渲染结果为空'});
        const pageName=`page-${String(++page).padStart(3,'0')}`;
        const item={page,layout:view.name,viewId:view.id,target:target(view),box:bounds(meta.renderedRegion),width:meta.width,height:meta.height,renderedEntities:meta.renderedEntities,quality:{version:1,issues},svg:pageName+'.svg',image:pageName+'.png'};
        const raster=await call('dwg.render_view',{...renderArgs,format:'png'}),image=raster.content?.find(p=>p.type==='image'&&p.mimeType==='image/png');
        if(!image||raster.structuredContent.width!==meta.width||raster.structuredContent.height!==meta.height||JSON.stringify(raster.structuredContent.renderedRegion)!==JSON.stringify(meta.renderedRegion))throw Error('CAD 图片与矢量证据范围不一致');
        const pixels=Buffer.from(image.data,'base64');item.svgSha256=digest(xml);item.imageSha256=digest(pixels);
        if(output){await writeFile(join(output,item.svg),xml,{flag:'wx'});await writeFile(join(output,item.image),pixels,{flag:'wx'});}
        layout.pages.push(item);
      }
      layouts.push(layout);
    }
    if(digest(await readFile(source))!==sourceHash)throw Error('CAD 处理期间原件发生变化');
    const warnings=log.split(/\r?\n/).filter(line=>/\b(warn(?:ing)?|error)\b/i.test(line));
    return {schemaVersion:'zelos.cad-mcp.v1',converter:'dwg-mcp/0.2.3',sourceSha256:sourceHash,parserSha256:digest(await readFile(connection.command)),workerSha256:connection.env.DWG_WORKER_BIN?digest(await readFile(connection.env.DWG_WORKER_BIN)):null,parserWarnings:warnings,layouts};
  }finally{
    if(documentId&&!signal?.aborted)await call('dwg.close_file',{documentId}).catch(()=>{});
    await client.close();signal?.removeEventListener('abort',cancel);
  }
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const controller=new AbortController();for(const name of ['SIGTERM','SIGINT'])process.on(name,()=>controller.abort());
  const timer=setTimeout(()=>controller.abort(),180000);timer.unref();
  try{let text='';for await(const part of process.stdin){text+=part;if(text.length>65536)throw Error('CAD 请求超过预算');}const request=JSON.parse(text);const result=request.check?await checkCad(controller.signal):await readCad(request,controller.signal);process.stdout.write(JSON.stringify(result));}
  catch(error){process.stderr.write(String(error.message)+'\n');process.exitCode=1;}finally{clearTimeout(timer);}
}
