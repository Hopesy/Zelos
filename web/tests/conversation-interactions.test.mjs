import './helpers/vue-dom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const {createApp,h,reactive,nextTick,ref,provide}=await import('vue');
const {createPinia}=await import('pinia');
const {createRouter,createMemoryHistory}=await import('vue-router');
const {useZelos}=await import('../src/stores/zelos.ts');
const {useArtifacts}=await import('../src/stores/artifacts.ts');
const {default:Composer}=await import('../src/components/Composer.vue');
const {default:Textarea}=await import('../src/components/ui/textarea/Textarea.vue');
const {default:ConversationMessage}=await import('../src/components/ConversationMessage.vue');
const {default:ArtifactPanel}=await import('../src/components/artifacts/ArtifactPanel.vue');
const {toolApprovalContext}=await import('../src/lib/tool-approval.ts');
const settle=async()=>{await nextTick();await new Promise(resolve=>setTimeout(resolve,0));await nextTick();};
let children=[],requests=[],fetchFailure=false;
globalThis.fetch=async(url,options={})=>{
  requests.push([String(url),options.method||'GET']);
  if(String(url).endsWith('/subtasks')) { if(fetchFailure)throw Error('offline');return Response.json(children); }
  if(String(url).endsWith('/extension-editor')) return Response.json({edits:[]});
  if(String(url).endsWith('/mcp'))return Response.json([]);
  return Response.json({});
};
async function mount(component,props,context={}) {
  const pinia=createPinia(),router=createRouter({history:createMemoryHistory(),routes:[{path:'/:path(.*)',component:{render:()=>null}}]});
  const zelos=useZelos(pinia);zelos.authenticated=true;zelos.user={id:'test-user'};zelos.modelConfig.configured=true;zelos.modelConfig.model='test';zelos.modelConfig.modelIds=['test'];
  const app=createApp({setup(){if(context.provide)context.provide();return()=>h(component,props);}});
  const errors=[];app.config.errorHandler=error=>{errors.push(error);console.error(error.stack);};
  app.use(pinia).use(router);app.component('Textarea',Textarea);
  for(const name of ['Icon','BrandMark','Button','Input'])app.component(name,{inheritAttrs:false,setup(_,{slots}){return()=>h('span',slots.default?.());}});
  const host=document.createElement('div');document.body.append(host);app.mount(host);await settle();
  return {host,zelos,pinia,unmount(){app.unmount();host.remove();assert.deepEqual(errors,[]);}};
}
function fill(host,text){const input=host.querySelector('textarea');input.value=text;input.dispatchEvent(new Event('input',{bubbles:true}));return input;}

test('composer click and Enter agree; failures restore drafts, IME and double clicks do not submit twice',async()=>{
  const submissions=[],stops=[];let acknowledge;
  const props=reactive({embedded:true,taskId:'test-task',running:true,acceptsInput:true,onStop:()=>stops.push(1),onSubmit:(...args)=>{submissions.push(args);acknowledge=args[2];}});
  const view=await mount(Composer,props);
  try {
    const button=()=>view.host.querySelector('.send-button');
    assert.equal(button().getAttribute('aria-label'),'暂停执行');
    const input=fill(view.host,'检查新图纸');await settle();
    assert.equal(button().getAttribute('aria-label'),'发送补充');
    input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));await settle();assert.equal(submissions.length,0);
    input.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));await settle();
    button().click();button().click();await settle();
    assert.equal(submissions.length,1);assert.equal(submissions[0][0],'检查新图纸');assert.equal(stops.length,0);assert.equal(button().disabled,true);
    acknowledge(false);await settle();assert.equal(input.value,'检查新图纸');assert.equal(button().disabled,false);
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',altKey:true,bubbles:true,cancelable:true}));await settle();
    assert.equal(submissions.length,2);assert.equal(submissions[1][3].inputMode,'followUp');
    acknowledge(true);await settle();assert.equal(input.value,'');assert.equal(button().getAttribute('aria-label'),'暂停执行');
    button().click();await settle();assert.equal(stops.length,1);
    props.stopping=true;await settle();assert.equal(button().disabled,true);
    props.stopping=false;props.running=false;await settle();assert.equal(button().disabled,true);
    fill(view.host,'同一事件内输入后立即发送').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await settle();
    assert.equal(submissions.at(-1)[0],'同一事件内输入后立即发送');acknowledge(true);await settle();
  } finally {view.unmount();}
});

test('late submission callbacks do not clear a new conversation draft',async()=>{
  let done;
  const props=reactive({embedded:true,taskId:'old',onSubmit:(_text,_files,callback)=>done=callback});
  const view=await mount(Composer,props);
  try {
    fill(view.host,'旧会话提交');await settle();view.host.querySelector('.send-button').click();await settle();
    props.taskId='new';await settle();fill(view.host,'新会话草稿');await settle();done(true);await settle();
    assert.equal(view.host.querySelector('textarea').value,'新会话草稿');assert.equal(view.host.querySelector('.send-button').disabled,false);
  } finally {view.unmount();}
});

test('concise replies collapse all process by default, keep permissions visible and preserve failure details',async()=>{
  const frame={id:'frame',runId:'run',startedAt:1,role:'assistant',final:true,blocks:[{index:0,type:'text',text:'一大段过程说明'},{index:1,type:'toolCall',id:'failed',name:'read'},{index:2,type:'toolCall',id:'permission',name:'write'}]};
  const tools=new Map([['run:failed',{id:'run:failed',runId:'run',name:'read',label:'读取文件',done:{error:true,output:{text:'文件不存在'}}}],['run:permission',{id:'run:permission',runId:'run',name:'write',label:'写入文件',awaitingApproval:true,approval:{id:'q',title:'需要授权',kind:'permission',options:[]}}]]);
  const props=reactive({message:{id:'reply',role:'assistant',content:''},parts:[{message:{id:'frame',role:'assistant',content:''},frame,persisted:false,time:1}],frame,tools,running:true,timing:{startedAt:1,status:'running'}});
  const view=await mount(ConversationMessage,props,{provide(){provide(toolApprovalContext,{taskId:ref('test'),readOnly:ref(false),answered(){}});}});
  try {
    assert.equal(view.host.querySelector('.reply-process').open,false);
    assert.equal(view.host.querySelectorAll('.process-attention .tool-record').length,1);
    assert.equal(view.host.querySelector('.process-attention .tool-record.failed'),null);
    assert.ok(view.host.querySelector('.reply-process .tool-record.failed'));
    view.host.querySelector('.process-display-toggle').click();await settle();assert.equal(view.host.querySelector('.reply-process').open,true);
    view.host.querySelector('.process-display-toggle').click();await settle();assert.equal(view.host.querySelector('.reply-process').open,false);
    props.running=false;props.timing.status='cancelled';await settle();assert.equal(view.host.querySelector('.reply-process').open,false);
  } finally {view.unmount();}
});

test('subtask sidebar restores current batch, retains history, refreshes progress and respects manual collapse',async()=>{
  requests=[];fetchFailure=false;children=[{id:'old',title:'历史任务',status:'cancelled',parent_tool_call_id:'previous'},{id:'a',title:'图纸 A',status:'running',parent_tool_call_id:'batch',tools:7},{id:'b',title:'图纸 B',status:'queued',parent_tool_call_id:'batch'}];
  const props=reactive({taskId:'sidebar',hasSubtasks:true,running:true,subtaskRevision:'1'});
  const view=await mount(ArtifactPanel,props),store=useArtifacts(view.pinia),state=store.session('sidebar');
  try {
    assert.equal(view.host.querySelectorAll('.subtask-batch article').length,2);
    assert.equal(view.host.querySelector('.subtasks-history').open,false);
    assert.match(view.host.querySelector('.subtasks-summary').textContent,/0 \/ 2/);
    state.open=true;state.section='subtasks';await settle();
    view.host.querySelector('[aria-label="收起侧边栏"]').click();await settle();
    assert.equal(state.open,false);
    children[0].status='cancelled';children[1].status='completed';children[2].status='waiting';children[2].question={id:'q',title:'确认图号',options:[]};props.subtaskRevision='2';await settle();
    assert.equal(state.open,false,'refresh must not force the sidebar back open');
    assert.match(view.host.querySelector('.subtasks-summary').textContent,/1 \/ 2/);
    assert.ok(view.host.querySelector('.needs-answer'));
    fetchFailure=true;props.subtaskRevision='3';await settle();assert.equal(view.host.querySelectorAll('.subtask-batch article').length,2);assert.match(view.host.textContent,/进度暂未更新/);
    fetchFailure=false;props.subtaskRevision='4';await settle();assert.doesNotMatch(view.host.textContent,/进度暂未更新/);
  } finally {view.unmount();}
});
