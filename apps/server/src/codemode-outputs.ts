import { storage } from './storage.js';
import {Inject,Injectable,NotFoundException} from '@nestjs/common';
import {mkdir,lstat,readFile,writeFile,rename,copyFile,unlink,readdir,open} from './guarded-fs.mjs';
import {basename,dirname,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {Config} from './config.js';
import {FilesService} from './files.js';
import {redactModelSecrets} from './model-headers.js';
type Manifest={id:string;toolId:string;runId:string;status:'pending'|'completed';size:number;offset:number;files:{id:string;name:string}[];secrets:string;source?:string;error?:string;created:string};
@Injectable()
export class CodemodeOutputs{
 private locks=new Map<string,Promise<unknown>>();
 constructor(@Inject(Config) private config:Config,@Inject(FilesService) private files:FilesService){}
 private directory(task:any){return resolve(storage.session(this.config.dataDir, task),'codemode-output');}
 private path(task:any,id:string,suffix:string){if(!/^[a-f0-9-]{36}$/.test(id))throw new NotFoundException('输出记录不存在');return resolve(this.directory(task),id+suffix);}
 private public(value:Manifest){const {secrets,source,...publicValue}=value;return publicValue;}
 private async save(task:any,value:Manifest){const path=this.path(task,value.id,'.json');await writeFile(path+'.tmp',JSON.stringify(value),{mode:0o600});await rename(path+'.tmp',path);}
 async list(task:any){let names:string[];try{names=await readdir(this.directory(task));}catch(error:any){if(error.code==='ENOENT')return [];throw error;}const results=[];for(const name of names.filter(name=>/^[a-f0-9-]{36}\.json$/.test(name)))try{const value=JSON.parse(await readFile(resolve(this.directory(task),name),'utf8'));if(value.status==='pending')results.push(this.public(value));}catch{}return results;}
 async capture(task:any,runId:string,toolId:string,path:string,secrets:string[],onArtifact?:(file:any)=>Promise<void>){
  const stat=await lstat(path);if(dirname(resolve(path))!==resolve(tmpdir())||!/^pi-codemode-[a-f0-9]{16}\.txt$/.test(basename(path))||!stat.isFile()||stat.isSymbolicLink())throw Error('脚本输出路径无效');
  await mkdir(this.directory(task),{recursive:true,mode:0o700});const value:Manifest={id:randomUUID(),toolId,runId,status:'pending',size:stat.size,offset:0,files:[],secrets:this.config.encrypt(JSON.stringify(secrets)),source:basename(path),created:new Date().toISOString()};
  await this.save(task,value);return this.recover(task,value.id,onArtifact);
 }
 async recover(task:any,id:string,onArtifact?:(file:any)=>Promise<void>):Promise<string>{const key=task.id+':'+id,prior=this.locks.get(key);if(prior)return prior as Promise<string>;
  const done=this.restore(task,id,onArtifact);this.locks.set(key,done);try{return await done;}finally{this.locks.delete(key);}
 }
 private async restore(task:any,id:string,onArtifact?:(file:any)=>Promise<void>){
  let value:Manifest;try{value=JSON.parse(await readFile(this.path(task,id,'.json'),'utf8'));}catch(error:any){if(error.code==='ENOENT')throw new NotFoundException('输出记录不存在');throw error;}
  const path=this.path(task,id,'.txt'),secrets:string[]=JSON.parse(this.config.decrypt(value.secrets));
  try{
   if(value.status==='pending'){
    try{await lstat(path);}catch(error:any){if(error.code!=='ENOENT')throw error;if(!value.source||!/^pi-codemode-[a-f0-9]{16}\.txt$/.test(value.source))throw Error('原始输出不可用');const source=resolve(tmpdir(),value.source),stat=await lstat(source);if(!stat.isFile()||stat.isSymbolicLink())throw Error('原始输出无效');try{await rename(source,path);}catch(error:any){if(error.code!=='EXDEV')throw error;await copyFile(source,path);await unlink(source);}}
    delete value.source;await this.save(task,value);
    const file=await open(path,'r');try{
     while(value.offset<value.size){const buffer=Buffer.alloc(Math.min(8*1024*1024,value.size-value.offset)),{bytesRead}=await file.read(buffer,0,buffer.length,value.offset);if(!bytesRead)throw Error('输出文件长度与保存记录不一致');
      const final=value.offset+bytesRead>=value.size;let text=new TextDecoder().decode(buffer.subarray(0,bytesRead),{stream:!final});
      if(!final){let end=text.length;for(const secret of secrets.filter(Boolean))for(let length=Math.min(secret.length-1,text.length);length>0;length--)if(text.endsWith(secret.slice(0,length))){end=Math.min(end,text.length-length);break;}text=text.slice(0,end);}
      const length=Buffer.byteLength(text);if(!length)throw Error('输出编码无效');
      const part=value.files.length+1,name=`script-output-${id}-${part}.txt`,artifact=await this.files.put(task.owner_id,name,Buffer.from(redactModelSecrets(text,secrets)),{taskId:task.id,projectId:task.project_id,kind:'artifact'});
      value.files.push({id:artifact.id,name:artifact.name});value.offset+=length;delete value.error;await this.save(task,value);
      await onArtifact?.(artifact);
     }
    }finally{await file.close();}
    value.status='completed';await this.save(task,value);await unlink(path);
   }
   return value.files.map(file=>`完整输出已保存为附件 ${file.name}：/api/files/${file.id}/download（文件 ID: ${file.id}）`).join('\n');
  }catch(error){value.error=redactModelSecrets((error as Error).message,secrets).slice(0,400);await this.save(task,value);throw Object.assign(Error('脚本已执行完成，输出保存未完成。请在消息下方恢复输出，无需再次执行脚本。'),{code:'EXECUTION_UNCERTAIN',outputId:id});}
 }
}
