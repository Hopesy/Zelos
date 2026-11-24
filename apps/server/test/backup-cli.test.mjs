import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,mkdir,readFile,writeFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const exec=promisify(execFile),dist=fileURLToPath(new URL('../dist/',import.meta.url));
test('offline backup CLI restores into an empty home and preserves occupied targets',{timeout:90000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-backup-cli-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100}));
  const source=join(root,'source'),restored=join(root,'restored'),archive=join(root,'service.zelos');
  const run=async(data,script,...args)=>exec(process.execPath,[join(dist,script),...args],{
    windowsHide:true,maxBuffer:1024*1024,env:{...process.env,DATA_DIR:data,ZELOS_HOME:data,DATABASE_URL:'',ENCRYPTION_KEY:'',
      NODE_ENV:'test',PI_OFFLINE:'1',ZELOS_BACKUP_PASSPHRASE:'Backup-CLI-regression-2026'},
  });
  const initial=JSON.parse((await run(source,'service-accounts-cli.js','ensure','xdterminal-service','--out',join(root,'initial.json'))).stdout);
  await writeFile(join(source,'operator-note.txt'),'independent restore evidence');
  await run(source,'backup-cli.js','create',archive);
  assert.equal(JSON.parse((await run(source,'backup-cli.js','verify',archive)).stdout).valid,true);
  await mkdir(restored);
  const result=JSON.parse((await run(restored,'backup-cli.js','restore',archive)).stdout);
  assert.equal(result.accounts,1);
  assert.equal(await readFile(join(restored,'operator-note.txt'),'utf8'),'independent restore evidence');
  const identities=JSON.parse((await run(restored,'service-accounts-cli.js','list','xdterminal-service')).stdout).result;
  assert.equal(identities[0].owner_id,initial.result.owner_id);
  assert.ok(identities[0].credentials.every(credential=>credential.revoked));
  const occupied=join(root,'occupied');await mkdir(occupied);await writeFile(join(occupied,'keep.txt'),'keep');
  await assert.rejects(run(occupied,'backup-cli.js','restore',archive),/恢复目标必须/);
  assert.deepEqual(await readdir(occupied),['keep.txt']);
  assert.equal(await readFile(join(occupied,'keep.txt'),'utf8'),'keep');
});
