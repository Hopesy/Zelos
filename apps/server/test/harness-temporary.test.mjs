import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,mkdir,writeFile,access,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';import {spawn} from 'node:child_process';
import {sweepPrivateTemporary} from '../dist/private-temporary.js';
test('legacy PID-only temporary markers retain files until producer-tree ownership is established',async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-temp-test-')),child=spawn(process.execPath,['-e',''],{windowsHide:true,stdio:'ignore'}),pid=child.pid;await new Promise(done=>child.on('exit',done));
 try{for(const [name,owner]of [['zelos-plugin-wire-abandoned',pid],['zelos-enterprise-abandoned',pid],['zelos-plugin-wire-active',process.pid],['zelos-plugin-wire-unknown',undefined],['other-abandoned',pid]]){const path=join(root,name);await mkdir(path);await writeFile(join(path,'private.txt'),'fixture-private-data');if(owner)await writeFile(join(path,'.zelos-owner.json'),JSON.stringify({format:'zelos-private-temporary-v1',pid:owner}));}
  assert.equal(await sweepPrivateTemporary(root),0);for(const name of ['zelos-plugin-wire-abandoned','zelos-enterprise-abandoned','zelos-plugin-wire-active','zelos-plugin-wire-unknown','other-abandoned'])await access(join(root,name,'private.txt'));assert.equal(await sweepPrivateTemporary(root),0);
 }finally{await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});
