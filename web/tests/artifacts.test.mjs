import test from 'node:test';
import assert from 'node:assert/strict';
import { freshArtifacts, addArtifact, openArtifact, openProject, applyArtifactEvent, latestArtifacts } from '../src/lib/artifact-state.ts';
import { createPinia, setActivePinia } from 'pinia';
import { useArtifacts } from '../src/stores/artifacts.ts';
import { previewRevision } from '../src/lib/preview-revision.ts';
import { responseArtifacts } from '../src/lib/response-artifacts.ts';
const file = (id, key = id, version = 1) => ({ id, name: 'index.ts', artifact_key: key, version, kind: 'artifact', size: 12, created: '2026-09-27' });
const final = (id,runId) => ({id,type:'message_frame',data:{runId,responsePhase:'final',blocks:[{index:0,type:'text',text:'Delivered'}]}});

test('completed child artifacts arrive live without replacing same-named files or changing the parent panel', () => {
  const state=freshArtifacts();state.runId='parent-run';state.open=true;state.section='subtasks';state.manualRun='parent-run';
  const children=['A','B'].map(id=>({...file(id,`child-${id}/result.json`),name:'result.json',task_id:`child-${id}`}));
  const events=children.map((artifact,index)=>({id:String(index+1),type:'subtask_artifacts',data:{taskId:artifact.task_id,files:[artifact]}}));
  for(const event of [...events,events[0]])applyArtifactEvent(state,event);
  assert.deepEqual(latestArtifacts(state.files).map(file=>file.id),['A','B']);
  assert.equal(state.open,true);assert.equal(state.section,'subtasks');assert.equal(state.active,'');assert.deepEqual(state.tabs,[]);
  const replies=responseArtifacts([{id:'reply',message:{role:'assistant'},runIds:['parent-run']}],[{id:'0',type:'execution',data:{runId:'parent-run'}},...events],state.files);
  assert.deepEqual(replies.get('reply').files,[],'a child delivery is not a new final delivery by the parent');
  const replay=freshArtifacts();for(const event of events)applyArtifactEvent(replay,event,false);
  assert.equal(replay.files.length,2);assert.equal(replay.open,false);
  setActivePinia(createPinia());const store=useArtifacts();
  store.hydrate('parent',[children[1]],events,'parent-run');
  assert.deepEqual(store.session('parent').files.map(file=>file.id),['B'],'history must not resurrect a deleted child artifact');
});

test('a failed delivery recheck withdraws only that child selection without changing the chosen panel',()=>{
  const state=freshArtifacts();state.open=true;state.section='subtasks';
  const a={...file('a'),task_id:'A'},b={...file('b'),task_id:'B'};
  addArtifact(state,a);addArtifact(state,b);openArtifact(state,a);state.section='subtasks';
  applyArtifactEvent(state,{id:'clear',type:'subtask_artifacts',data:{taskId:'A',replace:true,files:[]}});
  assert.deepEqual(state.files.map(file=>file.id),['b']);assert.equal(state.tabs.length,0);
  assert.equal(state.open,true);assert.equal(state.section,'subtasks');
  applyArtifactEvent(state,{id:'verified',type:'subtask_artifacts',data:{taskId:'A',replace:true,files:[{...a,id:'new',version:2}]}});
  assert.deepEqual(state.files.map(file=>file.id),['b','new']);assert.equal(state.active,'');
  setActivePinia(createPinia());const store=useArtifacts();store.hydrate('project',[b],[{id:'old',type:'subtask_artifacts',data:{taskId:'A',replace:true,files:[a]}}]);
  assert.deepEqual(store.session('project').files.map(file=>file.id),['b']);
});

test('panel toggle opens the overview without selecting a file and returns to it after the last tab closes', () => {
  setActivePinia(createPinia()); const store = useArtifacts(), state = store.session('overview');
  addArtifact(state, file('one'));
  store.toggle('overview');
  assert.equal(state.open, true); assert.equal(state.active, ''); assert.equal(state.tabs.length, 0);
  store.open('overview', state.files[0]); store.close('overview', state.active);
  assert.equal(state.open, true); assert.equal(state.active, ''); assert.equal(state.files.length, 1);
  store.toggle('overview'); assert.equal(state.open, false);
  store.toggle('overview'); assert.equal(state.open, true); assert.equal(state.tabs.length, 0);
});

test('panel toggle restores the selected historical preview and protects a manual collapse from deliveries', () => {
  setActivePinia(createPinia()); const store = useArtifacts(), state = store.session('restore');
  state.runId = 'r1';
  addArtifact(state, file('old', 'report', 1)); addArtifact(state, file('latest', 'report', 2));
  store.open('restore', state.files.find(f => f.id === 'old'));
  state.width = 510; state.pinned = true; state.mode = 'changes'; state.fullscreen = true;
  store.toggle('restore');
  assert.equal(state.open, false); assert.equal(state.fullscreen, false); assert.equal(state.manualRun, 'r1');
  store.event('restore', { id: 'delivery', type: 'artifact_present', data: { runId: 'r1', fileIds: ['latest'] } });
  assert.equal(state.open, false);
  store.toggle('restore');
  assert.equal(state.open, true); assert.equal(state.active, 'file:old'); assert.equal(state.tabs[0].followLatest, false);
  assert.equal(state.width, 510); assert.equal(state.pinned, true); assert.equal(state.mode, 'changes');
  assert.equal(store.session('unrelated').open, false);
});

test('website preview belongs to its answer and remains available with no HTML artifact', () => {
  const turns = [{id:'first',message:{role:'assistant'},runIds:['r1']},{id:'second',message:{role:'assistant'},runIds:['r2']}];
  const events = [{id:'1',type:'execution',data:{runId:'r1'}},{id:'2',type:'workspace_preview',data:{port:4173}},{id:'3',type:'execution',data:{runId:'r2'}}];
  const delivery = responseArtifacts(turns, [...events, events[1]], []);
  assert.equal(delivery.get('first').projectPreview, true);
  assert.equal(delivery.get('second').projectPreview, false);
  const legacy={id:'legacy',type:'workspace_preview',data:{port:4173}},unowned=responseArtifacts(turns,[legacy],[]);
  assert.equal([...unowned.values()].some(entry=>entry.projectPreview),false,'a preview without execution ownership cannot be assigned to an arbitrary reply');
  setActivePinia(createPinia());const store=useArtifacts();store.hydrate('legacy',[],[legacy]);
  assert.equal(store.session('legacy').projectAvailable,true,'an unowned legacy preview remains available in the task panel');
});

test('explicit website preview opens immediately, preserves collapse, and stays accessible after tab closure or replay', () => {
  setActivePinia(createPinia()); const store=useArtifacts(), state=store.session('website');
  const execution={id:'1',type:'execution',data:{runId:'r1'}}, preview={id:'2',type:'workspace_preview',data:{port:4173}};
  applyArtifactEvent(state,execution); applyArtifactEvent(state,preview);
  assert.equal(state.open,true);assert.equal(state.active,'project:workspace');assert.equal(state.projectAvailable,true);
  applyArtifactEvent(state,final('final','r1'));
  assert.equal(state.active,'project:workspace'); assert.equal(state.open,true); assert.equal(state.projectAvailable,true);
  const html={...file('html'),name:'index.html'};
  applyArtifactEvent(state,{id:'3',type:'artifact',data:html});
  applyArtifactEvent(state,{id:'4',type:'artifact_present',data:{fileIds:['html'],runId:'r1'}});
  assert.equal(state.active,'project:workspace','HTML source delivery must not replace the running website');
  store.collapse('website'); applyArtifactEvent(state,{...preview,id:'5'}); assert.equal(state.open,false);
  store.close('website','project:workspace'); assert.equal(state.projectAvailable,true);
  openProject(state); assert.equal(state.active,'project:workspace'); assert.equal(state.tabs.filter(t=>t.kind==='project').length,1);
  const replay=store.session('history'); store.hydrate('history',[],[execution,preview],'r1');
  assert.equal(replay.projectAvailable,true); assert.equal(replay.open,false);
  store.hydrate('history',[],[execution,preview],'r1'); assert.equal(replay.projectAvailable,true);
  assert.equal(previewRevision([preview]),'2');
  assert.equal(previewRevision([preview,{id:'stop',type:'tool_end',data:{name:'stop_preview'}}]),'stop');
});

test('each answer keeps its delivered versions across approval runs and duplicate event replay', () => {
  const turns=[{id:'first',message:{role:'assistant'},runIds:['r1','resume']},{id:'next',message:{role:'assistant'},runIds:['r2']}];
  const files=[file('v1','site',1),file('v2','site',2),file('v3','site',3)];
  const events=[{id:'a',type:'artifact',data:{id:'v1',runId:'r1'}},{id:'b',type:'artifact_present',data:{runId:'resume',fileIds:['v2']}},{id:'c',type:'file_change',data:{runId:'resume',change:{path:'index.html'}}},{id:'d',type:'artifact_present',data:{runId:'r2',fileIds:['v3']}}];
  const deliveries=responseArtifacts(turns,[...events,...events],files);
  assert.deepEqual(deliveries.get('first').files.map(f=>f.id),['v2']);
  assert.deepEqual(deliveries.get('next').files.map(f=>f.id),['v3']);
  assert.equal(deliveries.get('first').changes,1);
  assert.deepEqual(deliveries.get('first').workingFiles.map(f=>f.id),['v1']);
});

test('manually opened latest HTML follows every round, ignores old events, and survives reconnect', () => {
  setActivePinia(createPinia()); const store = useArtifacts(), state = store.session('live');
  openArtifact(state, file('v1', 'index.html', 1));
  state.manualRun = state.runId;
  applyArtifactEvent(state, {id:'1',type:'artifact',data:file('v2','index.html',2)});
  applyArtifactEvent(state, {id:'2',type:'execution',data:{runId:'next'}});
  applyArtifactEvent(state, {id:'3',type:'artifact',data:file('v3','index.html',3)});
  applyArtifactEvent(state, {id:'4',type:'artifact',data:file('v2','index.html',2)});
  assert.equal(state.active,'file:v3'); assert.equal(state.tabs.length,1);
  state.open = false;
  store.hydrate('live',[file('v4','index.html',4),file('v3','index.html',3)],[],'next');
  assert.equal(state.active,'file:v4'); assert.equal(state.open,false);
  store.diff('live',{id:'change',change:{path:'index.html',lines:[]}});
  addArtifact(state,file('v5','index.html',5));
  assert.equal(state.active,'diff:change'); assert.equal(state.tabs[0].fileId,'v5');
});

test('preview invalidation follows writes and command results but not token or read events', () => {
  const events=[{id:'1',type:'tool_end',data:{name:'bash'}},{id:'2',type:'usage',data:{}},{id:'3',type:'tool_end',data:{name:'read'}}];
  assert.equal(previewRevision(events),'1');
  events.push({id:'4',type:'file_change',data:{}}); assert.equal(previewRevision(events),'4');
});
test('same names in separate directories remain distinct; updates retain version history', () => {
  const state = freshArtifacts();
  [file('one', 'src', 1), file('two', 'test', 1), file('three', 'src', 2), file('three', 'src', 2)].forEach(f => addArtifact(state, f));
  assert.equal(state.files.length, 3); assert.deepEqual(latestArtifacts(state.files).map(f => f.id), ['three', 'two']);
});
test('explicit delivery waits for final output and opens once per run; replay and manual collapse never steal focus', () => {
  const state = freshArtifacts();
  applyArtifactEvent(state, { id: '1', type: 'execution', data: { runId: 'r1' } });
  applyArtifactEvent(state, { id: '2', type: 'artifact', data: file('one') }); assert.equal(state.open, false);
  const delivery = { id: '3', type: 'artifact_present', data: { runId: 'r1', fileIds: ['one'] } };
  applyArtifactEvent(state, delivery); assert.equal(state.open, false);
  applyArtifactEvent(state,final('final-r1','r1')); assert.equal(state.open, true); assert.equal(state.active, 'file:one');
  state.open = false; state.manualRun = 'r1'; applyArtifactEvent(state, delivery); applyArtifactEvent(state, { ...delivery, id: '4' }); assert.equal(state.open, false);
  applyArtifactEvent(state, { id: '5', type: 'execution', data: { runId: 'r2' } });
  applyArtifactEvent(state, { id: '6', type: 'artifact_present', data: { runId: 'r2', fileIds: ['one'] } }); assert.equal(state.open, false);
  applyArtifactEvent(state,{id:'completed-r2',type:'state',data:{status:'completed'}});assert.equal(state.open,true);
  const replay = freshArtifacts(); addArtifact(replay, file('one')); applyArtifactEvent(replay, delivery, false); assert.equal(replay.open, false);
});

test('delivery stays closed for commentary, foreign final messages and review files', () => {
  const state=freshArtifacts();
  applyArtifactEvent(state,{id:'run',type:'execution',data:{runId:'r'}});
  applyArtifactEvent(state,{id:'file',type:'artifact',data:{...file('review'),relative_path:'.zelos-review/check.png'}});
  applyArtifactEvent(state,{id:'present',type:'artifact_present',data:{runId:'r',fileIds:['review']}});
  applyArtifactEvent(state,{...final('commentary','r'),data:{...final('x','r').data,responsePhase:'commentary'}});
  assert.equal(state.deliveryReady,false);
  applyArtifactEvent(state,final('foreign','other'));assert.equal(state.deliveryReady,false);
  applyArtifactEvent(state,final('final','r'));assert.equal(state.deliveryReady,true);assert.equal(state.open,false);
});

test('working registrations are separate from delivery and changed file paths deduplicate', () => {
  const turns=[{id:'reply',message:{role:'assistant'},runIds:['r']}],files=[file('work'),file('delivered'),{...file('review'),relative_path:'.zelos-preview/check.png'}];
  const events=[...files.map(f=>({id:f.id,type:'artifact',data:{id:f.id,runId:'r'}})),
    ...['src/index.ts','src\\index.ts','.zelos-review/check.png'].map((path,index)=>({id:'change'+index,type:'file_change',data:{runId:'r',change:{path}}})),
    {id:'present',type:'artifact_present',data:{runId:'r',fileIds:['delivered','review']}}];
  const entry=responseArtifacts(turns,events,files).get('reply');
  assert.deepEqual(entry.workingFiles.map(f=>f.id),['work','delivered']);
  assert.deepEqual(entry.files.map(f=>f.id),['delivered']);assert.equal(entry.changes,1);
});
test('manual reading is protected before the first presentation; task tabs and account state are isolated', () => {
  setActivePinia(createPinia()); const store = useArtifacts();
  const one = store.session('task1'); one.runId = 'r1'; openArtifact(one, file('one'));
  applyArtifactEvent(one, { id: '1', type: 'artifact', data: file('two') });
  applyArtifactEvent(one, { id: '2', type: 'artifact_present', data: { runId: 'r1', fileIds: ['two'] } }); assert.equal(one.active, 'file:one');
  store.diff('task1', { id: 'diff-one', change: { path: 'index.ts', lines: [] } }); assert.equal(one.tabs.length, 2);
  assert.equal(store.session('task2').tabs.length, 0);
  store.close('task1', 'diff:diff-one'); assert.equal(one.active, 'file:one');
  store.reset('another-user'); assert.equal(store.session('task1').files.length, 0);
});
test('history reload does not resurrect deleted files or duplicate change entries', () => {
  setActivePinia(createPinia()); const store = useArtifacts();
  const events = [{ id: '1', type: 'artifact', data: file('deleted') }, { id: '2', type: 'file_change', data: { change: { path: 'index.ts', lines: [] } } }];
  store.hydrate('t', [file('kept')], events); store.hydrate('t', [file('kept')], events);
  assert.deepEqual(store.session('t').files.map(f => f.id), ['kept']); assert.equal(store.session('t').changes.length, 1);
});

test('automatic preview follows a new revision while manual historical reading and collapse remain stable', () => {
  const state = freshArtifacts(); state.runId = 'r1';
  openArtifact(state, file('one', 'report', 1), false);
  applyArtifactEvent(state, { id: '1', type: 'artifact', data: file('two', 'report', 2) });
  assert.equal(state.active, 'file:two'); assert.equal(state.tabs.length, 1);
  assert.equal(state.files.length, 2);
  openArtifact(state, file('one', 'report', 1));
  applyArtifactEvent(state, { id: '2', type: 'artifact', data: file('three', 'report', 3) });
  assert.equal(state.active, 'file:one');
  state.open = false;
  applyArtifactEvent(state, { id: '3', type: 'artifact', data: file('four', 'report', 4) });
  assert.equal(state.open, false); assert.equal(state.active, 'file:one');
});
