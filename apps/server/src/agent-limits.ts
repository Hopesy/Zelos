import {readFile,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {z} from 'zod';

type AgentPosition={parent_task_id?:string|null;subtask_spec?:{depth?:number}|null};
const limit=z.number().int().min(1).max(64);
const policy=z.object({
  maxConcurrency:limit.optional(),
  maxChildren:z.number().int().min(0).max(10000).default(100),
  maxDepth:z.number().int().min(0).max(8).default(1),
}).strict();
// Old deployments supplied global and accounts. Only the shared value survives migration.
const legacy=z.object({global:limit.optional(),accounts:z.record(z.string(),limit).optional()}).strict();
const schema=z.union([policy,z.object({agent:policy}).strict().transform(value=>value.agent),
  legacy.transform(value=>policy.parse({maxConcurrency:value.global}))]);
export function defaultAgentConcurrency(value?:string) {
  const n=Number(value || 4);
  return Number.isInteger(n)?Math.min(64,Math.max(1,n)):4;
}

/** The operator owns the file, never an individual service credential. Apply a valid file as a unit. */
export class AgentLimits {
  private current=policy.parse({});
  private version='';
  private next=0;
  private lastError='';
  readonly file:string;
  constructor(root:string,private baseline:number) { this.file=join(root,'agent-limits.json'); }
  setBaseline(value:number){this.baseline=limit.parse(value);}
  get global(){return this.current.maxConcurrency??this.baseline;}
  get maxChildren(){return this.current.maxChildren;}
  get maxDepth(){return this.current.maxDepth;}
  depth(task:AgentPosition){
    return task.parent_task_id ? task.subtask_spec?.depth??1 : 0;
  }
  canDelegate(task:AgentPosition){
    return this.maxChildren>0 && this.depth(task)<this.maxDepth;
  }
  async refresh(now=Date.now()) {
    if(now<this.next)return;
    this.next=now+3000;
    try{
      const info=await stat(this.file);
      const version=[info.mtimeMs,info.size,info.ino].join(':');
      if(version===this.version)return;
      const text=await readFile(this.file,'utf8');
      this.current=schema.parse(JSON.parse(text.replace(/^\uFEFF/,'')));
      this.version=version;
      this.lastError='';
    }catch(error:any){
      if(error.code==='ENOENT'){this.current=policy.parse({});this.version='';this.lastError='';return;}
      const reason=error.code||error.name;
      if(this.lastError!==reason)console.warn('agent-limits.json 读取失败，沿用最近有效并发配置',reason);
      this.lastError=reason;
    }
  }
}
