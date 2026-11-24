import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { inspectStorage } from '../storage-inventory.mjs';
const runtime=createRequire(import.meta.url)('../../runtime-home.cjs');
export async function storageCommand(args:string[]){
  const {values,positionals}=parseArgs({args,allowPositionals:true,options:{account:{type:'string'},home:{type:'string'},from:{type:'string'},destination:{type:'string'},'root-id':{type:'string'},copy:{type:'boolean'},'dry-run':{type:'boolean'},online:{type:'boolean'},json:{type:'boolean'},cloud:{type:'boolean'},'max-entries':{type:'string'},'max-depth':{type:'string'},'timeout-ms':{type:'string'},kind:{type:'string'}}});
  const command=positionals[0]||'inspect',root=resolve(values.home||(values.cloud?process.env.DATA_DIR:undefined)||process.env.ZELOS_HOME||process.env.ZELOS_USER_DATA||runtime.defaultHome());
  if(positionals.length>1||!['inspect','status','prepare','migrate','backup','gc','relocate','relocate-home','relocate-control','consolidate','forget'].includes(command))throw Error('用法：zelos storage inspect | status | prepare | migrate | backup | gc | relocate | relocate-home | relocate-control | consolidate | forget [--home <目录>] [--from <源目录或能力清单>] [--dry-run] [--online] [--destination <新目录>]');
  if(values.copy&&!['relocate','relocate-home','relocate-control'].includes(command)||values['root-id']&&command!=='forget')throw Error('--copy 用于 relocate / relocate-home / relocate-control；--root-id 用于 forget');
  if(values.account!==undefined){
    if(command!=='status'||!values.account||values.from||values.destination||values.online||values.kind||values['max-entries']||values['max-depth']||values['timeout-ms']||values['dry-run'])throw Error('--account <账号ID> 用于 storage status，复用服务账号状态投影');
    if(values.cloud&&!values.home&&!process.env.DATA_DIR)throw Error('--cloud 请提供 --home 或 DATA_DIR');
    const {accountStorageStatus}=await import('../storage-account-status.mjs');
    process.stdout.write(JSON.stringify(await accountStorageStatus(root,values.account),null,2)+'\n');return 0;
  }
  if(values.online && command!=='gc')throw Error('--online 请与 storage gc 一起使用');
  const options={copy:values.copy,dryRun:values['dry-run'],onProgress:(value:any)=>process.stderr.write(JSON.stringify(value)+'\n')};
  if(command==='relocate-control'){
    if(!values.from||!values.destination||values.cloud||values.kind||values['max-entries']||values['max-depth']||values['timeout-ms'])throw Error('relocate-control 使用 --from <协调目录> --destination <新目录>，可选 --copy 与 --dry-run');
    const {relocateStorageControl}=await import('../storage-control-migration.mjs');process.stdout.write(JSON.stringify(await relocateStorageControl(values.from,values.destination,options),null,2)+'\n');return 0;
  }
  if(command==='relocate-home'){
    if(!values.destination||values.from||values.cloud||values.kind||values['max-entries']||values['max-depth']||values['timeout-ms'])throw Error('relocate-home 使用 --home <原AgentHome> --destination <新目录>，可选 --copy 与 --dry-run');
    const {relocateAgentHome}=await import('../storage-home-migration.mjs');process.stdout.write(JSON.stringify(await relocateAgentHome(root,values.destination,options),null,2)+'\n');return 0;
  }
  if(command==='forget'){
    if(!values['root-id']||values.from||values.destination||values.cloud||values.kind||values['max-entries']||values['max-depth']||values['timeout-ms'])throw Error('forget 需要 --root-id，可选 --home 与 --dry-run');
    const {forgetStorageRoot}=await import('../storage-root-removal.mjs');process.stdout.write(JSON.stringify(await forgetStorageRoot(root,values['root-id'],options),null,2)+'\n');return 0;
  }
  if(command==='relocate'||command==='consolidate'){
    if(!values.from||command==='relocate'&&!values.destination||command==='consolidate'&&values.destination||values.cloud||values.kind||values['max-entries']||values['max-depth']||values['timeout-ms'])throw Error('relocate 需要 --from 和 --destination；consolidate 使用 --from 指定共同父目录；两者支持 --home 与 --dry-run');
    const {relocateStorageRoot,consolidateStorageRoots}=await import('../storage-root-migration.mjs');
    const report=command==='relocate'?await relocateStorageRoot(root,values.from,values.destination!,{...options,copy:values.copy}):await consolidateStorageRoots(root,values.from,options);
    process.stdout.write(JSON.stringify(report,null,2)+'\n');return 0;
  }
  if(command==='status'||command==='gc'&&values.online){
    if(values.from||values.destination||values.kind||values['max-depth'])throw Error('status 与在线 gc 支持 --home、--cloud、--max-entries、--timeout-ms、--dry-run');
    if(values.cloud&&!values.home&&!process.env.DATA_DIR)throw Error('--cloud 请提供 --home 或 DATA_DIR');
    const {inspectStorageControl}=await import('../storage-control.mjs');
    const report=await inspectStorageControl(root,{collect:command==='gc',dryRun:command==='status'||values['dry-run']===true,
      ...(values['max-entries']!==undefined?{maxEntries:Number(values['max-entries'])}:{}),
      ...(values['timeout-ms']!==undefined?{maxDurationMs:Number(values['timeout-ms'])}:{}),
    });
    process.stdout.write(JSON.stringify(report,null,2)+'\n');return 0;
  }
  if(command==='inspect'){
    if(values.from||values.destination)throw Error('inspect 支持 --home、--cloud、--kind、--max-entries、--max-depth、--timeout-ms');
    if(values.cloud&&!values.home&&!process.env.DATA_DIR)throw Error('inspect --cloud 请提供 --home 或 DATA_DIR');
    const report=await inspectStorage(root,{
      ...(values['max-entries']!==undefined?{maxEntries:Number(values['max-entries'])}:{}),
      ...(values['max-depth']!==undefined?{maxDepth:Number(values['max-depth'])}:{}),
      ...(values['timeout-ms']!==undefined?{timeoutMs:Number(values['timeout-ms'])}:{}),
      ...(values.kind!==undefined?{kind:values.kind}:{}),
    });
    if(!['error','missing'].includes(report.status)){
      const {inspectStorageControl}=await import('../storage-control.mjs');
      const control=await inspectStorageControl(root);
      Object.assign(report,{governance:{status:control.status,measurement:'persisted-ledger-and-current-volume',
        roots:control.roots.map((item:any)=>({id:item.id,status:item.status||'ready',pressure:item.pressure,metrics:item.metrics,activeOperations:item.activeOperations,reservedBytes:item.reservedBytes,activeLeases:item.activeLeases,persistentReferences:item.persistentReferences,eligibleLogicalBytes:item.eligibleLogicalBytes})),errors:control.errors}});
    }
    process.stdout.write(JSON.stringify(report,null,2)+'\n');return ['error','missing'].includes(report.status)?2:0;
  }
  if(values.kind!==undefined||values['max-entries']!==undefined||values['max-depth']!==undefined||values['timeout-ms']!==undefined)throw Error('扫描参数请与 storage inspect 一起使用');
  if(command==='prepare'){
    const {importCapability,capabilityCache}=await import('../capability-artifacts.mjs');
    const {prepareBuiltinCapability}=await import('../builtin-capabilities.mjs');
    if(values.cloud||values['dry-run']||values.destination)throw Error('prepare 支持 --home 和 --from 参数');
    const cache=capabilityCache(root);
    if(values.from)await importCapability(resolve(values.from),cache,undefined,options.onProgress);
    const directory=await prepareBuiltinCapability('legacy-storage',{cache,progress:options.onProgress});
    process.stdout.write(JSON.stringify({status:'ready',home:root,runtime:directory,source:directory?'capability':'installed-dependency'},null,2)+'\n');return 0;
  }
  if(values.from)throw Error('--from 请与 storage prepare 一起使用');
  if(values.cloud&&!process.env.DATABASE_URL)throw Error('--cloud 需要部署环境中的 DATABASE_URL');
  if(command==='backup'&&!values.destination)throw Error('backup 需要 --destination <新目录>');
  const value=command==='gc'?await (await import('../storage-cleanup.mjs')).cleanupStorage(root,{dryRun:values['dry-run']}):command==='backup'?await (await import('../storage-migration.js')).backupStorage(root,values.destination!,options.onProgress):values.cloud?await (await import('../storage-migration.js')).migrateCloudStorage(root,{...options,databaseUrl:process.env.DATABASE_URL!,secret:process.env.ENCRYPTION_KEY?Buffer.from(process.env.ENCRYPTION_KEY,'base64'):undefined}):await (await import('../sqlite-migration.js')).migrateSqliteStorage(root,options);
  process.stdout.write(JSON.stringify(value,null,2)+'\n');return 0;
}
