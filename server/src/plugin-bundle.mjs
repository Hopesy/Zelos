import {mkdir,readdir,readFile,writeFile,lstat,realpath} from 'node:fs/promises';
import {resolve,relative,dirname,basename,isAbsolute} from 'node:path';

// Transfer source files, never platform-specific dependencies or credentials.
const excluded=new Set(['node_modules','.git','.npmrc','.env']);
export function validatePackageBundle(bundle){
 if(!bundle||!Array.isArray(bundle.files)||!bundle.files.length||bundle.files.length>4096)throw Error('扩展包文件列表无效');
 const seen=new Set();let bytes=0;
 for(const file of bundle.files){
  if(typeof file.path!=='string'||typeof file.data!=='string'||!file.path||file.path.length>1024||file.path.includes('\\')||file.path.split('/').some(part=>!part||part==='.'||part==='..'||/[\x00-\x1f:]/.test(part)||/[. ]$/.test(part)||/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)||excluded.has(part)))throw Error('扩展包包含不支持的文件路径');
  const key=file.path.toLowerCase();if(seen.has(key))throw Error('扩展包包含重名文件');seen.add(key);
  if(!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(file.data))throw Error('扩展包文件编码无效');
  bytes+=Buffer.byteLength(file.data,'base64');if(bytes>32*1024*1024)throw Error('扩展包源文件超过 32 MB，请排除依赖和构建缓存');
 }
 if(bundle.entry!=='.'&&(!seen.has(String(bundle.entry).toLowerCase())||!/\.[cm]?[jt]s$/.test(bundle.entry)))throw Error('扩展包入口必须是已有的 JavaScript 或 TypeScript 文件');
 return bundle;
}
export async function capturePackageBundle(path){
 const base=resolve(path),info=await lstat(base);if(info.isSymbolicLink())throw Error('扩展包来源不能是符号链接');
 const files=[];let bytes=0;
 async function visit(file,name){
  const stat=await lstat(file);if(stat.isSymbolicLink())throw Error('扩展包包含符号链接，请导入源文件');
  if(stat.isDirectory()){for(const child of (await readdir(file)).sort())if(!excluded.has(child))await visit(resolve(file,child),name?name+'/'+child:child);}
  else if(stat.isFile()){bytes+=stat.size;if(bytes>32*1024*1024||files.length>=4096)throw Error('扩展包源文件过大，请排除依赖和构建缓存');files.push({path:name,data:(await readFile(file)).toString('base64')});}
 }
 await visit(base,info.isDirectory()?'':basename(base));return validatePackageBundle({entry:info.isDirectory()?'.':basename(base),files});
}
export async function materializePackageBundle(directory,bundle){
 validatePackageBundle(bundle);await mkdir(directory,{recursive:true});
 const base=await realpath(directory);if(base!==resolve(directory))throw Error('扩展包目录不能是符号链接');
 for(const file of bundle.files){
  const target=resolve(base,file.path),inside=relative(base,target);if(inside.startsWith('..')||isAbsolute(inside))throw Error('扩展包路径无效');
  await mkdir(dirname(target),{recursive:true});if(await realpath(dirname(target))!==dirname(target))throw Error('扩展包目录不能包含链接');
  await writeFile(target,Buffer.from(file.data,'base64'),{flag:'wx',mode:0o600});
 }
 return resolve(base,bundle.entry);
}
