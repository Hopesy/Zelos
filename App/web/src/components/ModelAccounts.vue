<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue';
import {useZelos,type Task} from '@/stores/zelos';
import {api,post,remove} from '@/lib/api';
import AppSelect from './AppSelect.vue';
import ProviderMark from './ProviderMark.vue';
import {Popover,PopoverContent,PopoverAnchor} from './ui/popover';
import {Select,SelectTrigger,SelectContent,SelectItem} from './ui/select';
type Provider={id:string;name:string;methods:{type:string;label:string}[];connected:boolean;authType?:string;capabilities?:string[];session?:boolean;ready?:boolean};
type AccountModel={id:string;name:string;type?:string};
const props=defineProps<{taskId?:string}>();
const zelos=useZelos(),providers=ref<Provider[]>([]),selected=ref(''),models=ref<AccountModel[]>([]),picked=ref<string[]>([]),query=ref(''),expanded=ref(false),busy=ref(false),error=ref(''),flow=ref<any>(null),answer=ref('');
const current=computed(()=>providers.value.find(p=>p.id===selected.value)),filtered=computed(()=>models.value.filter(m=>(m.id+' '+m.name).toLowerCase().includes(query.value.toLowerCase())));
const emit=defineEmits<{custom:[];selected:[]}>();
const task=computed(()=>zelos.tasks.find(task=>task.id===props.taskId));
const locked=computed(()=>!!current.value?.session&&(!current.value.ready||['running','queued','waiting'].includes(task.value?.status||'')));
const sessionModel=ref('');
function manage(){expanded.value=true;void catalog();}
let epoch=0,polling=false,catalogVersion=0;
const storageKey=()=>`zelos-model-login-${zelos.user?.id}`;
async function load(){const token=epoch;const value=await api<Provider[]>(props.taskId?`/tasks/${props.taskId}/model-accounts`:'/model-accounts');if(token!==epoch)return;providers.value=value;if(!value.some(p=>p.id===selected.value))selected.value=[task.value?.model_provider,zelos.modelConfig.accountProvider].find(id=>value.some(p=>p.id===id))||'';}
async function catalog(){const token=epoch,version=++catalogVersion,id=selected.value,session=current.value?.session;models.value=[];picked.value=[];sessionModel.value='';if(!id)return;try{const value=session?await api(`/tasks/${props.taskId}/model-catalog`):await api<AccountModel[]>(`/model-accounts/${encodeURIComponent(id)}/models`);if(token!==epoch||version!==catalogVersion||selected.value!==id)return;models.value=session?(value.models||[]).filter((m:any)=>m.provider===id):value;picked.value=zelos.modelConfig.accountProvider===id?[...zelos.modelConfig.modelIds]:[];sessionModel.value=task.value?.model_provider===id?task.value.model||'':'';}catch(e){if(token===epoch&&version===catalogVersion)error.value=(e as Error).message;}}
watch(selected,()=>{query.value='';error.value='';if(flow.value?.status!=='pending')flow.value=null;void catalog();});
async function acceptFlow(next:any){const token=epoch;if(next.prompt?.id!==flow.value?.prompt?.id)answer.value='';flow.value=next;if(next.provider)selected.value=next.provider;
 if(next.status==='pending')sessionStorage.setItem(storageKey(),JSON.stringify({id:next.id,taskId:current.value?.session?props.taskId:undefined}));
 else {sessionStorage.removeItem(storageKey());if(next.status==='completed'){await load();if(token!==epoch)return;await catalog();}}
}
watch([()=>zelos.user?.id,()=>props.taskId],async()=>{const token=++epoch;expanded.value=false;providers.value=[];selected.value='';models.value=[];picked.value=[];flow.value=null;answer.value='';busy.value=false;error.value='';if(!zelos.authenticated)return;
 try{await load();if(token!==epoch)return;
  const legacyKey=`zelos-plugin-model-login-${zelos.user?.id}-${props.taskId}`,legacy=props.taskId&&sessionStorage.getItem(legacyKey),saved=sessionStorage.getItem(storageKey());let pending:any;
  if(saved){try{pending=JSON.parse(saved);}catch{pending={id:saved};}}else if(legacy){pending={id:legacy,taskId:props.taskId};sessionStorage.removeItem(legacyKey);}
  if(pending?.id&&(!pending.taskId||pending.taskId===props.taskId)){flow.value={id:pending.id,status:'pending'};expanded.value=true;void poll();}
 }catch(e){if(token===epoch)error.value=(e as Error).message;}
},{immediate:true});
async function poll(){if(polling||busy.value||flow.value?.status!=='pending')return;polling=true;const token=epoch,before=flow.value;try{const value=await api(`/model-accounts/flows/${before.id}`);if(token!==epoch||flow.value!==before||busy.value)return;await acceptFlow(value);}catch(e){if(token===epoch&&flow.value===before&&!busy.value){error.value=(e as Error).message;flow.value=null;sessionStorage.removeItem(storageKey());}}finally{polling=false;}}
const timer=setInterval(()=>void poll(),800);onBeforeUnmount(()=>{epoch++;clearInterval(timer);});
async function action(fn:()=>Promise<void>){if(busy.value)return;const token=epoch;busy.value=true;error.value='';try{await fn();}catch(e){if(token===epoch)error.value=(e as Error).message;}finally{if(token===epoch)busy.value=false;}}
function login(type:string){if(locked.value||!selected.value||busy.value||flow.value?.status==='pending')return;expanded.value=true;const token=epoch,id=selected.value,session=current.value?.session;void action(async()=>{const value=await post(session?`/tasks/${props.taskId}/model-login`:`/model-accounts/${encodeURIComponent(id)}/login`,session?{provider:id,type}:{type});if(token!==epoch)return;await acceptFlow(value);expanded.value=true;});}
function submit(){if(!flow.value?.prompt)return;const token=epoch,id=flow.value.id,promptId=flow.value.prompt.id,value=answer.value;void action(async()=>{const next=await post(`/model-accounts/flows/${id}/answer`,{promptId,value});if(token===epoch){answer.value='';await acceptFlow(next);}});}
function cancel(){const token=epoch,id=flow.value?.id;if(!id)return;void action(async()=>{const next=await remove(`/model-accounts/flows/${id}`);if(token===epoch)await acceptFlow(next);});}
function logout(){if(locked.value)return;const token=epoch,id=selected.value;void action(async()=>{await remove(`/model-accounts/${encodeURIComponent(id)}`);if(token!==epoch)return;const config=await api('/models');if(token!==epoch)return;zelos.acceptModelConfig(config);await load();if(token===epoch)flow.value=null;});}
function selectModels(){if(locked.value)return;const token=epoch,id=selected.value,session=current.value?.session;void action(async()=>{if(session){const task=await post<Task>(`/tasks/${props.taskId}/model-selection`,{provider:id,model:sessionModel.value});if(token!==epoch)return;zelos.upsertTask(task);zelos.notify('当前会话模型已切换');}else{const config=await post(`/model-accounts/${encodeURIComponent(id)}/select`,{modelIds:[...picked.value]});if(token!==epoch)return;zelos.acceptModelConfig(config);emit('selected');zelos.notify('供应商模型已配置');}expanded.value=false;});}
function refreshModels(){if(locked.value)return;const token=epoch,id=selected.value,session=current.value?.session;void action(async()=>{const value=await post(session?`/tasks/${props.taskId}/model-catalog/refresh`:`/model-accounts/${encodeURIComponent(id)}/models/refresh`,{});if(token!==epoch||selected.value!==id)return;models.value=session?(value.models||[]).filter((m:any)=>m.provider===id):value.models;error.value=value.warning||'';if(!value.warning)zelos.notify('模型列表已更新');});}
</script>
<template>
 <section class="model-accounts" aria-label="供应商账号">
  <Popover v-model:open="expanded">
   <PopoverAnchor as-child><div class="provider-control">
    <Select v-model="selected" :disabled="busy||flow?.status==='pending'">
     <SelectTrigger class="account-heading" aria-label="选择模型供应商"><ProviderMark v-if="current" :provider="current.id"/><Icon v-else name="KeyRound" :size="16"/><span class="provider-label">{{current?.name||'供应商账号'}}</span></SelectTrigger>
     <SelectContent class="provider-select-popover" position="popper" align="start" :collision-padding="12">
      <SelectItem v-for="provider in providers" :key="provider.id" :value="provider.id" :text-value="provider.name" class="provider-row" :data-provider="provider.id"><ProviderMark :provider="provider.id"/><span class="provider-name">{{provider.name}}</span><small v-if="provider.connected">已连接</small></SelectItem>
      <p v-if="!providers.length" class="account-muted account-empty">暂无可用供应商</p>
     </SelectContent>
    </Select>
    <div v-if="current||flow?.status==='pending'" class="provider-control-actions">
     <button v-if="flow?.status==='pending'" type="button" @click="expanded=true">登录中</button>
     <template v-else-if="current">
      <button v-if="current.connected" type="button" :disabled="busy" :aria-label="'管理 '+current.name" title="选择模型" @click="manage"><Icon name="SlidersHorizontal" :size="14"/></button>
      <button v-for="method in current.methods" :key="method.type" type="button" :data-auth-method="method.type" :title="method.label" :aria-label="current.name+' · '+method.label" :disabled="busy||locked" @click="login(method.type)">{{method.type==='oauth'?'登录':'Key'}}</button>
     </template>
    </div>
   </div></PopoverAnchor>
   <PopoverContent class="account-popover" align="start" aria-label="供应商账号" :collision-padding="12">
    <header class="account-popover-heading"><ProviderMark v-if="current" :provider="current.id"/><b>{{current?.name||'供应商账号'}}</b><button type="button" class="account-close" aria-label="关闭供应商账号" @click="expanded=false"><Icon name="X" :size="15"/></button></header>
    <div class="account-body">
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
  <div v-if="zelos.modelConfig.accountProvider" class="account-current"><span>{{zelos.modelConfig.modelIds.join(' · ')}}</span><button type="button" @click="emit('custom');expanded=false">使用自定义接口</button></div>
   </PopoverContent>
  </Popover>
  <p v-if="error&&!expanded" class="account-error" role="alert">{{error}}</p>
 </section>
</template>
<style scoped>
.model-accounts{min-width:0;font-size:12px}
.provider-control{display:flex;align-items:center;min-width:0;min-height:40px;border:1px solid var(--wb-line);border-radius:9px;background:var(--wb-canvas);padding-right:5px}
.account-heading{flex:1;min-width:0;width:auto;height:38px;border:0;background:transparent;border-radius:8px;padding:8px 10px;gap:8px;font-size:12px}
.provider-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;text-align:left;font-weight:500}
.provider-control-actions{display:flex;align-items:center;gap:2px;flex:none;border-left:1px solid var(--wb-line);padding-left:4px}
.provider-control-actions button{display:flex;align-items:center;justify-content:center;min-width:27px;height:26px;border-radius:5px;padding:0 5px;font-size:11px;white-space:nowrap;color:var(--wb-secondary)}
.provider-control-actions button:hover:not(:disabled){background:var(--wb-panel);color:var(--wb-text)}
button:disabled{opacity:.45;cursor:not-allowed}button:focus-visible{outline:2px solid var(--wb-secondary);outline-offset:1px}
:global([data-slot=select-content].provider-select-popover){width:268px;min-width:0;max-width:calc(100vw - 24px)}
:global(.provider-select-popover [role=option]){font-size:12px;min-height:36px}
.provider-name{max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.provider-row small{font-size:10px;color:var(--wb-tertiary)}
:global([data-slot=popover-content].account-popover){width:340px;max-width:calc(100vw - 24px);max-height:min(540px,var(--reka-popover-content-available-height));padding:0;gap:0;overflow:hidden;display:flex;flex-direction:column}
.account-popover-heading{display:flex;align-items:center;gap:8px;padding:11px 12px;border-bottom:1px solid var(--wb-line);flex:none}.account-popover-heading>b{flex:1;min-width:0;font-size:13px;font-weight:550;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.account-close{display:grid;place-items:center;width:25px;height:25px;border-radius:6px;color:var(--wb-secondary)}.account-close:hover{background:var(--wb-hover)}
.account-body{padding:12px;overflow-y:auto;min-height:0;display:grid;gap:12px}.account-actions{display:flex;justify-content:space-between;align-items:center;gap:8px}
.account-body button,.account-current button{border:1px solid var(--wb-line);padding:6px 9px;border-radius:6px;font-size:11px}.account-body button:not(:disabled):hover,.account-current button:hover{background:var(--wb-hover)}
.account-muted,.account-actions small,.account-current{font-size:11px;color:var(--wb-tertiary);margin:0;line-height:1.6}.account-error{font-size:11px;color:var(--wb-danger,#b33);overflow-wrap:anywhere;line-height:1.6;margin:5px 0 0}
.account-login{font-size:12px;line-height:1.6;overflow-wrap:anywhere;display:grid;gap:8px}.account-login p{margin:0;display:grid;gap:4px}.account-login a{display:inline-flex;align-items:center;gap:4px;color:var(--wb-text);text-decoration:underline;text-underline-offset:3px}.account-login small{color:var(--wb-tertiary)}.account-login form{display:grid;gap:8px}.account-login code{font-size:15px;letter-spacing:2px}
.credential-json{width:100%;border:1px solid var(--wb-line);border-radius:7px;background:var(--wb-surface);padding:9px;font:11px/1.5 monospace;resize:vertical;min-height:90px}
.account-models{display:grid;gap:8px}.account-model-search{position:relative;min-width:0}.account-model-search input{padding-right:38px}.account-model-search button{position:absolute;right:4px;top:50%;transform:translateY(-50%);display:grid;place-items:center;padding:6px;border:0}
.account-model-list{max-height:220px;overflow:auto;border:1px solid var(--wb-line);border-radius:7px}.account-model-list label{display:flex;gap:8px;align-items:center;padding:8px 9px;font-size:12px;min-width:0}.account-model-list label:hover{background:var(--wb-hover)}.account-model-list span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.account-model-list input{width:14px;height:14px;min-height:0;padding:0;margin:0;flex:none;accent-color:var(--wb-text)}
.account-current{display:flex;align-items:center;gap:8px;border-top:1px solid var(--wb-line);padding:10px 12px;flex:none}.account-current span{flex:1;min-width:0;overflow-wrap:anywhere}.account-current button{color:var(--wb-text);flex:none}
.account-empty{padding:14px}
@media(max-width:380px){.account-current{flex-direction:column;align-items:stretch}}
</style>
