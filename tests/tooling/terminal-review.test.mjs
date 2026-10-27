import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const context=vm.createContext({TextEncoder,console});
vm.runInContext(readFileSync(new URL('../../skills/terminal-strip/assets/review-core.js',import.meta.url),'utf8'),context);
vm.runInContext(readFileSync(new URL('../../skills/terminal-strip/assets/review-xlsx.js',import.meta.url),'utf8'),context);
const C=context.TerminalReview;
const field=value=>({value,needs_review:false,review_reasons:[],evidence_ids:[]});
const row=id=>({row_id:id,sequence_index:1,row_bbox_norm:[.1,.1,.8,.2],terminal_no:field('001'),left_line:field('=X1:02'),right_line:field(null),jumper:field(null)});
const bundle={id:'bundle',documents:[{id:'a'.repeat(64),result:{terminal_strips:[{strip_id:'s1',rows:[row('r1'),row('r2')]}]}}]};
const doc=bundle.documents[0],strip=doc.result.terminal_strips[0];
test('manual state starts pending and edits invalidate coverage; undo retains audit',()=>{
 const state=C.initial(bundle);assert.equal(C.progress(state,bundle).confirmed,0);
 C.mutate(state,doc.id,'s1','r1',{status:'confirmed'},'confirmed');C.cover(state,doc.id,'s1',true);
 C.mutate(state,doc.id,'s1','r1',{fields:{left_line:'new'},status:'pending'},'edit');
 assert.equal(state.coverage[C.key(doc.id,'s1')],false);assert.equal(C.rows(state,doc,strip)[0].row.left_line.value,'new');
 C.undo(state);assert.equal(C.rows(state,doc,strip)[0].row.left_line.value,'=X1:02');assert.equal(state.coverage[C.key(doc.id,'s1')],true);
 assert.equal(strip.rows[0].left_line.value,'=X1:02');assert.equal(state.history.at(-1).action,'undo');
});
test('add/delete stable rows survive progress roundtrip and reject mismatched versions',()=>{
 const state=C.initial(bundle);C.mutate(state,doc.id,'s1','manual-1',{added:C.blankRow('manual-1',[.1,.2,.8,.3]),after_id:'r1',fields:{terminal_no:'new'}},'add');
 C.mutate(state,doc.id,'s1','r2',{deleted:true},'delete');
 const restored=C.validateState(bundle,JSON.parse(JSON.stringify(state)));
 assert.deepEqual(Array.from(C.rows(restored,doc,strip),r=>r.row.row_id),['r1','manual-1']);
 assert.equal(C.rows(restored,doc,strip)[1].row.terminal_no.value,'new');
 assert.throws(()=>C.validateState(bundle,{...state,bundle_id:'other'}),/版本/);
 const bad=JSON.parse(JSON.stringify(state));bad.edits[doc.id][C.key('s1','manual-1')].added.row_bbox_norm=[0,0,2,1];assert.throws(()=>C.validateState(bundle,bad),/坐标/);
 const incomplete=JSON.parse(JSON.stringify(state));incomplete.edits[doc.id][C.key('s1','manual-1')].status='confirmed';incomplete.edits[doc.id][C.key('s1','manual-1')].fields={};assert.throws(()=>C.validateState(bundle,incomplete),/端子号/);
});
test('progress cannot delete a row referenced by explicit connectivity',()=>{
 const connected=JSON.parse(JSON.stringify(bundle));connected.documents[0].result.connection_network={nodes:[{terminal_ref:{strip_id:'s1',row_id:'r1'}}]};
 const state=C.initial(connected);C.mutate(state,doc.id,'s1','r1',{deleted:true},'delete');assert.throws(()=>C.validateState(connected,state),/连接网络/);
});
