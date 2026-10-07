<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue';
import {useZelos,type Task} from '@/stores/zelos';
import {api,post,remove} from '@/lib/api';
import AppSelect from './AppSelect.vue';
import ProviderMark from './ProviderMark.vue';
import {Popover,PopoverContent,PopoverTrigger} from './ui/popover';
type Provider={id:string;name:string;methods:{type:string;label:string}[];connected:boolean;authType?:string;capabilities?:string[];session?:boolean;ready?:boolean};
type AccountModel={id:string;name:string;type?:string};
const props=defineProps<{taskId?:string}>();
const zelos=useZelos(),providers=ref<Provider[]>([]),selected=ref(''),models=ref<AccountModel[]>([]),picked=ref<string[]>([]),query=ref(''),expanded=ref(false),busy=ref(false),error=ref(''),flow=ref<any>(null),answer=ref('');
const current=computed(()=>providers.value.find(p=>p.id===selected.value)),filtered=computed(()=>models.value.filter(m=>(m.id+' '+m.name).toLowerCase().includes(query.value.toLowerCase())));
const emit=defineEmits<{custom:[];selected:[]}>();
const task=computed(()=>zelos.tasks.find(task=>task.id===props.taskId));
const locked=computed(()=>!!current.value?.session&&(!current.value.ready||['running','queued','waiting'].includes(task.value?.status||'')));
const sessionModel=ref('');
const view=ref<'list'|'account'>('list'),providerQuery=ref('');
const filteredProviders=computed(()=>providers.value.filter(provider=>(provider.id+' '+provider.name).toLowerCase().includes(providerQuery.value.trim().toLowerCase())));
const providerLocked=(provider:Provider)=>!!provider.session&&(!provider.ready||['running','queued','waiting'].includes(task.value?.status||''));
function manage(provider:Provider){selected.value=provider.id;view.value='account';void catalog();}
function loginProvider(provider:Provider,type:string){if(busy.value||flow.value?.status==='pending'||providerLocked(provider))return;selected.value=provider.id;view.value='account';login(type);}
watch(expanded,open=>{if(open){providerQuery.value='';view.value=flow.value?.status==='pending'?'account':'list';}});
let epoch=0,polling=false,catalogVersion=0;
const storageKey=()=>`zelos-model-login-${zelos.user?.id}`;
async function load(){const token=epoch;const value=await api<Provider[]>(props.taskId?`/tasks/${props.taskId}/model-accounts`:'/model-accounts');if(token!==epoch)return;providers.value=value;if(!value.some(p=>p.id===selected.value))selected.value=[task.value?.model_provider,zelos.modelConfig.accountProvider,value[0]?.id].find(id=>value.some(p=>p.id===id))||'';}
async function catalog(){const token=epoch,version=++catalogVersion,id=selected.value,session=current.value?.session;models.value=[];picked.value=[];sessionModel.value='';if(!id)return;try{const value=session?await api(`/tasks/${props.taskId}/model-catalog`):await api<AccountModel[]>(`/model-accounts/${encodeURIComponent(id)}/models`);if(token!==epoch||version!==catalogVersion||selected.value!==id)return;models.value=session?(value.models||[]).filter((m:any)=>m.provider===id):value;picked.value=zelos.modelConfig.accountProvider===id?[...zelos.modelConfig.modelIds]:[];sessionModel.value=task.value?.model_provider===id?task.value.model||'':'';}catch(e){if(token===epoch&&version===catalogVersion)error.value=(e as Error).message;}}
watch(selected,()=>{query.value='';error.value='';if(flow.value?.status!=='pending')flow.value=null;void catalog();});
async function acceptFlow(next:any){const token=epoch;if(next.prompt?.id!==flow.value?.prompt?.id)answer.value='';flow.value=next;if(next.provider)selected.value=next.provider;
 if(next.status==='pending')sessionStorage.setItem(storageKey(),JSON.stringify({id:next.id,taskId:current.value?.session?props.taskId:undefined}));
 else {sessionStorage.removeItem(storageKey());if(next.status==='completed'){await load();if(token!==epoch)return;view.value='account';await catalog();}}
}
watch([()=>zelos.user?.id,()=>props.taskId],async()=>{const token=++epoch;expanded.value=false;view.value='list';providers.value=[];selected.value='';models.value=[];picked.value=[];flow.value=null;answer.value='';busy.value=false;error.value='';if(!zelos.authenticated)return;
 try{await load();if(token!==epoch)return;
  const legacyKey=`zelos-plugin-model-login-${zelos.user?.id}-${props.taskId}`,legacy=props.taskId&&sessionStorage.getItem(legacyKey),saved=sessionStorage.getItem(storageKey());let pending:any;
  if(saved){try{pending=JSON.parse(saved);}catch{pending={id:saved};}}else if(legacy){pending={id:legacy,taskId:props.taskId};sessionStorage.removeItem(legacyKey);}
  if(pending?.id&&(!pending.taskId||pending.taskId===props.taskId)){flow.value={id:pending.id,status:'pending'};expanded.value=true;void poll();}
 }catch(e){if(token===epoch)error.value=(e as Error).message;}
},{immediate:true});
async function poll(){if(polling||busy.value||flow.value?.status!=='pending')return;polling=true;const token=epoch,before=flow.value;try{const value=await api(`/model-accounts/flows/${before.id}`);if(token!==epoch||flow.value!==before||busy.value)return;await acceptFlow(value);}catch(e){if(token===epoch&&flow.value===before&&!busy.value){error.value=(e as Error).message;flow.value=null;sessionStorage.removeItem(storageKey());}}finally{polling=false;}}
const timer=setInterval(()=>void poll(),800);onBeforeUnmount(()=>{epoch++;clearInterval(timer);});
async function action(fn:()=>Promise<void>){if(busy.value)return;const token=epoch;busy.value=true;error.value='';try{await fn();}catch(e){if(token===epoch)error.value=(e as Error).message;}finally{if(token===epoch)busy.value=false;}}
function login(type:string){if(locked.value)return;const token=epoch,id=selected.value,session=current.value?.session;void action(async()=>{const value=await post(session?`/tasks/${props.taskId}/model-login`:`/model-accounts/${encodeURIComponent(id)}/login`,session?{provider:id,type}:{type});if(token!==epoch)return;await acceptFlow(value);expanded.value=true;});}
function submit(){if(!flow.value?.prompt)return;const token=epoch,id=flow.value.id,promptId=flow.value.prompt.id,value=answer.value;void action(async()=>{const next=await post(`/model-accounts/flows/${id}/answer`,{promptId,value});if(token===epoch){answer.value='';await acceptFlow(next);}});}
function cancel(){const token=epoch,id=flow.value?.id;if(!id)return;void action(async()=>{const next=await remove(`/model-accounts/flows/${id}`);if(token===epoch)await acceptFlow(next);});}
function logout(){if(locked.value)return;const token=epoch,id=selected.value;void action(async()=>{await remove(`/model-accounts/${encodeURIComponent(id)}`);if(token!==epoch)return;const config=await api('/models');if(token!==epoch)return;zelos.acceptModelConfig(config);await load();if(token===epoch)flow.value=null;});}
function selectModels(){if(locked.value)return;const token=epoch,id=selected.value,session=current.value?.session;void action(async()=>{if(session){const task=await post<Task>(`/tasks/${props.taskId}/model-selection`,{provider:id,model:sessionModel.value});if(token!==epoch)return;zelos.upsertTask(task);zelos.notify('当前会话模型已切换');}else{const config=await post(`/model-accounts/${encodeURIComponent(id)}/select`,{modelIds:[...picked.value]});if(token!==epoch)return;zelos.acceptModelConfig(config);emit('selected');zelos.notify('供应商模型已配置');}expanded.value=false;});}
function refreshModels(){if(locked.value)return;const token=epoch,id=selected.value,session=current.value?.session;void action(async()=>{const value=await post(session?`/tasks/${props.taskId}/model-catalog/refresh`:`/model-accounts/${encodeURIComponent(id)}/models/refresh`,{});if(token!==epoch||selected.value!==id)return;models.value=session?(value.models||[]).filter((m:any)=>m.provider===id):value.models;error.value=value.warning||'';if(!value.warning)zelos.notify('模型列表已更新');});}
</script>
<template>
 <section class="model-accounts" aria-label="供应商账号">
  <Popover v-model:open="expanded">
  <PopoverTrigger as-child><button class="account-heading" type="button"><Icon name="KeyRound" :size="18"/><b>供应商账号</b><span v-if="flow?.status==='pending'" class="heading-status">登录中</span><Icon v-else-if="zelos.modelConfig.accountProvider" name="Check" :size="13"/><Icon name="ChevronDown" :size="14"/></button></PopoverTrigger>
  <PopoverContent class="account-popover" align="start" aria-label="供应商账号" :collision-padding="12">
   <header class="account-popover-heading">
    <template v-if="view==='account'"><button type="button" class="account-back" aria-label="返回供应商列表" @click="view='list'"><Icon name="ArrowLeft" :size="15"/></button><ProviderMark v-if="current" :provider="current.id"/><b>{{current?.name||'供应商账号'}}</b></template>
    <b v-else>供应商账号</b>
    <button type="button" class="account-close" aria-label="关闭供应商账号" @click="expanded=false"><Icon name="X" :size="15"/></button>
   </header>
   <div v-if="view==='list'" class="provider-list-panel">
    <div class="provider-search"><Icon name="Search" :size="14"/><Input v-model="providerQuery" aria-label="搜索供应商" placeholder="搜索供应商"/></div>
    <ul class="provider-list" aria-label="模型供应商">
     <li v-for="provider in filteredProviders" :key="provider.id" class="provider-row" :data-provider="provider.id">
      <ProviderMark :provider="provider.id"/>
      <span class="provider-name" :title="provider.name">{{provider.name}}<small v-if="provider.connected">已连接</small></span>
      <div class="provider-row-actions">
       <button v-if="flow?.status==='pending'&&flow.provider===provider.id" type="button" @click="view='account'">继续登录</button>
       <template v-else>
        <button v-if="provider.connected" type="button" :disabled="busy||flow?.status==='pending'" :aria-label="`管理 ${provider.name}`" @click="manage(provider)">管理</button>
        <button v-for="method in provider.methods" :key="method.type" type="button" :data-auth-method="method.type" :title="method.label" :aria-label="`${provider.name} · ${method.label}`" :disabled="busy||flow?.status==='pending'||providerLocked(provider)" @click="loginProvider(provider,method.type)">{{method.type==='oauth'?(provider.connected?'重新登录':'登录'):'API Key'}}</button>
       </template>
      </div>
     </li>
     <li v-if="!filteredProviders.length" class="account-empty">{{providerQuery?'暂无匹配的供应商':'暂无可用供应商'}}</li>
    </ul>
    <p v-if="error" class="account-error" role="alert">{{error}}</p>
   </div>
  <div v-else class="account-body">
   <p v-if="busy&&!flow" class="account-muted" role="status">正在连接供应商…</p>
   <div v-if="flow?.status==='pending'||current?.connected" class="account-actions"><small v-if="current?.connected">已连接</small><button v-if="flow?.status==='pending'" type="button" :disabled="busy" @click="cancel">取消登录</button><button v-else type="button" :disabled="busy||locked" @click="logout">退出账号</button></div>
   <p v-if="locked" class="account-muted">{{current?.ready?'当前任务结束后可调整连接。':'在当前会话加载扩展后可调整连接。'}}</p>
   <div v-if="flow?.status==='pending'" class="account-login" role="status">
    <template v-for="(event,index) in flow.events" :key="index">
     <p v-if="event.type==='auth_url'"><a :href="event.url" target="_blank" rel="noopener noreferrer">打开浏览器登录 <Icon name="ExternalLink" :size="12"/></a><small v-if="event.instructions">{{event.instructions}}</small></p>
     <p v-else-if="event.type==='device_code'"><span>验证码 <code>{{event.userCode}}</code></span><a :href="event.verificationUri" target="_blank" rel="noopener noreferrer">前往授权页面</a></p>
     <p v-else>{{event.message}}</p>
    </template>
    <form v-if="flow.prompt" @submit.prevent="submit"><label :for="'model-auth-'+flow.prompt.id">{{flow.prompt.message}}</label><AppSelect v-if="flow.prompt.type==='select'" v-model="answer" :options="flow.prompt.options.map((o:any)=>({value:o.id,label:o.label}))" aria-label="登录选项"/><textarea v-else-if="flow.prompt.type==='secret'&&flow.prompt.message.includes('JSON')" :id="'model-auth-'+flow.prompt.id" v-model="answer" class="credential-json" rows="5" autocomplete="off" spellcheck="false" :disabled="busy" placeholder="粘贴此账号的凭据 JSON"/><Input v-else :id="'model-auth-'+flow.prompt.id" v-model="answer" :type="flow.prompt.type==='secret'?'password':'text'" :placeholder="flow.prompt.placeholder" autocomplete="off" :disabled="busy"/><button type="submit" :disabled="busy||!answer.trim()&&!flow.prompt.optional">{{flow.prompt.optional&&!answer.trim()?'跳过':'继续'}}</button></form>
    <p v-else class="account-muted">等待供应商授权…</p>
   </div>
   <p v-if="flow?.status==='completed'" class="account-muted" role="status">{{current?.session?'账号已连接，可选择当前会话使用的模型。':'账号已连接。勾选对话模型；图像和分类模型可在脚本中按需调用。'}}</p>
   <p v-if="flow?.error||error" class="account-error" role="alert">{{error||flow.error}}</p>
   <div v-if="current?.connected&&flow?.status!=='pending'" class="account-models">
    <div class="account-model-search"><Input v-model="query" aria-label="搜索供应商模型" placeholder="搜索模型 ID"/><button type="button" aria-label="更新供应商模型列表" title="更新模型列表" :disabled="busy||locked" @click="refreshModels"><Icon name="RefreshCw" :size="14"/></button></div>
    <div class="account-model-list"><label v-for="model in filtered" :key="`${model.type}:${model.id}`">
     <input v-if="current?.session" v-model="sessionModel" type="radio" name="session-provider-model" :value="model.id" :disabled="busy||locked"/>
     <input v-else-if="!model.type||model.type==='chat'" v-model="picked" type="checkbox" :value="model.id" :disabled="busy"/>
     <Icon v-else :name="model.type==='image'?'Image':'ListFilter'" :size="14"/><span :title="model.id">{{model.id}}</span><small v-if="model.type&&model.type!=='chat'" class="account-muted">{{model.type==='image'?'图像':'分类'}} · 脚本可用</small>
    </label><p v-if="!filtered.length" class="account-muted">暂无匹配的模型</p></div>
    <button v-if="models.some(m=>!m.type||m.type==='chat')" type="button" :disabled="busy||locked||(current?.session?!sessionModel:!picked.length)" @click="selectModels">{{current?.session?'在当前会话使用':`使用所选模型（${picked.length}）`}}</button>
    <p v-if="models.some(m=>m.type==='image'||m.type==='classifier')" class="account-muted">已连接的图像和分类模型可供 Agent 按需调用，遵循当前会话的执行授权，并计入用量。</p>
   </div>
  </div>
  <div v-if="view==='account'&&zelos.modelConfig.accountProvider" class="account-current"><span>{{zelos.modelConfig.modelIds.join(' · ')}}</span><button type="button" @click="emit('custom');expanded=false">使用自定义接口</button></div>
  </PopoverContent>
  </Popover>
 </section>
</template>
<style scoped>
.credential-json{width:100%;border:1px solid var(--wb-line);border-radius:8px;background:var(--wb-surface);padding:9px;font:11px/1.5 monospace;resize:vertical;min-height:90px}
.model-accounts{container-type:inline-size;border:1px solid var(--wb-line);border-radius:12px;background:var(--wb-canvas);margin-bottom:12px;overflow:hidden}.account-heading{width:100%;display:flex;align-items:center;gap:10px;padding:16px;text-align:left}.account-heading>span{display:grid;gap:4px;flex:1;min-width:0}.account-heading b{font-size:13px;font-weight:550}.account-heading small,.account-muted,.account-current{font-size:11px;color:var(--wb-tertiary)}.account-body{padding:0 16px 16px;display:grid;gap:12px}.account-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.account-body button,.account-current button{border:1px solid var(--wb-line);padding:7px 10px;border-radius:7px;font-size:12px}.account-body button:disabled{opacity:.45;cursor:not-allowed}.account-body button:not(:disabled):hover{background:var(--wb-hover)}.account-login{font-size:12px;line-height:1.6;overflow-wrap:anywhere;display:grid;gap:8px}.account-login p{margin:0;display:grid;gap:4px}.account-login a{display:inline-flex;align-items:center;gap:4px;color:var(--wb-text);text-decoration:underline;text-underline-offset:3px}.account-login small{color:var(--wb-tertiary)}.account-login form{display:grid;gap:8px}.account-login code{font-size:15px;letter-spacing:2px}.account-error{font-size:12px;color:var(--wb-danger,#b33);overflow-wrap:anywhere}.account-models{display:grid;gap:8px}.account-model-list{max-height:240px;overflow:auto;border:1px solid var(--wb-line);border-radius:8px}.account-model-list label{display:flex;gap:8px;align-items:center;padding:8px 10px;font-size:12px}.account-model-list label:hover{background:var(--wb-hover)}.account-model-list span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.account-model-list input{flex:none;accent-color:var(--wb-text)}.account-current{display:flex;align-items:center;gap:10px;border-top:1px solid var(--wb-line);padding:10px 16px}.account-current span{flex:1;overflow-wrap:anywhere;min-width:0}.account-current button{color:var(--wb-text);flex:none}.account-heading:focus-visible,.account-body button:focus-visible,.account-current button:focus-visible{outline:2px solid var(--wb-secondary);outline-offset:-2px}@container(max-width:380px){.account-current{flex-direction:column;align-items:stretch}.account-body,.account-heading{padding-left:12px;padding-right:12px}}
</style>
<style scoped>
.account-muted{margin:0;line-height:1.6}
.account-model-search{position:relative;min-width:0}.account-model-search input{padding-right:38px}.account-model-search button{position:absolute;right:4px;top:50%;transform:translateY(-50%);display:grid;place-items:center;padding:6px;border:0}
.account-model-list input[type=checkbox],.account-model-list input[type=radio]{width:15px;height:15px;min-height:0;margin:0;padding:0;border-radius:3px}
.account-model-list label{min-width:0}.account-model-list span{flex:1;min-width:0}
.account-heading>b{flex:1;min-width:0}.account-heading .heading-status{display:block;flex:none;font-size:10px;color:var(--wb-tertiary)}
:global([data-slot=popover-content].account-popover){width:440px;max-height:min(560px,var(--reka-popover-content-available-height));padding:0;gap:0;overflow:hidden;display:flex;flex-direction:column}
.account-popover-heading{display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid var(--wb-line);flex:none}.account-popover-heading>b{flex:1;min-width:0;font-size:13px;font-weight:550;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.account-popover-heading button{display:grid;place-items:center;width:26px;height:26px;flex:none;border-radius:6px;color:var(--wb-secondary)}.account-popover-heading button:hover{background:var(--wb-hover)}
.account-body{padding:12px 14px;overflow-y:auto;min-height:0}.account-actions{justify-content:space-between}.account-actions>small{color:var(--wb-tertiary);font-size:11px}
.provider-list-panel{min-height:0;display:flex;flex-direction:column}.provider-search{position:relative;margin:10px 12px;flex:none}.provider-search>svg{position:absolute;left:10px;top:50%;transform:translateY(-50%);color:var(--wb-tertiary)}.provider-search input{padding-left:31px;font-size:12px}
.provider-list{list-style:none;margin:0;padding:0 6px 6px;max-height:340px;overflow-y:auto;min-height:0}.provider-row{display:flex;align-items:center;gap:9px;min-height:43px;padding:7px 8px;border-radius:7px}.provider-row:hover{background:var(--wb-hover)}
.provider-name{flex:1;min-width:0;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.provider-name>small{display:block;font-size:10px;color:var(--wb-tertiary)}
.provider-row-actions{display:flex;align-items:center;justify-content:flex-end;gap:5px;flex:none}.provider-row-actions button{border:1px solid var(--wb-line);border-radius:6px;background:var(--wb-canvas);padding:4px 7px;font-size:11px;white-space:nowrap}.provider-row-actions button:hover:not(:disabled){border-color:var(--wb-tertiary);background:var(--wb-panel)}.provider-row-actions button:disabled{opacity:.4;cursor:not-allowed}
.account-empty{padding:24px 10px;text-align:center;color:var(--wb-tertiary);font-size:12px}.provider-list-panel>.account-error{padding:0 14px 12px;margin:0}.account-popover button:focus-visible{outline:2px solid var(--wb-secondary);outline-offset:2px}.account-current{flex:none}
@media(max-width:440px){.provider-row{gap:7px;padding:7px 5px}.provider-row-actions{gap:4px}.provider-row-actions button{padding:4px 5px}:global([data-slot=popover-content].account-popover){width:calc(100vw - 24px)}}
</style>
