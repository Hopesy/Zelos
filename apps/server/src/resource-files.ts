import { mkdir, readdir, lstat, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { join, dirname, relative } from 'node:path';
import { randomUUID } from 'node:crypto';
import lockfile from 'proper-lockfile';
import { storage, atomicFile } from './storage.js';
import { validateSkillFiles, skillChecksum, type PackageFile } from './skill-bundle.js';
import { skillPackageLimits } from './skill-package-limits.mjs';

export async function readSkill(home: string, name: string): Promise<PackageFile[]> {
  const root=join(home,'skills',storage.segment(name)), files:PackageFile[]=[];
  let bytes=0;
  const walk=async(directory:string)=>{
    const info=await lstat(directory);if(info.isSymbolicLink())throw Error('技能资源目录包含链接，请导入源文件');
    for(const entry of await readdir(directory,{withFileTypes:true})){
      const path=join(directory,entry.name);const info=await lstat(path);
      if(info.isSymbolicLink())throw Error('技能资源文件包含链接，请导入源文件');
      if(info.isDirectory())await walk(path);
      else if(info.isFile()){
        bytes+=info.size;
        if(info.size>skillPackageLimits.maxFileBytes||bytes>skillPackageLimits.maxBytes||files.length>=skillPackageLimits.maxFiles)throw Error('技能包超出文件数量或容量限制');
        files.push({path:relative(root,path).replaceAll('\\','/'),data:(await readFile(path)).toString('base64')});
      }
    }
  };
  await walk(root);validateSkillFiles(files);return files.sort((a,b)=>a.path.localeCompare(b.path));
}
export async function publishSkill<T>(home:string,name:string,files:PackageFile[],commit:(checksum:string)=>Promise<T>):Promise<T>{
  storage.segment(name);validateSkillFiles(files);
  await mkdir(join(home,'state'),{recursive:true,mode:0o700});
  const release=await lockfile.lock(home,{lockfilePath:join(home,'state','.resources.lock'),retries:{retries:50,minTimeout:50,maxTimeout:200}});
  const target=join(home,'skills',name), stage=join(home,'cache','skill-import',randomUUID()), backup=join(home,'state','backups','skills',name+'-'+randomUUID());
  let previous=false,published=false,committed=false;
  try{
    for(const file of files){const path=join(stage,...file.path.split('/'));await mkdir(dirname(path),{recursive:true});await writeFile(path,Buffer.from(file.data,'base64'),{flag:'wx',mode:0o600,flush:true});}
    await mkdir(dirname(target),{recursive:true});
    if(await lstat(target).catch((e:NodeJS.ErrnoException)=>{if(e.code==='ENOENT')return null;throw e;})){
      await mkdir(dirname(backup),{recursive:true});await rename(target,backup);previous=true;
    }
    await rename(stage,target);published=true;
    const checksum=skillChecksum(await readSkill(home,name));
    const result=await commit(checksum);committed=true;return result;
  }finally{
    if(!committed){if(published)await rm(target,{recursive:true,force:true});if(previous)await rename(backup,target);}
    await rm(stage,{recursive:true,force:true});await release();
  }
}
export async function writePluginIndex(home:string,rows:any[]){
  await atomicFile(join(home,'plugins','installed.json'),{version:1,packages:rows.map(row=>({id:row.id,source:row.source,revision:row.revision,enabled:row.enabled,filters:row.filters||{},resources:row.metadata?.resources||{},installationRef:row.installation?'database:pi_packages/'+row.id:undefined}))});
  await atomicFile(join(home,'plugins','lock.json'),{version:1,packages:rows.map(row=>({id:row.id,source:row.metadata?.resolvedSource||row.source,revision:row.revision,integrity:row.metadata?.integrity||row.metadata?.checksum||null}))});
}
export async function retireSkill<T>(home:string,name:string,commit:()=>Promise<T>):Promise<T>{
  storage.segment(name);await mkdir(join(home,'state'),{recursive:true});
  const release=await lockfile.lock(home,{lockfilePath:join(home,'state','.resources.lock'),retries:{retries:50,minTimeout:50,maxTimeout:200}});
  const source=join(home,'skills',name),backup=join(home,'state','backups','skills',name+'-removed-'+randomUUID());let moved=false;
  try{
    if(await lstat(source).catch((e:NodeJS.ErrnoException)=>{if(e.code==='ENOENT')return null;throw e;})){await mkdir(dirname(backup),{recursive:true});await rename(source,backup);moved=true;}
    return await commit();
  }catch(error){if(moved)await rename(backup,source);throw error;}finally{await release();}
}
