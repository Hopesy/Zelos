import {readFileSync,lstatSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
const read=path=>{try{const s=lstatSync(path);if(!s.isFile()||s.isSymbolicLink())throw Error('迁移记录类型无效');return JSON.parse(readFileSync(path,'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}};
/** Checked before opening, after BEGIN IMMEDIATE, and on existing root handles. */
export function assertStorageMigrationAvailable(directory,migrationId){
 for(let path=resolve(directory);;path=dirname(path)){
  const freeze=read(path+'.zelos-control-freeze.json');if(freeze&&freeze.id!==migrationId){const record=read(freeze.journal);if(!record||record.id!==freeze.id||record.status!=='completed')throw Object.assign(Error('协调账本等待整根迁移完成'),{code:'STORAGE_CONTROL_MOVING'});}

  for(const kind of ['home','control']){
   const journal=path+`.zelos-${kind}-move.json`,guard=read(path+`.zelos-${kind}-target.json`),own=read(journal),record=own||read(guard?.journal||journal);
   if(!own&&guard&&(!record||record.id!==guard.id||resolve(record.destination)!==path))throw Error('迁移目标标记待核对');
   if(record&&record.id!==migrationId&&(record.status!=='completed'||resolve(record.destination)!==path))throw Object.assign(Error('存储迁移待恢复；目标 '+record.destination),{code:kind==='home'?'STORAGE_HOME_MOVING':'STORAGE_CONTROL_MOVING'});
  }
  if(dirname(path)===path)break;
 }
}
