import {createHash,randomUUID} from 'node:crypto';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,readFile,writeFile,readdir,rename,rm} from './guarded-fs.mjs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Ajv} from 'ajv';
import {z} from 'zod';
import {builtinSkill} from './builtin-skills.js';
import {workspacePath} from './workspace.js';
import {sandboxIsolation} from './sandbox-policy.mjs';
import {executionDocker,executionSpawn} from './managed-execution.mjs';
import {prepareNativeRuntime,safeRuntimePath} from './native-runtime.mjs';
import {capabilityReference,prepareCapability,prepareEmbeddedCapability,capabilityCache} from './capability-artifacts.mjs';
import {externalProcessResources} from './storage-resource-lifecycle.mjs';
import {ProcessStorage} from './storage-process.mjs';
import {recoverOwnedProcess} from './native-process-owner.mjs';
import {nativeSandboxFilesystem,sandboxEnvironment,verifySandboxFiles} from './native-sandbox-policy.js';

const hash=(bytes:string|Buffer)=>createHash('sha256').update(bytes).digest('hex');
const name=z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(64);
export const skillCall=z.object({skill:name,command:name,args:z.record(z.string(),z.unknown()).default({})}).strict();
const manifestSchema=z.object({format:z.enum(['zelos.skill-runtime.v1','zelos.skill-runtime.v2']),entry:z.string().regex(/^[a-z0-9.-]+\.mjs$/),
  checksum:z.string().regex(/^[a-f0-9]{64}$/),image:z.string().regex(/^zelos-skill-[a-z0-9-]+:[a-f0-9]{16}$/).optional(),
  native:z.array(capabilityReference).max(16).optional(),runtimeDirectory:z.string().regex(/^[a-zA-Z0-9_-]+$/).default('runtime'),
  resources:z.array(z.object({name,platform:z.string(),arch:z.string(),manifest:z.string().refine(safeRuntimePath)}).strict()).max(32).optional(),
  commands:z.record(name,z.object({parameters:z.record(z.string(),z.unknown()),paths:z.array(z.object({field:z.string(),access:z.enum(['read','write'])})),sourceField:z.string().optional(),receiptEvent:z.string().regex(/^[a-z_]+$/).optional(),idempotent:z.boolean().optional()}))});
export async function skillRuntimeManifest(skill:string){
  const bundle=await builtinSkill(skill),file=bundle.files.find(f=>f.path==='runtime.json');
  if(!file)throw Error('该技能未提供独立运行包');
  return manifestSchema.parse(JSON.parse(Buffer.from(file.data,'base64').toString('utf8')));
}
export type SkillRuntimeBinding={manifest:z.infer<typeof manifestSchema>;directory:string};
export async function skillRuntimeBinding(directory:string):Promise<SkillRuntimeBinding>{
  const manifest=manifestSchema.parse(JSON.parse(await readFile(join(directory,'runtime.json'),'utf8')));
  return {manifest,directory:join(directory,manifest.runtimeDirectory)};
}
export async function validateSkillCall(root:string,raw:unknown,guard?:(path:string,write:boolean)=>Promise<unknown>,source?:{sha256:string;bytes:number},binding?:SkillRuntimeBinding){
  const call=skillCall.parse(raw),manifest=binding?.manifest||await skillRuntimeManifest(call.skill),command=manifest.commands[call.command];
  if(!command)throw Error('技能命令未声明');
  const validate=new Ajv({strict:false}).compile(command.parameters);
  if(!validate(call.args))throw Error('技能命令参数无效：'+JSON.stringify(validate.errors));
  for(const item of command.paths){const value=call.args[item.field];if(value===undefined)continue;
    for(const path of Array.isArray(value)?value:[value]){
      if(typeof path!=='string')throw Error('技能路径参数无效');
      if(item.access==='write'&&(path==='input'||path.startsWith('input/')))throw Error('技能输出请使用独立成果目录');
      await (guard?guard(path,item.access==='write'):workspacePath(root,path));
    }
  }
  if(source&&command.sourceField&&typeof call.args[command.sourceField]==='string'){
    const bytes=await readFile(await workspacePath(root,call.args[command.sourceField] as string));
    if(bytes.length!==source.bytes||hash(bytes)!==source.sha256)throw Error('技能输入须匹配已登记原件');
  }
  return {call,manifest,command};
}
export type SkillExecution={value:any;receipt?:any;event?:string};
type Record={id:string;taskId:string;signature:string;skill:string;command:string;status:string;cleanupOutcome?:string;pid?:number;container?:string;request?:string;result?:SkillExecution;processOwner?:{name:string;sessionId:number}};
type Cloud={mount:(root:string,target?:string,readOnly?:boolean)=>Promise<string>;privateRoot:string};

/** Generic host control. Business code, dependencies and resources belong to the skill. */
export class SkillRuntime {
  private running=new Map<string,{controller:AbortController;done:Promise<void>}>();
  private closing=false;
  private processes:ProcessStorage;
  constructor(private stateDir:string,private cloud?:Cloud,processes?:ProcessStorage){this.processes=processes||new ProcessStorage(stateDir);}
  private directory(){return join(this.stateDir,'skill-runs');}
  private async records(){await mkdir(this.directory(),{recursive:true});return Promise.all((await readdir(this.directory())).filter(f=>/^[a-f0-9-]+\.json$/.test(f)).map(async f=>JSON.parse(await readFile(join(this.directory(),f),'utf8')) as Record));}
  private async save(value:Record){const file=join(this.directory(),value.id+'.json'),temp=file+'.'+randomUUID()+'.tmp';await writeFile(temp,JSON.stringify(value),{flag:'wx',flush:true});await rename(temp,file);}
  private async stop(record:Record){
    if(record.processOwner){await recoverOwnedProcess(record.processOwner);return;}
    if(record.container){await executionDocker(['rm','-f',record.container],{timeout:15000}).catch((error:any)=>{if(!String(error.message).includes('No such container'))throw error;});return;}
    if(!record.pid)return;
    if(process.platform==='win32'){
      // Check the unique request path before touching a PID recovered after restart.
      const {stdout}=await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-Command',`(Get-CimInstance Win32_Process -Filter 'ProcessId = ${record.pid}').CommandLine`],{windowsHide:true});
      if(record.request&&stdout.includes(record.request))await promisify(execFile)('taskkill.exe',['/PID',String(record.pid),'/T','/F'],{windowsHide:true});
    }else try{process.kill(-record.pid,'SIGKILL');}catch(error:any){if(error.code!=='ESRCH')throw error;}
  }
  async flush(){if(!this.cloud)await this.processes.recover();for(const record of await this.records())if(['running','cleanup-pending'].includes(record.status)&&!this.running.has(record.id)){await this.stop(record);record.status=record.cleanupOutcome||'interrupted';delete record.cleanupOutcome;await this.save(record);}}
  async close(){this.closing=true;for(const run of this.running.values())run.controller.abort();await Promise.all([...this.running.values()].map(run=>run.done));await this.flush();}
  async execute(root:string,input:{id:string;taskId:string;workspaceId?:string;ownerId?:string;args:unknown;binding?:SkillRuntimeBinding;shellSandbox?:'windows-mxc';settingsVersion?:string;environment?:{[key:string]:string}},signal:AbortSignal,progress?:(value:any)=>void):Promise<SkillExecution>{
    if(!/^[a-f0-9-]{16,64}$/.test(input.id))throw Error('技能调用标识无效');
    if(this.cloud&&!z.uuid().safeParse(input.ownerId).success)throw Error('技能执行账户无效');
    await this.flush();signal.throwIfAborted();if(this.closing)throw Error('技能执行器正在停止');
    if(this.running.has(input.id))throw Error('技能调用正在执行');
    const {call,manifest,command}=await validateSkillCall(root,input.args,undefined,undefined,input.binding);
    if(input.shellSandbox){if(this.cloud||process.platform!=='win32')throw Object.assign(Error('当前技能执行平台尚未配置所请求的原生沙箱'),{code:'EXECUTION_SANDBOX_PLATFORM'});await verifySandboxFiles(root,signal);}
    const signature=hash(JSON.stringify({root,call,manifest,...input.shellSandbox?{sandbox:input.shellSandbox,settingsVersion:input.settingsVersion}:{}}));
    const records=await this.records();
    const prior=command.idempotent?records.find(r=>r.taskId===input.taskId&&r.signature===signature&&r.status==='completed'):undefined;
    if(prior?.result?.receipt){
      for(const [path,digest] of Object.entries({...prior.result.receipt.inputs,...prior.result.receipt.files}))if(hash(await readFile(await workspacePath(root,path)))!==digest)throw Error('技能输入或成果已修订，请使用新输出目录');
      return prior.result;
    }
    const record:Record={id:input.id,taskId:input.taskId,skill:call.skill,command:call.command,signature,status:'running'};
    let privateDir=this.cloud?join(this.cloud.privateRoot,input.ownerId!,randomUUID()):join(this.directory(),'run-'+randomUUID());
    const controller=new AbortController();signal=AbortSignal.any([signal,controller.signal]);let finish!:()=>void;
    const done=new Promise<void>(resolve=>{finish=resolve;});this.running.set(record.id,{controller,done});
    let child:ReturnType<typeof spawn>|undefined,abort:()=>void=()=>{};
    let budget:Awaited<ReturnType<ProcessStorage['prepare']>>|undefined,heartbeat:NodeJS.Timeout|undefined,heartbeating:Promise<void>|undefined;
    let executionError:unknown;
    try{
      if(!this.cloud&&process.platform==='win32'){
        budget=await this.processes.prepare({taskId:input.taskId,workspaceId:input.workspaceId,project:root,category:'skill',
          paths:manifest.resources?.length?[join(this.stateDir,'cache','skill-environments',manifest.checksum)]:[]});
        privateDir=input.shellSandbox?join(budget.privateRoot,'work'):budget.privateRoot;if(input.shellSandbox)await mkdir(privateDir);
        signal=AbortSignal.any([signal,budget.signal]);
        record.processOwner={name:budget.name,sessionId:budget.context.sessionId};
      }else await mkdir(privateDir,{recursive:true});
      const lease=join(privateDir,'lease');await writeFile(lease,String(Date.now()));
      heartbeat=setInterval(()=>{if(heartbeating)return;heartbeating=(async()=>{const temp=lease+'.'+randomUUID()+'.tmp';await writeFile(temp,String(Date.now()),{flag:'wx'});await rename(temp,lease);})().catch(error=>controller.abort(error)).finally(()=>{heartbeating=undefined;});},2000);heartbeat.unref();
      const request:{root:string;private:string;command:string;args:any;receipts:any[];resources?:{[key:string]:string};environmentDirectory?:string}={root:this.cloud?'/work':root,private:this.cloud?'/private':privateDir,command:call.command,args:call.args,
        receipts:records.filter(r=>r.taskId===input.taskId&&r.result?.receipt).map(r=>r.result!.receipt)};
      const parameters=join(privateDir,'request.json');await writeFile(parameters,JSON.stringify(request));record.request=parameters;
      await this.save(record);
      if(this.cloud){
        if(!manifest.image)throw Error('该技能运行包未声明当前执行环境');
        const image=JSON.parse((await executionDocker(['image','inspect',manifest.image],{timeout:10000})).stdout)[0];
        if(image.Config.Labels?.['io.zelos.skill-runtime']!==manifest.checksum)throw Error('技能执行镜像与固定版本不匹配，请更新技能运行包');
        record.container='zelos-skill-'+hash(this.stateDir).slice(0,12)+'-'+randomUUID();await this.save(record);
        await mkdir(join(root,'input'),{recursive:true});
        child=executionSpawn(['run','--rm','-i','--name',record.container,'--label','zelos.skill='+hash(this.stateDir).slice(0,12),
          ...sandboxIsolation('skill'), '--tmpfs','/tmp:rw,size=512m,uid=1000,gid=1000,mode=1777',
          '--mount',await this.cloud.mount(root,'/work'), '--mount',await this.cloud.mount(join(root,'input'),'/work/input',true),
          '--mount',await this.cloud.mount(privateDir,'/private'),'--workdir','/work',image.Id,'/private/request.json'],{windowsHide:true});
      }else{
        const sourceRuntime=input.binding?.manifest.format==='zelos.skill-runtime.v2'?input.binding.directory:fileURLToPath(new URL(fileURLToPath(import.meta.url).endsWith('.ts')?`../../../skills/${call.skill}/runtime/`:`./skill-runtimes/${call.skill}/`,import.meta.url));
        let runtime:string;
        if(manifest.native?.length){
          const ref=manifest.native.find(value=>value.platform===process.platform&&value.arch===process.arch);
          if(!ref)throw Error('该技能运行包尚未提供本机平台版本');
          const prepared=await prepareCapability(ref,capabilityCache(this.stateDir),signal,progress,{use:budget?.resources||externalProcessResources});
          if(prepared.checksum!==manifest.checksum)throw Error('运行环境与技能固定版本不匹配');runtime=prepared.runtime;
        }else runtime=await prepareNativeRuntime(sourceRuntime,join(this.stateDir,'cache','native-runtimes'),signal,{use:budget?.resources||externalProcessResources});
        const index=JSON.parse(await readFile(join(runtime,'runtime-manifest.json'),'utf8'));
        if(!index.files||!Object.hasOwn(index.files,manifest.entry)||Object.keys(index.files).some(path=>!safeRuntimePath(path)))throw Error('技能资源索引路径无效');
        if(hash(JSON.stringify(index.files))!==manifest.checksum)throw Error('技能资源索引版本不匹配');
        for(const [path,digest] of Object.entries(index.files))if(hash(await readFile(join(runtime,path)))!==digest)throw Error('技能资源被修改：'+path);
        if(manifest.resources?.length){
          const resources=manifest.resources.filter(item=>item.platform===process.platform&&item.arch===process.arch);
          if(!resources.length)throw Error('该技能运行包尚未提供本机平台版本，请使用调用方指定的 Python 入口');
          request.resources={};
          for(const resource of resources){
            if(Object.hasOwn(request.resources,resource.name)||!Object.hasOwn(index.files,resource.manifest))throw Error('技能依赖资源声明无效');
            const prepared=await prepareEmbeddedCapability(await readFile(join(runtime,resource.manifest)),capabilityCache(this.stateDir),signal,progress,{use:budget?.resources||externalProcessResources});
            request.resources[resource.name]=prepared.runtime;
          }
          request.environmentDirectory=join(this.stateDir,'cache','skill-environments',manifest.checksum);
          await mkdir(request.environmentDirectory,{recursive:true});
          await writeFile(parameters,JSON.stringify(request));
        }
        signal.throwIfAborted();
        if(budget){
          await budget.check();let tail='';const capture=(bytes:Buffer)=>{tail=(tail+bytes.toString()).slice(-14000);};
          const filesystem=input.shellSandbox?await nativeSandboxFilesystem({root,state:this.stateDir,temporary:budget.temporary,
            readonly:[runtime,...Object.values(request.resources||{})],writable:[privateDir,...request.environmentDirectory?[request.environmentDirectory]:[]]}):undefined;
          const env=input.shellSandbox?sandboxEnvironment(process.env,input.environment||{},budget.temporary):undefined;
          const owner=await budget.launch({...(filesystem?{filesystem,env}:{}),program:process.execPath,args:[join(runtime,manifest.entry),parameters],cwd:root,signal,onData:capture,onErrorData:capture});
          record.pid=owner.pid;await this.save(record);
          const code=await owner.primaryExited;await budget.stop();signal.throwIfAborted();await budget.check();
          if(code!==0)throw Error(`技能执行失败（退出码 ${code}）：`+tail);
        }else child=spawn(process.execPath,[join(runtime,manifest.entry),parameters],{cwd:root,windowsHide:true,detached:process.platform!=='win32',stdio:['ignore','pipe','pipe']});
      }
      if(child){
      let tail='';for(const stream of [child.stdout,child.stderr])stream?.on('data',(bytes:Buffer)=>{tail=(tail+bytes.toString('utf8')).slice(-14000);});
      const completed=new Promise<void>((resolve,reject)=>{child!.once('error',reject);child!.once('close',(code,signal)=>code===0?resolve():reject(Error(`技能执行失败（退出码 ${code}，信号 ${signal||'无'}）：`+tail)));});void completed.catch(()=>{});
      record.pid=child.pid;await this.save(record);
      let stopping:Promise<unknown>|undefined;
      abort=()=>{stopping??=this.stop(record);void stopping.catch(()=>{});};signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
      await completed;
      if(stopping)await stopping;signal.throwIfAborted();
      }
      const result:SkillExecution=JSON.parse(await readFile(join(privateDir,'result.json'),'utf8'));
      if(result.receipt){
        if(!command.receiptEvent)throw Error('该技能命令未声明可信回执');
        for(const [path,digest] of Object.entries(result.receipt.files||{}))if(hash(await readFile(await workspacePath(root,path)))!==digest)throw Error('技能成果哈希不匹配');
        const official=await skillRuntimeManifest(call.skill).catch(()=>null);
        const trusted=official?.checksum===manifest.checksum&&official.entry===manifest.entry&&JSON.stringify(official.commands[call.command])===JSON.stringify(command);
        result.receipt={...result.receipt,id:input.id,taskId:input.taskId,owner:randomUUID(),toolchainChecksum:manifest.checksum};result.event=trusted?command.receiptEvent:'skill_receipt';
      }
      record.result=result;record.status='completed';await this.save(record);return result;
    }catch(error){
      executionError=error;record.status=signal.aborted?'cancelled':'failed';throw error;
    }finally{
      clearInterval(heartbeat);await heartbeating;signal.removeEventListener('abort',abort);
      try{
        try{
          if(budget)await budget.finish(undefined,record.status==='completed'?'completed':record.status==='cancelled'?'cancelled':'failed');
          else{if(record.status!=='completed'&&child)await this.stop(record);await rm(privateDir,{recursive:true,force:true,maxRetries:3});}
        }catch(cleanupError){
          record.cleanupOutcome=record.status;record.status='cleanup-pending';await this.save(record);
          if(executionError)throw new AggregateError([executionError,cleanupError],'技能执行结束，进程与存储清理仍待确认');
          throw cleanupError;
        }
        if(record.status!=='completed')await this.save(record);
      }
      finally{this.running.delete(record.id);finish();}
    }
  }
}
