import {mkdir,mkdtemp,realpath,rm,statfs} from 'node:fs/promises';
import {resolve,relative,join,isAbsolute} from 'node:path';

const gib=1024**3;
/** Keep a reserve for the user's applications, in addition to the build budget. */
export async function requireBuildSpace(directory,workingBytes=2*gib,reserveBytes=8*gib){
  await mkdir(directory,{recursive:true});
  const info=await statfs(directory),available=info.bavail*info.bsize;
  if(available<workingBytes+reserveBytes)throw Error(`构建空间不足：剩余 ${(available/gib).toFixed(1)} GiB，需要工作空间 ${(workingBytes/gib).toFixed(1)} GiB 并保留 ${(reserveBytes/gib).toFixed(1)} GiB；请先清理旧构建产物`);
  return available;
}

/** Only remove a verified generated descendant, including when parents use links. */
export async function cleanBuildPath(root,target){
  root=await realpath(root);target=resolve(target);
  const actual=await realpath(target).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
  if(actual===null)return;
  const inside=relative(root,actual);
  if(!inside||inside==='..'||inside.startsWith('..\\')||inside.startsWith('../')||isAbsolute(inside)||actual!==target)
    throw Error('构建清理路径校验失败：'+target);
  await rm(target,{recursive:true,force:true});
}

export async function withBuildScratch(parent,prefix,action){
  await mkdir(parent,{recursive:true});parent=await realpath(parent);
  const directory=await mkdtemp(join(parent,prefix));
  try{return await action(directory);}finally{await cleanBuildPath(parent,directory);}
}
