import { storage } from './storage.js';
import {BadRequestException,ConflictException,Controller,Get,Post,Body,Req,Res,Inject,Injectable} from '@nestjs/common';
import type {ChildProcessWithoutNullStreams} from 'node:child_process';
import { coreImage } from './image-profile.js';
import {executionDocker,executionSpawn} from './managed-execution.mjs';
import {createInterface} from 'node:readline';
import {randomUUID,createHash} from 'node:crypto';
import {mkdir,realpath,readFile} from './guarded-fs.mjs';
import {resolve} from 'node:path';
import {z} from 'zod';
import {defineTool} from '@earendil-works/pi-coding-agent';
import {Type} from 'typebox';
import {Database} from './database.js';
import {Config} from './config.js';
import {WorkspacesService} from './workspaces.js';
import {FilesService} from './files.js';
import {AuthService} from './auth.js';
import {remoteUrl} from './http.js';
import {BrowserNetwork} from './browser-network.js';
import {RuntimeCapacity} from './runtime-capacity.js';
import {sandboxIsolation} from './sandbox-policy.mjs';
const docker=(args:string[])=>executionDocker(args,{windowsHide:true,timeout:30000,maxBuffer:1024*1024});
const actionSchema=z.object({action:z.enum(['observe','screenshot','navigate','click','type','key','scroll','upload','download']),url:z.string().max(8000).optional(),target:z.string().regex(/^\d{1,3}$/).optional(),text:z.string().max(20000).optional(),key:z.enum(['Enter','Tab','Shift+Tab','Backspace','Escape','ArrowDown','ArrowUp']).optional(),delta:z.number().min(-8000).max(8000).optional(),x:z.number().min(0).max(1280).optional(),y:z.number().min(0).max(800).optional(),fileId:z.uuid().optional(),downloadId:z.uuid().optional(),observation:z.uuid().optional()}).strict();
type Runtime={name:string;assistantId:string;grant:number;child:ChildProcessWithoutNullStreams;pending:Map<string,{resolve:(v:any)=>void;reject:(e:Error)=>void;timer:NodeJS.Timeout}>;network:BrowserNetwork;observation?:string;lastUsed:number};
@Injectable()
export class AssistantBrowser {
  private runtimes=new Map<string,Runtime>();
  private queue=new Map<string,Promise<unknown>>();
  private capacity=new RuntimeCapacity(Math.max(1,Math.min(16,Number(process.env.CLOUD_BROWSER_CAPACITY)||2)));
  private unwatch?:()=>void;
  private closing=false;
  constructor(@Inject(Database)private db:Database,@Inject(Config)private config:Config,@Inject(WorkspacesService)private workspaces:WorkspacesService,@Inject(FilesService)private files:FilesService,@Inject(AuthService)private auth:AuthService){}
  async onApplicationBootstrap(){
    if (process.env.NODE_ENV === 'cli') return;
    this.unwatch=this.auth.onRevoked(async(owner,reason)=>{if(reason!=='logout')await this.revoke(owner);});
    const namespace=createHash('sha256').update(this.config.dataDir).digest('hex').slice(0,12);
    try{const result=await docker(['ps','-aq','--filter',`label=zelos.browser=${namespace}`]);const ids=result.stdout.trim().split(/\s+/).filter(id=>/^[a-f0-9]{12,64}$/.test(id));if(ids.length)await docker(['rm','-f',...ids]);}catch{/* No browser is started until requested; unavailable Docker is reported then. */}
  }
  private serial<T>(id:string,run:()=>Promise<T>):Promise<T>{
    const operation=(this.queue.get(id)||Promise.resolve()).catch(()=>{}).then(run);this.queue.set(id,operation);
    return operation.finally(()=>{if(this.queue.get(id)===operation)this.queue.delete(id);});
  }
  private async account(owner:string){
    const a=await this.db.one('SELECT * FROM assistants WHERE owner_id=$1',[owner]);
    if(!a)throw new BadRequestException('请先打开云端助手');return a;
  }
  async state(owner:string){
    const a=await this.account(owner),row=await this.db.one('SELECT mode,version,task_id FROM assistant_browsers WHERE assistant_id=$1',[a.id]);
    return {mode:row?.mode||'agent',version:row?.version||1,running:this.runtimes.has(a.id),taskId:row?.task_id||null};
  }
  async takeover(owner:string,version:number){
    const a=await this.account(owner);
    return this.serial(a.id,()=>this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);
      await tx.query('INSERT INTO assistant_browsers(assistant_id) VALUES($1) ON CONFLICT DO NOTHING',[a.id]);
      const row=(await tx.query('SELECT * FROM assistant_browsers WHERE assistant_id=$1',[a.id])).rows[0];
      if(row.version!==version)throw new ConflictException('浏览器控制状态已变化，请刷新后接管');
      const lease=randomUUID();await tx.query("UPDATE assistant_browsers SET mode='human',lease_id=$2,version=version+1,observation_required=true,updated=now() WHERE assistant_id=$1",[a.id,lease]);
      return {lease,version:row.version+1};
    }));
  }
  async release(owner:string,lease:string){
    const a=await this.account(owner);
    return this.serial(a.id,async()=>{
      const changed=await this.db.query("UPDATE assistant_browsers SET mode='agent',lease_id=NULL,version=version+1,observation_required=true,updated=now() WHERE assistant_id=$1 AND mode='human' AND lease_id=$2 RETURNING assistant_id",[a.id,lease]);
      if(!changed.rows.length)throw new ConflictException('接管已转移，请刷新浏览器状态');
      const runtime=this.runtimes.get(a.id);if(runtime)runtime.observation=undefined;
      return {ok:true};
    });
  }
  private async ensure(a:any,signal?:AbortSignal):Promise<Runtime>{
    if (coreImage()) throw new BadRequestException('云端浏览器需要 full 应用和执行镜像；核心服务可通过项目 MCP 连接外部浏览器。');
    if(this.closing)throw new ConflictException('服务正在重启');
    const existing=this.runtimes.get(a.id);if(existing&&existing.grant===a.authorization_version)return existing;if(existing)await this.stop(a.id);
    // Idle agent sessions may sleep; an active command or human takeover is
    // never evicted to satisfy a later task's capacity request.
    if(this.runtimes.size>=this.capacity.limit){
      const idle=await this.db.rows(`SELECT b.assistant_id FROM assistant_browsers b LEFT JOIN tasks t ON t.id=b.task_id WHERE b.mode='agent' AND (t.id IS NULL OR t.status NOT IN ('queued','running','waiting'))`);
      for(const row of idle){if(this.runtimes.has(row.assistant_id)&&!this.queue.has(row.assistant_id)){await this.stop(row.assistant_id);break;}}
    }
    await this.capacity.acquire(a.id,signal);
    const namespace=createHash('sha256').update(this.config.dataDir).digest('hex').slice(0,12),name=`zelos-browser-${namespace}-${a.id}`;
    try{
      signal?.throwIfAborted();
      const latest=await this.account(a.owner_id);
      if(this.closing||latest.authorization_version!==a.authorization_version)throw new ConflictException('浏览器授权已变化，请重新连接');
      // Revocation advances the grant generation. A newly authorized assistant
      // gets a fresh login profile; old cookies are never silently remounted.
      const path=storage.userPath(this.config.dataDir,a.owner_id,'browser-profiles',String(a.authorization_version));await mkdir(path,{recursive:true,mode:0o700});
      if(await realpath(path)!==path)throw new BadRequestException('浏览器资料目录不能是链接');
      await docker(['rm','-f',name]).catch(()=>{});
      const mount=await this.workspaces.mount(path,'/profile');
      const downloadPath=storage.userPath(this.config.dataDir,a.owner_id,'browser-downloads');await mkdir(downloadPath,{recursive:true,mode:0o700});if(await realpath(downloadPath)!==downloadPath)throw new BadRequestException('Invalid download directory');
      const downloadMount=await this.workspaces.mount(downloadPath,'/downloads');
      const child=executionSpawn(['run','--rm','-i','--name',name,'--label',`zelos.browser=${namespace}`,...sandboxIsolation('browser'),'--tmpfs','/tmp:rw,size=256m,uid=1000,gid=1000,mode=1777','--mount',downloadMount,'--mount',mount,'--entrypoint','node',process.env.SANDBOX_IMAGE||'zelos-app:0.1.0','/opt/zelos/browser.mjs'],{windowsHide:true,stdio:['pipe','pipe','pipe']});
      const runtime:Runtime={name,assistantId:a.id,grant:a.authorization_version,child,pending:new Map(),network:new BrowserNetwork(value=>!child.stdin.destroyed&&child.stdin.write(JSON.stringify(value)+'\n'),resume=>child.stdin.once('drain',resume),async()=>{const authority=await this.db.one('SELECT a.state,a.authorization_version,b.mode FROM assistants a JOIN assistant_browsers b ON b.assistant_id=a.id WHERE a.id=$1',[a.id]);return !!authority&&authority.authorization_version===a.authorization_version&&(authority.state==='active'||authority.mode==='human');}),lastUsed:Date.now()};this.runtimes.set(a.id,runtime);
      await new Promise<void>((ready,reject)=>{
        const timeout=setTimeout(()=>reject(new Error('云端浏览器启动超时')),30000);
        const lines=createInterface({input:child.stdout});
        lines.on('line',line=>{let value:any;try{value=JSON.parse(line);}catch{return;}
          if(value.type==='ready'){clearTimeout(timeout);ready();}
          else if(value.type==='connect'||value.type?.startsWith('tunnel-'))void runtime.network.receive(value);
          else if(value.type==='result'){const pending=runtime.pending.get(value.id);if(pending){runtime.pending.delete(value.id);clearTimeout(pending.timer);value.error?pending.reject(new BadRequestException('浏览器操作未完成，请重新观察页面后再操作')):pending.resolve(value.result);}}
        });
        child.stdin.on('error',()=>{});child.stderr.resume();child.on('error',()=>{clearTimeout(timeout);reject(new Error('无法启动云端浏览器'));});
        child.on('close',()=>{clearTimeout(timeout);reject(new Error('云端浏览器已退出'));runtime.network.close();for(const p of runtime.pending.values()){clearTimeout(p.timer);p.reject(new Error('云端浏览器已退出，请重新观察页面'));}runtime.pending.clear();if(this.runtimes.get(a.id)===runtime){this.runtimes.delete(a.id);this.capacity.release(a.id);}lines.close();});
      });
      await this.db.query('UPDATE assistant_browsers SET observation_required=true WHERE assistant_id=$1',[a.id]);return runtime;
    }catch(error){await this.stop(a.id);this.capacity.release(a.id);throw error;}
  }
  private command(runtime:Runtime,args:any,signal?:AbortSignal){
    signal?.throwIfAborted();const id=randomUUID();runtime.lastUsed=Date.now();
    return new Promise<any>((resolve,reject)=>{
      const abort=()=>{void docker(['rm','-f',runtime.name]).catch(()=>{});reject(new Error('浏览器操作已停止'));};
      const timer=setTimeout(abort,45000);
      runtime.pending.set(id,{resolve:value=>{signal?.removeEventListener('abort',abort);resolve(value);},reject:error=>{signal?.removeEventListener('abort',abort);reject(error);},timer});
      signal?.addEventListener('abort',abort,{once:true});runtime.child.stdin.write(JSON.stringify({id,...args})+'\n');
    });
  }
  async act(owner:string,raw:unknown,lease?:string,task?:any,signal?:AbortSignal){
    const parsed=actionSchema.safeParse(raw);if(!parsed.success)throw new BadRequestException('浏览器操作参数无效');
    const args=parsed.data,account=await this.account(owner);
    if(args.action==='navigate')remoteUrl(args.url||'');
    return this.serial(account.id,async()=>{
      const a=await this.account(owner);
      await this.db.query('INSERT INTO assistant_browsers(assistant_id) VALUES($1) ON CONFLICT DO NOTHING',[a.id]);
      let row=await this.db.one('SELECT * FROM assistant_browsers WHERE assistant_id=$1',[a.id]);
      const human=!task;
      if(human&&args.action!=='observe'&&(row.mode!=='human'||row.lease_id!==lease))throw new ConflictException('请先接管云端浏览器');
      if(task){
        const current=await this.db.one('SELECT status,stop_requested_at FROM tasks WHERE id=$1',[task.id]);
        const currentAssistant=await this.account(owner);
        if(task.assistant_id!==a.id||task.assistant_version!==currentAssistant.authorization_version||currentAssistant.state!=='active'||current?.status!=='running'||current.stop_requested_at)throw new ConflictException('任务已停止或授权已撤销');
        if(row.mode==='human')throw new ConflictException('浏览器由用户接管，等待用户明确交还后再观察页面');
        if(row.task_id&&row.task_id!==task.id){const other=await this.db.one('SELECT status FROM tasks WHERE id=$1',[row.task_id]);if(['queued','running','waiting'].includes(other?.status))throw new ConflictException('另一个任务正在使用浏览器，请等待该任务结束');}
        if(row.task_id!==task.id){await this.db.query('UPDATE assistant_browsers SET task_id=$2,observation_required=true WHERE assistant_id=$1',[a.id,task.id]);row.observation_required=true;}
      }
      const runtime=await this.ensure(a,signal);
      const currentGrant=await this.account(owner);
      if(currentGrant.authorization_version!==a.authorization_version){if(this.runtimes.get(a.id)===runtime)await this.stop(a.id);throw new ConflictException('浏览器授权已变化，请重新连接');}
      if(human&&args.action!=='observe'){
        const control=await this.db.one('SELECT mode,lease_id FROM assistant_browsers WHERE assistant_id=$1',[a.id]);
        if(control?.mode!=='human'||control.lease_id!==lease)throw new ConflictException('接管已转移，请刷新浏览器状态');
      }
      // Starting a container or waiting for capacity may take time. Recheck the
      // durable grant immediately before any browser command leaves the host.
      if(task){
        await this.db.assertExecution();
        const latest=await this.db.one('SELECT a.state,a.authorization_version,t.stop_requested_at,t.status FROM assistants a JOIN tasks t ON t.assistant_id=a.id WHERE t.id=$1',[task.id]);
        if(!latest||latest.state!=='active'||latest.authorization_version!==task.assistant_version||latest.stop_requested_at||latest.status!=='running')throw new ConflictException('任务已停止或授权已撤销');
      }
      if(task&&args.action!=='observe'&&(row.observation_required||!runtime.observation||runtime.observation!==args.observation))throw new ConflictException('页面状态已变化，请先重新观察浏览器');
      const extra:any={human};
      if(args.action==='upload'){
        const file=await this.files.get(owner,args.fileId||'');if(file.owner_id!==owner||file.device_id)throw new BadRequestException('请选择云端附件');
        extra.name=file.name;extra.mime=file.mime;extra.body=(await readFile(file.path)).toString('base64');
      }
      const result=await this.command(runtime,{...args,...extra},signal);
      if(task){
        if(result.needsHuman){await this.db.query("UPDATE assistant_browsers SET mode='human',lease_id=NULL,version=version+1,observation_required=true WHERE assistant_id=$1",[a.id]);runtime.observation=undefined;return result;}
        if(args.action==='download'){
          const saved=await this.files.put(owner,result.name,Buffer.from(result.body,'base64'),{taskId:task.id,kind:'artifact'});
          return {fileId:saved.id,name:saved.name,url:`/api/files/${saved.id}/download`};
        }
        runtime.observation=randomUUID();await this.db.query('UPDATE assistant_browsers SET observation_required=false WHERE assistant_id=$1',[a.id]);
        return {...result,observation:runtime.observation};
      }
      if(args.action==='download'){const saved=await this.files.put(owner,result.name,Buffer.from(result.body,'base64'),{taskId:a.main_task_id,kind:'artifact'});return {fileId:saved.id,name:saved.name};}
      return result;
    });
  }
  async revoke(owner:string){const a=await this.account(owner).catch(()=>null);if(!a)return;await this.stop(a.id);await this.db.query("UPDATE assistant_browsers SET mode='human',lease_id=NULL,task_id=NULL,version=version+1,observation_required=true WHERE assistant_id=$1",[a.id]);}
  async suspend(owner:string){const a=await this.account(owner).catch(()=>null);if(!a)return;const row=await this.db.one('SELECT mode FROM assistant_browsers WHERE assistant_id=$1',[a.id]);if(row?.mode!=='human')await this.stop(a.id);}
  private async stop(id:string){const runtime=this.runtimes.get(id);if(runtime){runtime.network.close();await new Promise<void>(done=>{const timer=setTimeout(done,4000);runtime.child.once('close',()=>{clearTimeout(timer);done();});runtime.child.stdin.end();});await docker(['rm','-f',runtime.name]).catch(()=>{});if(this.runtimes.get(id)===runtime)this.runtimes.delete(id);}this.capacity.release(id);}
  async onModuleDestroy(){this.closing=true;this.unwatch?.();this.capacity.close();await Promise.allSettled([...this.runtimes.keys()].map(id=>this.stop(id)));}
}
@Controller('api/assistant/browser')
export class AssistantBrowserController{
  constructor(@Inject(AssistantBrowser)private browser:AssistantBrowser){}
  @Get() state(@Req()req:any){return this.browser.state(req.user.id);}
  @Post('takeover') takeover(@Req()req:any,@Body()body:any){if(!Number.isInteger(body?.version))throw new BadRequestException('浏览器状态无效');return this.browser.takeover(req.user.id,body.version);}
  @Post('release') release(@Req()req:any,@Body()body:any){if(!z.uuid().safeParse(body?.lease).success)throw new BadRequestException('接管标识无效');return this.browser.release(req.user.id,body.lease);}
  @Post('action') async act(@Req()req:any,@Res({passthrough:true})reply:any,@Body()body:any){
    const controller=new AbortController(),closed=()=>controller.abort(new Error('浏览器连接已关闭'));
    reply.raw.on('close',closed);
    try{return await this.browser.act(req.user.id,body?.action,body?.lease,undefined,controller.signal);}
    finally{reply.raw.off('close',closed);}
  }
}
export function browserTool(browser:AssistantBrowser,task:any){return defineTool({name:'cloud_browser',label:'操作云端浏览器',description:'使用账号独立的云端浏览器。先 observe 获取页面和 observation，再使用观察到的 target 操作。用户接管、登录或验证时停止并请用户处理，交还后重新 observe。不能输入密码、验证码或提取 Cookie。下载会保存为任务成果。',
  parameters:Type.Object({action:Type.Union(['observe','screenshot','navigate','click','type','scroll','upload','download'].map(v=>Type.Literal(v))),url:Type.Optional(Type.String()),target:Type.Optional(Type.String()),text:Type.Optional(Type.String()),delta:Type.Optional(Type.Number()),fileId:Type.Optional(Type.String()),downloadId:Type.Optional(Type.String()),observation:Type.Optional(Type.String())}),
  execute:async(_id,args,signal)=>{const result=await browser.act(task.owner_id,args,undefined,task,signal);const {image,...metadata}=result;return {content:[{type:'text' as const,text:JSON.stringify(metadata)},...(image?[{type:'image' as const,data:image,mimeType:'image/jpeg'}]:[])],details:{}};}});}
