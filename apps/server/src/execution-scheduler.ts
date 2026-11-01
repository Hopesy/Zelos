import { ToolQueueFullError, isReadOnlyTool } from './tool-scheduler.js';

export type WorkClass = 'interactive' | 'io' | 'compute' | 'mcp';
export type ExecutionAdmission = { workspace: string; project: string; task: string; category: WorkClass; readOnly: boolean; isolated: boolean };
type Job = ExecutionAdmission & { start: () => void; abort: () => void; signal?: AbortSignal; queued: number; started?: number; cancelled?: number };
const classes: WorkClass[] = ['interactive', 'io', 'compute', 'mcp'];
export function executionTiming(value:any) {
  if(value?.source!=='host-monotonic'||!classes.includes(value.category))return undefined;
  if(!['queueMs','executionMs','cancellationCleanupMs'].every(key=>typeof value[key]==='number'&&Number.isFinite(value[key])&&value[key]>=0))return undefined;
  return {source:'host-monotonic',category:value.category,queueMs:value.queueMs,executionMs:value.executionMs,cancellationCleanupMs:value.cancellationCleanupMs};
}
export function executionClass(tool: string): WorkClass {
  if(tool==='browser')return 'interactive';
  if (['get_task_state','get_project_delivery','list_agent_messages','wait_for_agents','mcp_list','mcp_describe','tool_search'].includes(tool)) return 'interactive';
  if (tool.startsWith('mcp_') || tool === 'plugin_rpc') return 'mcp';
  if (['bash','powershell','run_command','run_skill','office','render_document','verify_project_delivery'].includes(tool) || !isReadOnlyTool(tool) && !['write','edit','write_file','edit_file'].includes(tool)) return 'compute';
  return 'io';
}
function conflicts(a: ExecutionAdmission, b: ExecutionAdmission) {
  return a.workspace === b.workspace && !(a.isolated && b.isolated && a.task !== b.task) && (!a.readOnly || !b.readOnly);
}

/** Host admission only. Pi still owns tool execution semantics. One queue keeps
 * blocked child writes from occupying global slots. Round robin across class,
 * project and task; a queued conflicting writer keeps its ordering barrier. */
export class ExecutionScheduler {
  private queue: Job[] = [];
  private active = new Set<Job>();
  private lastClass?: WorkClass;
  private lastProject = new Map<WorkClass,string>();
  private lastTask = new Map<string,string>();
  private totals = Object.fromEntries(classes.map(name => [name,{completed:0,cancelled:0,rejected:0,queueMs:0,executionMs:0,cancellationCleanupMs:0}])) as Record<WorkClass,{completed:number;cancelled:number;rejected:number;queueMs:number;executionMs:number;cancellationCleanupMs:number}>;
  readonly concurrency: number;
  readonly maxQueued: number;
  constructor(options: { concurrency?: number; maxQueued?: number } = {}) {
    this.concurrency=options.concurrency??8;this.maxQueued=options.maxQueued??128;
    if(!Number.isSafeInteger(this.concurrency)||this.concurrency<1||!Number.isSafeInteger(this.maxQueued)||this.maxQueued<0)throw Error('Invalid execution scheduler capacity');
  }
  get running() { return this.active.size; }
  get waiting() { return this.queue.length; }
  diagnostics() { return {source:'host-monotonic',concurrency:this.concurrency,maxQueued:this.maxQueued,running:this.running,waiting:this.waiting,
    classes:Object.fromEntries(classes.map(name=>[name,{...this.totals[name],running:[...this.active].filter(job=>job.category===name).length,waiting:this.queue.filter(job=>job.category===name).length}]))}; }
  private eligible(job:Job,index:number) {
    if(this.active.size>=this.concurrency)return false;
    const background=(item:Job)=>item.category==='compute'||item.category==='mcp';
    if(background(job)&&[...this.active].filter(background).length>=Math.max(1,this.concurrency-1))return false;
    if([...this.active].some(other=>conflicts(job,other)))return false;
    return !this.queue.slice(0,index).some(other=>(other.workspace===job.workspace&&other.task===job.task)||conflicts(job,other));
  }
  run<T>(admission:ExecutionAdmission,operation:()=>Promise<T>,signal?:AbortSignal):Promise<T> {
    if(signal?.aborted)return Promise.reject(signal.reason);
    return new Promise<T>((resolve,reject)=>{
      const job:Job={...admission,signal,queued:performance.now(),
        abort:()=>{
          const index=this.queue.indexOf(job);
          if(index<0){job.cancelled??=performance.now();return;}
          this.queue.splice(index,1);signal?.removeEventListener('abort',job.abort);
          this.totals[job.category].cancelled++;this.totals[job.category].queueMs+=performance.now()-job.queued;
          this.prune();reject(signal?.reason);this.drain();
        },
        start:()=>{
          job.started=performance.now();this.totals[job.category].queueMs+=job.started-job.queued;
          const finish=()=>{
            const now=performance.now(),stats=this.totals[job.category];stats.completed++;stats.executionMs+=now-job.started!;
            if(job.cancelled!==undefined){stats.cancelled++;stats.cancellationCleanupMs+=now-job.cancelled;}
            signal?.removeEventListener('abort',job.abort);this.active.delete(job);this.prune();this.drain();
          };
          void Promise.resolve().then(()=>{signal?.throwIfAborted();return operation();}).then(value=>{finish();resolve(value);},error=>{finish();reject(error);});
        },
      };
      if(this.queue.length>=this.maxQueued&&!this.eligible(job,this.queue.length)){this.totals[job.category].rejected++;reject(new ToolQueueFullError());return;}
      this.queue.push(job);signal?.addEventListener('abort',job.abort,{once:true});this.drain();
    });
  }
  private choose<T>(values:T[],last:T|undefined) { const index=values.indexOf(last as T);return values[(index+1)%values.length]!; }
  private prune() {
    const keys=new Set([...this.queue,...this.active].map(job=>JSON.stringify([job.category,job.project])));
    for(const key of this.lastTask.keys())if(!keys.has(key))this.lastTask.delete(key);
  }
  private drain() {
    while(this.active.size<this.concurrency) {
      const ready=this.queue.filter((job,index)=>this.eligible(job,index));if(!ready.length)return;
      const category=this.choose(classes.filter(name=>ready.some(job=>job.category===name)),this.lastClass);
      const projects=[...new Set(ready.filter(job=>job.category===category).map(job=>job.project))];
      const project=this.choose(projects,this.lastProject.get(category)),key=JSON.stringify([category,project]);
      const tasks=[...new Set(ready.filter(job=>job.category===category&&job.project===project).map(job=>job.task))];
      const task=this.choose(tasks,this.lastTask.get(key));
      const job=ready.find(job=>job.category===category&&job.project===project&&job.task===task)!;
      this.lastClass=category;this.lastProject.set(category,project);this.lastTask.set(key,task);
      this.queue.splice(this.queue.indexOf(job),1);this.active.add(job);job.start();
    }
  }
}
