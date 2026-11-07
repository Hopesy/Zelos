import {randomUUID} from 'node:crypto';
import type {Database,Sql} from './database.js';
import {digest,type DeviceExecution} from './device-execution.js';

/** Durable host cache cleanup survives package deletion and offline devices. */
export class PluginCleanup {
 private running=new Map<string,{controller:AbortController;done:Promise<void>}>();
 private unsubscribe?:()=>void;
 private timer?:NodeJS.Timeout;
 private stopping=false;
 constructor(private db:Database,private devices:DeviceExecution){}
 async start(){
  this.unsubscribe=this.devices.onOnline(id=>this.flush(id));
  await this.sweep();
  this.timer=setInterval(()=>void this.sweep().catch(error=>console.error('Plugin cleanup:',error.message)),30000);
  this.timer.unref();
 }
 async stop(){
  this.stopping=true;clearInterval(this.timer);this.unsubscribe?.();
  for(const item of this.running.values())item.controller.abort();
  await Promise.allSettled([...this.running.values()].map(item=>item.done));
 }
 async enqueue(tx:Sql,owner:string,packageId:string,revision='',device?:string){
  // Include devices whose installation succeeded just before publication failed.
  const devices=(await tx.query('SELECT id FROM execution_devices WHERE owner_id=$1 AND revoked IS NULL',[owner])).rows;
  for(const row of devices)if(!device||row.id===device)await tx.query(`INSERT INTO pi_package_cleanup(owner_id,device_id,package_id,revision)
   VALUES($1,$2,$3,$4) ON CONFLICT(owner_id,device_id,package_id,revision) DO NOTHING`,[owner,row.id,packageId,revision]);
 }
 async list(owner:string){return this.db.rows('SELECT device_id,package_id,revision,attempts,last_error,updated FROM pi_package_cleanup WHERE owner_id=$1 ORDER BY created',[owner]);}
 async sweep(){
  if(this.stopping)return;
  const rows=await this.db.rows('SELECT DISTINCT device_id FROM pi_package_cleanup');
  await Promise.all(rows.filter(row=>this.devices.online(row.device_id)).map(row=>this.flush(row.device_id)));
 }
 async flush(device:string){
  if(this.stopping||!this.devices.online(device))return;
  const prior=this.running.get(device);if(prior)return prior.done;
  const controller=new AbortController();
  const done=this.drain(device,controller.signal).finally(()=>this.running.delete(device));
  this.running.set(device,{controller,done});return done;
 }
 private async drain(device:string,signal:AbortSignal){
  const rows=await this.db.rows(`SELECT c.* FROM pi_package_cleanup c JOIN execution_devices d ON d.id=c.device_id
   WHERE c.device_id=$1 AND d.owner_id=c.owner_id AND d.revoked IS NULL ORDER BY c.created`,[device]);
  for(const row of rows){
   if(signal.aborted||!this.devices.online(device))return;
   // A full tombstone is actionable only after the catalogue deletion commits.
   const current=await this.db.one('SELECT revision FROM pi_packages WHERE id=$1 AND owner_id=$2',[row.package_id,row.owner_id]);
   if(current&&(!row.revision||current.revision===row.revision))continue;
   const key=[row.owner_id,device,row.package_id,row.revision];
   try{
    await this.devices.call(row.owner_id,{id:randomUUID(),taskId:row.package_id,runId:'plugin-cleanup',
     workspaceId:'plugin-account:'+digest(row.owner_id),accountScope:row.owner_id,tool:'plugin_remove',authorized:true,
     deadline:Date.now()+30000,args:{scope:'account',ownerId:row.owner_id,deviceId:device,id:row.package_id,...row.revision?{revision:row.revision}:{}}},signal);
    await this.db.query('DELETE FROM pi_package_cleanup WHERE owner_id=$1 AND device_id=$2 AND package_id=$3 AND revision=$4',key);
   }catch(error){
    if(signal.aborted)return;
    await this.db.query('UPDATE pi_package_cleanup SET attempts=attempts+1,last_error=$5,updated=now() WHERE owner_id=$1 AND device_id=$2 AND package_id=$3 AND revision=$4',[...key,String((error as Error).message).slice(0,1000)]);
   }
  }
 }
}
