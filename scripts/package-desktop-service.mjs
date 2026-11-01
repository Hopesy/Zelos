import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {copyInstalledDependencies} from './cli-dependencies.mjs';
import {readDependencyLock,lockedPackage} from './workspace-lock.mjs';
import {detachedDesktopPackages} from './prepare-document-capabilities.mjs';

/** Package the frozen base closure directly, without deploying business runtimes. */
export async function packageDesktopDependencies(source,service){
  await mkdir(service,{recursive:true});
  const manifest=JSON.parse(await readFile(join(source,'package.json'),'utf8'));
  const dependencies=Object.fromEntries(Object.entries(manifest.dependencies).filter(([name])=>!detachedDesktopPackages.includes(name)));
  const packages=await copyInstalledDependencies(source,service,Object.keys(dependencies),detachedDesktopPackages);
  const sourceLock=await readDependencyLock(source),lockedPackages={'':{name:manifest.name,version:manifest.version,dependencies}};
  for(const item of packages){const entry=lockedPackage(sourceLock,item.name,item.version);lockedPackages[item.path]={version:item.version,...(entry.integrity?{integrity:entry.integrity}:{})};}
  await writeFile(join(service,'package.json'),JSON.stringify({name:manifest.name,version:manifest.version,private:true,type:'module',dependencies},null,2)+'\n');
  await writeFile(join(service,'package-lock.json'),JSON.stringify({name:manifest.name,version:manifest.version,lockfileVersion:3,requires:true,packages:lockedPackages},null,2)+'\n');
  return packages;
}
