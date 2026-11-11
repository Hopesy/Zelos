import {randomUUID} from 'node:crypto';
import type {Database,Sql} from './database.js';

export type ExecutionRelease={owner_id:string;device_id:string;workspace_id:string;task_id:string;run_id:string};
export const executionReleaseCapacity={device:1024,owner:4096} as const;

export async function sealExecutionRun(tx:Sql,owner:string,workspace:string,task:string,run:string){
 await tx.query("UPDATE tasks SET execution_released_run_id=$4 WHERE id=$1 AND owner_id=$2 AND workspace_id=$3 AND agent_state->>'runId'=$4",[task,owner,workspace,run]);
}

async function executionRunDevices(tx:Sql,owner:string,workspace:string,task:string,run:string){
 return (await tx.query(`SELECT DISTINCT c.device_id FROM execution_calls c JOIN execution_devices d ON d.id=c.device_id
  WHERE c.task_id=$1 AND c.owner_id=$2 AND c.workspace_id=$3 AND (c.run_id=$4 OR c.run_id IS NULL) AND d.owner_id=$2`,[task,owner,workspace,run])).rows;
}

/** Reserve cleanup capacity before dispatch, under the caller's owner/task locks.
 * A terminal transition only changes requested; it never competes for a slot. */
export async function reserveExecutionRelease(tx:Sql,row:ExecutionRelease){
 if(!row.run_id||row.run_id.length>160)throw Error('执行释放轮次无效');
 const prior=await executionRunDevices(tx,row.owner_id,row.workspace_id,row.task_id,row.run_id);
 for(const device of new Set([row.device_id,...prior.map(item=>item.device_id)]))await reserveCleanupSlot(tx,{...row,device_id:device});
}

async function reserveCleanupSlot(tx:Sql,row:ExecutionRelease){
 const args=[row.owner_id,row.device_id,row.workspace_id,row.task_id,row.run_id];
 const existing=(await tx.query('SELECT requested FROM execution_releases WHERE owner_id=$1 AND device_id=$2 AND workspace_id=$3 AND task_id=$4 AND run_id=$5',args)).rows[0];
 if(existing){
  if(existing.requested)throw Object.assign(Error('此轮执行已进入释放流程'),{code:'EXECUTION_RUN_RELEASED'});
  return;
 }
 const usage=(await tx.query(`SELECT count(*) AS total,
  count(CASE WHEN device_id=$2 THEN 1 END) AS device FROM execution_releases WHERE owner_id=$1`,args.slice(0,2))).rows[0];
 if(Number(usage.total)>=executionReleaseCapacity.owner||Number(usage.device)>=executionReleaseCapacity.device)
  throw Object.assign(Error('执行清理队列已满，请连接原设备完成释放后继续'),{code:'EXECUTION_RELEASE_CAPACITY'});
 await tx.query(`INSERT INTO execution_releases(id,owner_id,device_id,workspace_id,task_id,run_id,requested)
  VALUES($1,$2,$3,$4,$5,$6,false)`,[randomUUID(),...args]);
}

/** Task transitions use their existing transaction, including crash recovery. */
export async function enqueueExecutionRelease(tx:Sql,owner:string,workspace:string,task:string,run:string){
 if(!run||run.length>160)throw Error('执行释放轮次无效');
 const valid=(await tx.query(`SELECT t.id FROM tasks t JOIN workspace_catalog w ON w.id=t.workspace_id
  WHERE t.id=$1 AND t.owner_id=$2 AND w.id=$3 AND w.owner_id=$2 AND w.execution_target='desktop'`,[task,owner,workspace])).rows[0];
 if(!valid)return;
 await sealExecutionRun(tx,owner,workspace,task,run);
 // Exact modern receipts retain the dispatch target even after a workspace move.
 // Legacy receipts have no run identity; release that run on every recorded device.
 const devices=await executionRunDevices(tx,owner,workspace,task,run);
 for(const row of devices)await tx.query(`INSERT INTO execution_releases(id,owner_id,device_id,workspace_id,task_id,run_id)
  VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(device_id,workspace_id,task_id,run_id) DO NOTHING`,[randomUUID(),owner,row.device_id,workspace,task,run]);
 await tx.query(`UPDATE execution_releases SET requested=true,retry_at=now(),updated=now()
  WHERE owner_id=$1 AND workspace_id=$2 AND task_id=$3 AND run_id=$4 AND requested=false`,[owner,workspace,task,run]);
}

/** Rebind/revoke runs inside the same owner transaction as the binding change.
 * Reserved runs cover modern dispatch; active task state recovers legacy calls. */
export async function enqueueWorkspaceExecutionReleases(tx:Sql,owner:string,workspace:string,device:string){
 const tasks=(await tx.query("SELECT id,agent_state FROM tasks WHERE owner_id=$1 AND workspace_id=$2 AND status IN ('queued','running','waiting')",[owner,workspace])).rows;
 for(const task of tasks)if(task.agent_state?.runId)await enqueueExecutionRelease(tx,owner,workspace,task.id,task.agent_state.runId);
 await tx.query('UPDATE execution_releases SET requested=true,retry_at=now(),updated=now() WHERE owner_id=$1 AND workspace_id=$2 AND device_id=$3 AND requested=false',[owner,workspace,device]);
}

/** Persist termination intent independently of the Pi session and device link.
 * Successful OS acknowledgements retire entries; failures retain their scope. */
export class ExecutionReleaseQueue {
 private timer?:NodeJS.Timeout;
 private running?:Promise<void>;
 private closed=false;
 private started=false;
 constructor(private db:Database,private online:(id:string)=>boolean,private send:(release:ExecutionRelease)=>Promise<void>){}
 async start(){this.started=true;await this.flush();this.timer=setInterval(()=>void this.flush().catch(error=>console.error('Execution release:',error.message)),30000);this.timer.unref();}
 wake(){if(this.started)void this.flush().catch(error=>console.error('Execution release:',error.message));}
 async stop(){this.closed=true;clearInterval(this.timer);await this.running;}
 async enqueue(owner:string,workspace:string,task:string,run:string,tx:Sql=this.db){
  await enqueueExecutionRelease(tx,owner,workspace,task,run);
  if(tx===this.db)this.wake();
 }
 flush(){
  if(this.closed)return Promise.resolve();
  return this.running ??= this.drain().finally(()=>{this.running=undefined;});
 }
 private async drain(){
  const devices=await this.db.rows('SELECT DISTINCT device_id FROM execution_releases WHERE requested=true AND retry_at<=now()');
  for(const device of devices){
   if(this.closed)return;
   if(!this.online(device.device_id))continue;
   const rows=await this.db.rows('SELECT * FROM execution_releases WHERE device_id=$1 AND requested=true AND retry_at<=now() ORDER BY updated,id LIMIT 128',[device.device_id]);
   for(const row of rows){
   if(this.closed)return;
   if(!this.online(row.device_id))continue;
   try{
    await this.send(row);
    await this.db.query('DELETE FROM execution_releases WHERE id=$1',[row.id]);
   }catch(error){
    if(this.closed)return;
    const retry=new Date(Date.now()+Math.min(1800000,30000*2**Math.min(row.attempts,6))).toISOString();
    await this.db.query('UPDATE execution_releases SET attempts=attempts+1,last_error=$2,retry_at=$3,updated=now() WHERE id=$1',[row.id,String((error as Error).message).slice(0,1000),retry]);
   }
   }
  }
 }
}
