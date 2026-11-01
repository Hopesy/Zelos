import test from 'node:test';import assert from 'node:assert/strict';
import {authorizePresentationFile} from '../dist/presentation-files.js';
test('file views share the delivery tool policy for owner, artifact kind and verified child tasks',async()=>{
 const task={id:'parent',owner_id:'owner'},file={id:'file',task_id:'parent',kind:'artifact'};let childAllowed=false;
 const db={one:async(sql)=>sql.startsWith('SELECT *')?task:childAllowed?{id:'child'}:undefined};
 const files={get:async(owner,id)=>{assert.equal(owner,'owner');assert.equal(id,'file');return file;}};
 assert.equal((await authorizePresentationFile(db,files,task,'file')).id,'file');
 file.kind='input';await assert.rejects(authorizePresentationFile(db,files,task,'file'),/已校验版本/);
 file.kind='artifact';file.task_id='unrelated';await assert.rejects(authorizePresentationFile(db,files,task,'file'),/已校验版本/);
 file.task_id='child';childAllowed=true;assert.equal((await authorizePresentationFile(db,files,task,'file')).task_id,'child');
 await assert.rejects(authorizePresentationFile(db,{get:async()=>{throw Error('owner access denied');}},task,'file'),/access denied/);
});
