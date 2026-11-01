import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { inspectStorage, migrateStorage, migrateCloudStorage, backupStorage } from '../storage-migration.js';
import { migrateSqliteStorage } from '../sqlite-migration.js';
import { cleanupStorage } from '../storage-cleanup.mjs';
import {importCapability,capabilityCache} from '../capability-artifacts.mjs';
import {prepareBuiltinCapability} from '../builtin-capabilities.mjs';
const runtime=createRequire(import.meta.url)('../../runtime-home.cjs');
export async function storageCommand(args:string[]){
  const {values,positionals}=parseArgs({args,allowPositionals:true,options:{home:{type:'string'},from:{type:'string'},destination:{type:'string'},'dry-run':{type:'boolean'},json:{type:'boolean'},cloud:{type:'boolean'}}});
  const command=positionals[0]||'inspect',root=resolve(values.home||(values.cloud?process.env.DATA_DIR:undefined)||runtime.layout().home);
  if(positionals.length>1||!['inspect','prepare','migrate','backup','gc'].includes(command))throw Error('用法：zelos storage inspect | prepare | migrate | backup | gc [--home <目录>] [--from <能力清单>] [--dry-run] [--destination <新目录>]');
  const options={dryRun:values['dry-run'],onProgress:(value:any)=>process.stderr.write(JSON.stringify(value)+'\n')};
  if(command==='prepare'){
    if(values.cloud||values['dry-run']||values.destination)throw Error('prepare 支持 --home 和 --from 参数');
    const cache=capabilityCache(root);
    if(values.from)await importCapability(resolve(values.from),cache,undefined,options.onProgress);
    const directory=await prepareBuiltinCapability('legacy-storage',{cache,progress:options.onProgress});
    process.stdout.write(JSON.stringify({status:'ready',home:root,runtime:directory,source:directory?'capability':'installed-dependency'},null,2)+'\n');return 0;
  }
  if(values.from)throw Error('--from 请与 storage prepare 一起使用');
  if(values.cloud&&!process.env.DATABASE_URL)throw Error('--cloud 需要部署环境中的 DATABASE_URL');
  if(command==='backup'&&!values.destination)throw Error('backup 需要 --destination <新目录>');
  const value=command==='gc'?await cleanupStorage(root,{dryRun:values['dry-run']}):command==='backup'?await backupStorage(root,values.destination!,options.onProgress):command==='inspect'?await inspectStorage(root):values.cloud?await migrateCloudStorage(root,{...options,databaseUrl:process.env.DATABASE_URL!,secret:process.env.ENCRYPTION_KEY?Buffer.from(process.env.ENCRYPTION_KEY,'base64'):undefined}):await migrateSqliteStorage(root,options);
  process.stdout.write(JSON.stringify(value,null,2)+'\n');return 0;
}
