import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { inspectStorage, migrateStorage, migrateCloudStorage, backupStorage } from '../storage-migration.js';
import { migrateSqliteStorage } from '../sqlite-migration.js';
import { cleanupStorage } from '../storage-cleanup.mjs';
const runtime=createRequire(import.meta.url)('../../runtime-home.cjs');
export async function storageCommand(args:string[]){
  const {values,positionals}=parseArgs({args,allowPositionals:true,options:{home:{type:'string'},destination:{type:'string'},'dry-run':{type:'boolean'},json:{type:'boolean'},cloud:{type:'boolean'}}});
  const command=positionals[0]||'inspect',root=resolve(values.home||(values.cloud?process.env.DATA_DIR:undefined)||runtime.layout().home);
  if(positionals.length>1||!['inspect','migrate','backup','gc'].includes(command))throw Error('用法：zelos storage inspect | migrate | backup | gc [--home <目录>] [--dry-run] [--destination <新目录>]');
  const options={dryRun:values['dry-run'],onProgress:(value:any)=>process.stderr.write(JSON.stringify(value)+'\n')};
  if(values.cloud&&!process.env.DATABASE_URL)throw Error('--cloud 需要部署环境中的 DATABASE_URL');
  if(command==='backup'&&!values.destination)throw Error('backup 需要 --destination <新目录>');
  const value=command==='gc'?await cleanupStorage(root,{dryRun:values['dry-run']}):command==='backup'?await backupStorage(root,values.destination!,options.onProgress):command==='inspect'?await inspectStorage(root):values.cloud?await migrateCloudStorage(root,{...options,databaseUrl:process.env.DATABASE_URL!,secret:process.env.ENCRYPTION_KEY?Buffer.from(process.env.ENCRYPTION_KEY,'base64'):undefined}):await migrateSqliteStorage(root,options);
  process.stdout.write(JSON.stringify(value,null,2)+'\n');return 0;
}
