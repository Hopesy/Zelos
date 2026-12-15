import {readFile,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {z} from 'zod';

const limit=z.number().int().min(1).max(64);
const schema=z.object({global:limit.optional(),accounts:z.record(z.string().min(1),limit).default({})}).strict();
export function defaultAgentConcurrency(value?:string) {
  const n=Number(value || 4);
  return Number.isInteger(n)?Math.min(64,Math.max(1,n)):4;
}

/** The operator owns the file, never an individual service credential. Apply a valid file as a unit. */
export class AgentLimits {
  private current:z.infer<typeof schema>={accounts:{}};
  private version='';
  private next=0;
  private lastError='';
  readonly file:string;
  constructor(root:string,private baseline:number) { this.file=join(root,'agent-limits.json'); }
  setBaseline(value:number){this.baseline=limit.parse(value);}
  get global(){return this.current.global??this.baseline;}
  account(owner:string){return Math.min(this.global,this.current.accounts[owner]??this.global);}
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
      if(error.code==='ENOENT'){this.current={accounts:{}};this.version='';this.lastError='';return;}
      const reason=error.code||error.name;
      if(this.lastError!==reason)console.warn('agent-limits.json 读取失败，沿用最近有效并发配置',reason);
      this.lastError=reason;
    }
  }
  saturated(busy:Array<{owner_id:string}>) {
    const counts=new Map<string,number>();
    for(const task of busy)counts.set(task.owner_id,(counts.get(task.owner_id)||0)+1);
    return [...counts].filter(([owner,n])=>n>=this.account(owner)).map(([owner])=>owner);
  }
}
