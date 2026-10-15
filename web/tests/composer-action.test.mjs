import test from 'node:test';
import assert from 'node:assert/strict';
import {composerAction, isComposingKey, isCoordinatingParent} from '../src/lib/composer-action.ts';
test('a waiting project coordinator accepts user input without treating agent questions as user authorization',()=>{
  const task={status:'waiting',coordination_id:'project-run',agent_state:{phase:'coordinating'}};
  for(const status of ['waiting','queued']) {
    assert.equal(isCoordinatingParent({...task,status}),true);
    assert.equal(composerAction({running:true,acceptsInput:isCoordinatingParent({...task,status}),text:'补充要求',canSend:true}).kind,'send');
  }
  assert.equal(isCoordinatingParent({...task,parent_task_id:'parent'}),false);
  assert.equal(isCoordinatingParent({...task,agent_state:{phase:'coordinating',question:{kind:'permission'}}}),false);
  for(const status of ['cancelled','completed','failed']) assert.equal(isCoordinatingParent({...task,status}),false);
  assert.equal(isCoordinatingParent({...task,coordination_id:null}),false);
});
test('one primary button follows the draft and cannot change send into stop during validation',()=>{
  const running={running:true,acceptsInput:true,canSend:true};
  assert.equal(composerAction({...running,text:''}).kind,'stop');
  assert.equal(composerAction({...running,text:'补充要求'}).kind,'send');
  for(const blocked of [{canSend:false},{resourceLoading:true},{submitting:true}]) {
    const action=composerAction({...running,text:'补充要求',...blocked});
    assert.equal(action.kind,'send');assert.equal(action.disabled,true);
  }
  assert.equal(composerAction({...running,text:'',submitting:true}).kind,'send','clearing an in-flight submission does not expose a clickable stop button');
  assert.deepEqual(composerAction({...running,text:'',stopping:true}),{kind:'stop',label:'正在暂停',disabled:true});
  assert.equal(composerAction({...running,text:'草稿',acceptsInput:false}).kind,'stop','waiting for authorization still allows stopping');
  assert.equal(composerAction({text:' ',canSend:false}).disabled,true);
});
test('Chinese IME confirmation is never a submit key',()=>{
  assert.equal(isComposingKey({isComposing:true}),true);
  assert.equal(isComposingKey({keyCode:229}),true);
  assert.equal(isComposingKey({isComposing:false},true),true);
  assert.equal(isComposingKey({keyCode:13}),false);
});
