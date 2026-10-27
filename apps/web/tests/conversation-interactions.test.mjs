import {real} from './helpers/vue-dom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
for(const component of ['MessageBlocks.vue','ReasoningBlock.vue','ActivityLabel.vue','ResponseProgress.vue','WorkingFiles.vue','ArtifactOverview.vue','SubtaskActivity.vue'])real.add(component);
const {createApp,h,reactive,nextTick,ref,provide,computed}=await import('vue');
const {createPinia}=await import('pinia');
const {createRouter,createMemoryHistory}=await import('vue-router');
const {useZelos}=await import('../src/stores/zelos.ts');
const {useArtifacts}=await import('../src/stores/artifacts.ts');
const {default:Composer}=await import('../src/components/Composer.vue');
const {default:Textarea}=await import('../src/components/ui/textarea/Textarea.vue');
const {default:ConversationMessage}=await import('../src/components/ConversationMessage.vue');
const {default:ArtifactPanel}=await import('../src/components/artifacts/ArtifactPanel.vue');
const {default:ArtifactOverview}=await import('../src/components/artifacts/ArtifactOverview.vue');
const {freshArtifacts}=await import('../src/lib/artifact-state.ts');
const {default:WorkingFiles}=await import('../src/components/artifacts/WorkingFiles.vue');
const {default:ToolExecutionRow}=await import('../src/components/ToolExecutionRow.vue');
const {toolApprovalContext}=await import('../src/lib/tool-approval.ts');
const {replyFilesKey}=await import('../src/lib/reply-files.ts');
const {extensionDisplayKey,extensionDisplay}=await import('../src/lib/extension-presentation.ts');
const settle=async()=>{await nextTick();await new Promise(resolve=>setTimeout(resolve,0));await nextTick();};
let children=[],requests=[],fetchFailure=false,workspaceFile;
globalThis.fetch=async(url,options={})=>{
  requests.push([String(url),options.method||'GET']);
  if(String(url).endsWith('/subtasks')) { if(fetchFailure)throw Error('offline');return Response.json(children); }
  if(String(url).includes('/activity?')) return Response.json({events:children.flatMap(child=>child.activity?[child.activity]:[]),cursor:'1',hasMore:false});
  if(String(url).endsWith('/extension-editor')) return Response.json({edits:[]});
  if(String(url).endsWith('/mcp'))return Response.json([]);
  if(String(url).endsWith('/workspace-files'))return Response.json(workspaceFile||{});
  return Response.json({});
};
async function mount(component,props,context={}) {
  const pinia=createPinia(),router=createRouter({history:createMemoryHistory(),routes:[{path:'/:path(.*)',component:{render:()=>null}}]});
  const zelos=useZelos(pinia);zelos.authenticated=true;zelos.user={id:'test-user'};zelos.modelConfig.configured=true;zelos.modelConfig.model='test';zelos.modelConfig.modelIds=['test'];
  const app=createApp({setup(){if(context.provide)context.provide();return()=>h(component,props);}});
  const errors=[];app.config.errorHandler=error=>{errors.push(error);console.error(error.stack);};
  app.use(pinia).use(router);app.component('Textarea',Textarea);
  for(const name of ['BrandMark','Button','Input'])app.component(name,{inheritAttrs:false,setup(_,{slots}){return()=>h('span',slots.default?.());}});
  app.component('Icon',{props:['name'],setup(props){return()=>h('svg',{'data-icon':props.name});}});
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

test('live replies retain commentary, collapse tool details, and preserve disclosure through final output',async()=>{
  const frame={id:'frame',runId:'run',startedAt:1,role:'assistant',final:true,blocks:[{index:0,type:'text',text:'一大段过程说明'},{index:1,type:'toolCall',id:'failed',name:'read'},{index:2,type:'toolCall',id:'permission',name:'write'},{index:3,type:'toolCall',id:'read',name:'read'}]};
  const tools=new Map([['run:failed',{id:'run:failed',runId:'run',name:'read',label:'读取文件',done:{error:true,output:{text:'文件不存在'}}}],['run:permission',{id:'run:permission',runId:'run',name:'write',label:'写入文件',awaitingApproval:true,approval:{id:'q',title:'需要授权',kind:'permission',options:[]}}],['run:read',{id:'run:read',runId:'run',name:'read',label:'读取文件',args:{path:'src/main.ts'},done:{output:{text:'export {}'}}}]]);
  const props=reactive({message:{id:'reply',role:'assistant',content:''},parts:[{message:{id:'frame',role:'assistant',content:''},frame,persisted:false,time:1}],frame,tools,running:true,timing:{startedAt:1,status:'running'}});
  const view=await mount(ConversationMessage,props,{provide(){provide(toolApprovalContext,{taskId:ref('test'),readOnly:ref(false),answered(){}});}});
  try {
    assert.equal(view.host.querySelector('.reply-process-trigger'),null);
    assert.match(view.host.textContent,/一大段过程说明/);
    assert.equal(view.host.querySelector('.tool-group-summary').getAttribute('aria-expanded'),'false');
    assert.ok(view.host.querySelector('.tool-group-summary .activity-light'),'the current activity has its shimmer layer');
    assert.equal(view.host.querySelectorAll('.process-attention .tool-record').length,1);
    assert.equal(view.host.querySelector('.process-attention .tool-record.failed'),null);
    view.host.querySelector('.tool-group-summary').click();await settle();
    view.host.querySelector('.tool-record.failed .tool-row').click();await settle();
    assert.match(view.host.querySelector('.tool-record.failed .tool-output').textContent,/文件不存在/);
    const answer={id:'answer',runId:'run',startedAt:2,role:'assistant',final:false,responsePhase:'final',blocks:[{index:0,type:'text',text:'最终答复'}]};
    props.parts.push({message:{id:'answer',role:'assistant',content:'最终答复'},frame:answer,persisted:false,time:2});props.frame=answer;await settle();
    assert.equal(view.host.querySelector('.reply-process-trigger').getAttribute('aria-expanded'),'false');
    assert.equal(view.host.querySelector('.reply-process .tool-record'),null);
    assert.match(view.host.textContent,/最终答复/);assert.doesNotMatch(view.host.textContent,/一大段过程说明/);
    assert.equal(view.host.querySelectorAll('.process-attention .tool-record').length,1);
    view.host.querySelector('.reply-process-trigger').click();await settle();
    assert.equal(view.zelos.settings.processDisplay,'concise');
    assert.equal(view.host.querySelector('.process-display-toggle'),null);
    assert.equal(view.host.querySelector('.reply-process .tool-group-summary').getAttribute('aria-expanded'),'false');
    view.host.querySelector('.reply-process .tool-group-summary').click();await settle();
    assert.equal(view.host.querySelector('.reply-process .tool-record.failed .tool-row').getAttribute('aria-expanded'),'false');
    view.zelos.settings.processDisplay='detailed';await settle();
    assert.equal(view.host.querySelector('.reply-process .tool-group-summary'),null);
    assert.equal(view.host.querySelector('.reply-process .tool-record.failed .tool-row').getAttribute('aria-expanded'),'false');
    props.running=false;props.timing={startedAt:1,endedAt:5001,status:'completed'};await settle();
    assert.match(view.host.querySelector('[role=timer]').textContent,/总用时.*5 秒/);
    assert.equal(view.host.querySelector('.activity-light'),null);
    view.host.querySelector('.reply-process-trigger').click();await settle();
    view.zelos.settings.processDisplay='concise';await settle();
    assert.equal(view.host.querySelector('.reply-process-trigger').getAttribute('aria-expanded'),'false');
    assert.equal(view.host.querySelector('.process-display-toggle'),null);
    view.host.querySelector('.reply-process-trigger').click();await settle();
    assert.match(view.host.querySelector('.reply-process').textContent,/一大段过程说明/);
  } finally {view.unmount();}
});

test('empty streaming replies have one progress owner and preserve actual recovery notices',async()=>{
  const frame={id:'empty',runId:'run',startedAt:1,role:'assistant',final:false,blocks:[]};
  const props=reactive({message:{id:'reply',role:'assistant',content:''},parts:[{message:{id:'empty',role:'assistant',content:''},frame,persisted:false,time:1}],frame,tools:new Map(),running:true,timing:{startedAt:1,status:'running'}});
  const view=await mount(ConversationMessage,props);
  try {
    for(const mode of ['concise','detailed']){
      view.zelos.settings.processDisplay=mode;await settle();
      assert.equal(view.host.querySelectorAll('.reply-current-activity .response-progress').length,1);
      assert.equal(view.host.querySelector('.block-notice'),null);
      assert.equal(view.host.querySelector('.reply-current-activity .progress-label > span').textContent,'正在生成回复');
      assert.equal(view.host.querySelector('.reply-current-activity [data-icon]').dataset.icon,'MessageSquare');
      assert.doesNotMatch(view.host.textContent,/正在组织回复/);
    }
    props.frame.recovering=true;await settle();
    assert.match(view.host.querySelector('.block-notice').textContent,/正在同步最新回复/);
    props.frame.recovering=false;props.frame.final=true;props.running=false;props.timing={startedAt:1,endedAt:1001,status:'completed'};await settle();
    assert.equal(view.host.querySelector('.reply-current-activity'),null);
  } finally {view.unmount();}
});

test('concise replies hide reasoning, merge tools across it, and keep one live progress owner',async()=>{
  const call={id:'calls',runId:'run',startedAt:1,role:'assistant',final:true,blocks:[{index:0,type:'thinking',text:'检查输入'},{index:1,type:'toolCall',id:'read',name:'read'}]};
  const props=reactive({message:{id:'reply',role:'assistant',content:''},parts:[{message:{id:call.id,role:'assistant',content:''},frame:call,persisted:false,time:1}],frame:call,
    tools:new Map([['run:read',{id:'run:read',name:'read',label:'读取文件',args:{path:'a.ts'}}]]),running:true,timing:{startedAt:1,status:'running'}});
  const view=await mount(ConversationMessage,props);
  const activity=(text,icon,selector='.tool-group-summary')=>{
    const row=view.host.querySelector(selector);assert.ok(row);
    assert.equal(row.querySelector('.activity-label > span').textContent,text);
    assert.equal(row.querySelector('[data-icon]').dataset.icon,icon);
  };
  try {
    activity('正在读取文件','FileText','.tool-row');
    assert.equal(view.host.querySelector('.reasoning-block'),null);
    const firstGroup=view.host.querySelector('.tool-group');
    assert.equal(view.host.querySelector('.tool-row').getAttribute('aria-expanded'),'false');
    props.tools.get('run:read').done={};
    const thought={id:'thought',runId:'run',startedAt:2,role:'assistant',final:false,blocks:[{index:0,type:'thinking',text:'继续检查'}]};
    props.parts.push({message:{id:thought.id,role:'assistant',content:''},frame:thought,persisted:false,time:2});props.frame=thought;await settle();
    activity('正在思考','Brain');
    assert.equal(view.host.querySelector('.reasoning-block'),null);
    assert.equal(view.host.querySelector('.reply-current-activity'),null,'the existing tool group owns live progress');
    view.host.querySelector('.tool-group-summary').click();await settle();
    props.frame.blocks[0].text+='，读取下一份文件';await settle();
    assert.equal(view.host.querySelector('.tool-group'),firstGroup);
    assert.equal(view.host.querySelector('.tool-group-summary').getAttribute('aria-expanded'),'true');
    props.frame.blocks.push({index:1,type:'toolCall',id:'command',name:'bash'});props.frame.final=true;
    props.tools.set('run:command',{id:'run:command',name:'bash',label:'运行 Bash'});await settle();
    activity('正在运行命令','Terminal');
    assert.equal(view.host.querySelector('.tool-group'),firstGroup,'reasoning between calls preserves the tool group');
    assert.equal(view.host.querySelectorAll('.tool-group').length,1);
    assert.equal(view.host.querySelectorAll('.tool-group .tool-record').length,2);
    assert.equal(view.host.querySelector('.tool-group-summary').getAttribute('aria-expanded'),'true');
    props.tools.get('run:command').done={};
    const lastThought={id:'last-thought',runId:'run',startedAt:3,role:'assistant',final:false,blocks:[{index:0,type:'thinking',text:'整理结论'}]};
    props.parts.push({message:{id:lastThought.id,role:'assistant',content:''},frame:lastThought,persisted:false,time:3});props.frame=lastThought;await settle();
    activity('正在思考','Brain');
    props.phase='retrying';await settle();activity('正在恢复模型连接','RefreshCw');
    props.phase='compacting';await settle();activity('正在整理上下文','Layers');
    props.phase=undefined;await settle();activity('正在思考','Brain');
    view.zelos.settings.processDisplay='detailed';await settle();
    assert.equal(view.host.querySelectorAll('.reasoning-block').length,3);
    assert.equal(view.host.querySelector('.tool-group .reasoning-block'),null);
    activity('正在思考','Brain','.reasoning-block.is-thinking .reasoning-heading');
    assert.equal(view.host.querySelector('.reply-current-activity'),null);
    view.host.querySelector('.reasoning-heading').click();await settle();
    assert.match(view.host.querySelector('.reasoning-content').textContent,/检查输入/);
    assert.ok([...view.host.querySelectorAll('.tool-row')].every(row=>row.getAttribute('aria-expanded')==='false'));
    props.phase='retrying';await settle();activity('正在恢复模型连接','RefreshCw','.reply-current-activity');
    assert.equal(view.host.querySelector('.reasoning-block.is-thinking'),null);
    props.phase=undefined;view.zelos.settings.processDisplay='concise';await settle();
    activity('正在思考','Brain');assert.equal(view.host.querySelector('.reasoning-block'),null);
    assert.equal(view.host.querySelectorAll('.tool-group').length,1);
    const answer={id:'answer',runId:'run',startedAt:3,role:'assistant',final:false,blocks:[{index:0,type:'text',text:'已完成检查'}]};
    props.parts.push({message:{id:answer.id,role:'assistant',content:''},frame:answer,persisted:false,time:3});props.frame=answer;await settle();
    assert.equal(view.host.querySelector('.reply-current-activity .progress-label > span').textContent,'正在生成回复');
    assert.equal(view.host.querySelector('.reply-current-activity [data-icon]').dataset.icon,'MessageSquare');
    assert.equal(view.host.querySelector('.tool-group-summary [data-icon]').dataset.icon,'Layers');
    props.frame.responsePhase='final';await settle();
    assert.equal(view.host.querySelector('.reply-process-trigger').getAttribute('aria-expanded'),'false');
    assert.equal(view.host.querySelector('.reply-current-activity'),null);
    view.host.querySelector('.reply-process-trigger').click();await settle();
    assert.equal(view.host.querySelector('.tool-group-summary [data-icon]').dataset.icon,'Layers');
    assert.equal(view.host.querySelector('.reasoning-block'),null);
    assert.equal(view.host.querySelector('[data-icon="ListChecks"]'),null);
    view.host.querySelector('.tool-group-summary').click();await settle();
    assert.equal(view.host.querySelectorAll('.tool-record').length,2);
    assert.equal(view.host.querySelector('.tool-group .reasoning-block'),null);
    props.running=false;props.timing={startedAt:1,endedAt:5001,status:'completed'};await settle();
    assert.equal(view.host.querySelector('.reasoning-block'),null);
    assert.doesNotMatch(view.host.querySelector('.reply-process').textContent,/正在思考|模型思考/);
    view.zelos.settings.processDisplay='detailed';await settle();
    assert.equal(view.host.querySelectorAll('.reasoning-block').length,3);
    assert.equal(view.host.querySelector('.tool-group .reasoning-block'),null);
    assert.ok([...view.host.querySelectorAll('.reasoning-heading')].every(row=>row.getAttribute('aria-expanded')==='false'));
  } finally {view.unmount();}
});

test('nested tool summaries use the current child and a completed single tool yields to reply progress',async()=>{
  const frame={id:'call',runId:'run',startedAt:1,role:'assistant',final:true,blocks:[{index:0,type:'toolCall',id:'wrapper',name:'codemode'}]};
  const wrapper={id:'run:wrapper',name:'codemode',label:'组合调用工具',children:[{id:'run:read',name:'read',label:'读取文件',done:{}},{id:'run:web',name:'fetch_content',label:'读取网页',args:{url:'https://example.com/docs'}}]};
  const props=reactive({message:{id:'reply',role:'assistant',content:''},parts:[{message:{id:frame.id,role:'assistant',content:''},frame,persisted:false,time:1}],frame,tools:new Map([[wrapper.id,wrapper]]),running:true,timing:{startedAt:1,status:'running'}});
  const view=await mount(ConversationMessage,props);
  try {
    const heading=()=>view.host.querySelector('.tool-group-summary');
    assert.equal(heading().querySelector('[data-icon]').dataset.icon,'Globe');
    assert.equal(heading().querySelector('.activity-label > span').textContent,'正在浏览 example.com/docs');
    props.tools.get(wrapper.id).children[1].done={};props.tools.get(wrapper.id).done={};await settle();
    assert.equal(heading().querySelector('[data-icon]').dataset.icon,'MessageSquare');
    assert.equal(heading().querySelector('.activity-label > span').textContent,'正在生成回复');
    props.frame.blocks[0]={index:0,type:'toolCall',id:'read',name:'read'};
    props.tools.set('run:read',{id:'run:read',name:'read',label:'读取文件',done:{}});await settle();
    assert.equal(heading().querySelector('[data-icon]').dataset.icon,'MessageSquare');
    assert.equal(heading().querySelector('.activity-label > span').textContent,'正在生成回复');
  } finally {view.unmount();}
});

test('working files expose only available actions and file links use the supplied path resolver',async()=>{
  const actions=[],props=reactive({files:2,changes:1,preview:true,onFiles:()=>actions.push('files'),onChanges:()=>actions.push('changes'),onPreview:()=>actions.push('preview')});
  const view=await mount(WorkingFiles,props);
  try {
    for(const button of view.host.querySelectorAll('button'))button.click();
    assert.deepEqual(actions,['changes','files','preview']);
    props.files=0;props.changes=0;props.preview=false;await settle();assert.equal(view.host.querySelector('.working-files'),null);
  } finally {view.unmount();}
  const opened=[],rowProps=reactive({tool:{id:'r:edit',name:'edit',label:'编辑文件',args:{path:'src/index.html'},done:{}},running:false});
  const row=await mount(ToolExecutionRow,rowProps,{provide(){provide(replyFilesKey,{available:path=>path==='src/index.html',open:path=>opened.push(path)});}});
  try {
    row.host.querySelector('.tool-row').click();await settle();
    row.host.querySelector('.tool-file-link').click();assert.deepEqual(opened,['src/index.html']);
    rowProps.tool.args.path='other/index.html';await settle();assert.equal(row.host.querySelector('.tool-file-link'),null);
  } finally {row.unmount();}
});

test('a completed delegated tool starts collapsed when reopening history or changing the global display setting',async()=>{
  const call={id:'call',runId:'run',startedAt:1,role:'assistant',final:true,blocks:[{index:0,type:'toolCall',id:'delegate',name:'delegate_tasks'}]},
    answer={id:'answer',runId:'run',startedAt:2,role:'assistant',responsePhase:'final',final:true,blocks:[{index:0,type:'text',text:'完成'}]};
  const props=reactive({message:{id:'answer',role:'assistant',content:'完成'},parts:[call,answer].map(frame=>({message:{id:frame.id,role:'assistant',content:frame.id==='answer'?'完成':''},frame,persisted:true,time:frame.startedAt})),frame:answer,
    tools:new Map([['run:delegate',{id:'run:delegate',runId:'run',name:'delegate_tasks',label:'委派任务',args:{tasks:[{title:'A'},{title:'B'}]},done:{output:{text:'两项完成'}}}]]),running:false,timing:{startedAt:1,endedAt:15001,status:'completed'}});
  const events=ref([]),display=computed(()=>extensionDisplay(events.value,'run'));
  assert.equal(display.value.toolsExpanded,undefined);
  const view=await mount(ConversationMessage,props,{provide(){provide(extensionDisplayKey,display);provide(toolApprovalContext,{taskId:ref('test'),readOnly:ref(false),answered(){},showSubtasks(){}});}});
  try {
    view.host.querySelector('.reply-process-trigger').click();await settle();
    view.host.querySelector('.reply-process .tool-row').click();await settle();
    assert.match(view.host.querySelector('.reply-process .tool-output').textContent,/两项完成/);
    view.host.querySelector('.reply-process-trigger').click();await settle();
    view.host.querySelector('.reply-process-trigger').click();await settle();
    assert.equal(view.host.querySelector('.reply-process .tool-row').getAttribute('aria-expanded'),'false');
    view.host.querySelector('.reply-process .tool-row').click();await settle();
    view.zelos.settings.processDisplay='detailed';await settle();
    assert.equal(view.host.querySelector('.process-display-toggle'),null);
    assert.equal(view.host.querySelector('.reply-process .tool-group-summary'),null);
    assert.equal(view.host.querySelector('.reply-process .tool-row')?.getAttribute('aria-expanded'),'false');
    view.host.querySelector('.reply-process .tool-row').click();await settle();
    assert.match(view.host.querySelector('.reply-process .tool-output').textContent,/两项完成/);
  } finally {view.unmount();}
});

test('both synchronous and asynchronous delegation link to the subtask sidebar',async()=>{
  for(const name of ['delegate_tasks','spawn_agents']) {
    let opened=0;
    const view=await mount(ToolExecutionRow,{tool:{id:'sidebar-'+name,name,label:'派发子任务',args:{tasks:[{title:'图纸 A'}]},done:{output:{text:'已派发'}}},running:true},
      {provide(){provide(toolApprovalContext,{taskId:ref('parent'),readOnly:ref(false),answered(){},showSubtasks(){opened++;}});}});
    try {
      const link=view.host.querySelector('.subtasks-link');
      assert.ok(link,`${name} must expose the subtask progress entry`);
      link.click();await settle();assert.equal(opened,1);
    } finally {view.unmount();}
  }
});

test('subtask sidebar restores current batch, retains history, refreshes progress and respects manual collapse',async()=>{
  requests=[];fetchFailure=false;children=[{id:'old',title:'历史任务',status:'cancelled',parent_tool_call_id:'previous'},{id:'a',title:'图纸 A',status:'running',parent_tool_call_id:'batch',tools:7,output:'不应显示的工具输出',activity:{id:'1',type:'tool_start',runId:'r',callId:'read',name:'read'}},{id:'b',title:'图纸 B',status:'queued',parent_tool_call_id:'batch'}];
  const props=reactive({taskId:'sidebar',hasSubtasks:true,running:true,subtaskRevision:'1'});
  const view=await mount(ArtifactPanel,props),store=useArtifacts(view.pinia),state=store.session('sidebar');
  try {
    assert.equal(view.host.querySelectorAll('.subtask-batch article').length,2);
    assert.equal(view.host.querySelector('.subtasks-history').open,false);
    assert.match(view.host.querySelector('.subtasks-summary').textContent,/0 \/ 2/);
    assert.match(view.host.querySelector('.subtask-current').textContent,/正在执行 读取文件 工具/);
    assert.doesNotMatch(view.host.textContent,/不应显示的工具输出|次工具调用/);
    const disclosure=view.host.querySelector('.subtask-process-toggle');assert.equal(disclosure.getAttribute('aria-expanded'),'false');
    disclosure.click();await settle();assert.equal(disclosure.getAttribute('aria-expanded'),'true');
    assert.equal(view.host.querySelector('.subtask-process a').getAttribute('href'),'/task/a');
    children[1].activity={id:'2',type:'message_patch',runId:'r',messageId:'m',block:0,kind:'thinking'};props.subtaskRevision='thinking';await settle();await new Promise(resolve=>setTimeout(resolve,1050));await settle();
    assert.match(view.host.querySelector('.subtask-current').textContent,/正在思考/);
    assert.equal(view.host.querySelectorAll('[data-child-id="a"] .subtask-current').length,1);
    assert.equal(disclosure.getAttribute('aria-expanded'),'true','live updates retain the expanded process');
    disclosure.click();await settle();
    state.open=true;state.section='subtasks';await settle();
    view.host.querySelector('[aria-label="收起侧边栏"]').click();await settle();
    assert.equal(state.open,false);
    children[0].status='cancelled';children[1].status='completed';children[2].status='waiting';children[2].question={id:'q',title:'确认图号',options:[]};props.subtaskRevision='2';await settle();
    assert.equal(state.open,false,'refresh must not force the sidebar back open');
    assert.match(view.host.querySelector('.subtasks-summary').textContent,/1 \/ 2/);
    assert.ok(view.host.querySelector('.needs-answer'));
    assert.equal(view.host.querySelector('.subtask-batch article').dataset.childId,'b','active work moves ahead of completed work');
    fetchFailure=true;props.subtaskRevision='3';await settle();assert.equal(view.host.querySelectorAll('.subtask-batch article').length,2);assert.match(view.host.textContent,/进度暂未更新/);
    fetchFailure=false;props.subtaskRevision='4';await settle();assert.doesNotMatch(view.host.textContent,/进度暂未更新/);
  } finally {view.unmount();}
});

test('same-named child files show their source and can be filtered and opened independently',async()=>{
  const state=reactive(freshArtifacts()),opened=[];
  state.files=['A','B'].map(id=>({id,task_id:'child-'+id,task_title:'识别图纸 '+id,name:'result.json',relative_path:'result.json',artifact_key:'child-'+id,kind:'artifact',size:12,created:'2026-10-14'}));
  const view=await mount(ArtifactOverview,{taskId:'parent',state,inline:true,onFile:file=>opened.push(file.id)});
  try {
    const rows=view.host.querySelectorAll('.artifact-overview-file');
    assert.equal(rows.length,2);assert.match(rows[0].textContent,/来自 识别图纸 A/);assert.match(rows[1].textContent,/来自 识别图纸 B/);
    const search=view.host.querySelector('[aria-label="查找成果文件"]');search.value='图纸 B';search.dispatchEvent(new Event('input',{bubbles:true}));await settle();
    assert.equal(view.host.querySelectorAll('.artifact-overview-file').length,1);
    view.host.querySelector('.artifact-overview-file').click();assert.deepEqual(opened,['B']);
  } finally {view.unmount();}
});

test('parent artifact previews never re-register a child relative path in the parent workspace',async()=>{
  requests=[];
  const props=reactive({taskId:'parent-preview',revision:'1'}),view=await mount(ArtifactPanel,props),store=useArtifacts(view.pinia);
  const child={id:'child-file',task_id:'child',name:'result.json',relative_path:'result.json',artifact_key:'child-result',kind:'artifact',size:12,created:'2026-10-14'};
  try {
    store.open(props.taskId,child);await settle();await new Promise(resolve=>setTimeout(resolve,450));
    props.revision='2';await settle();await new Promise(resolve=>setTimeout(resolve,450));
    assert.deepEqual(requests.filter(([url])=>url.endsWith('/workspace-files')),[]);
    workspaceFile={...child,id:'parent-file',task_id:props.taskId,artifact_key:'parent-result'};
    store.open(props.taskId,workspaceFile);await settle();await new Promise(resolve=>setTimeout(resolve,450));await settle();
    assert.deepEqual(requests.filter(([url])=>url.endsWith('/workspace-files')),[['/api/tasks/parent-preview/workspace-files','POST']]);
    assert.equal(store.session(props.taskId).files.find(file=>file.id===child.id).task_id,'child');
  } finally {workspaceFile=undefined;view.unmount();}
});
