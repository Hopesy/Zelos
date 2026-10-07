<script setup lang="ts">
import {ref,computed,watch,onBeforeUnmount} from 'vue';import {useZelos} from '@/stores/zelos';import {api,post} from '@/lib/api';import SettingsSelect from '../SettingsSelect.vue';
const zelos=useZelos(),workspace=ref(''),source=ref(''),packages=ref<any[]>([]),operation=ref<any>({}),runtime=ref<any>({}),error=ref(''),busy=ref(false),removeId=ref('');
const scope=ref('workspace'),registry=ref(''),token=ref(''),username=ref(''),development=ref(false),filterId=ref(''),filterText=ref('');
const query=ref('');
const visiblePackages=computed(()=>packages.value.filter(item=>item.source.toLowerCase().includes(query.value.trim().toLowerCase())));
const packageTitle=(source:string)=>source.replace(/^(npm:|git:|local:)/,'');
const packageKind=(source:string)=>source.startsWith('npm:')?'npm':source.startsWith('git:')?'Git':'本地';
function install(){void change({action:'install',scope:scope.value,source:source.value.trim(),installation:{...(registry.value.trim()?{registry:registry.value.trim()}:{}),...(token.value?{token:token.value}:{}),...(username.value.trim()?{username:username.value.trim()}:{}),...(source.value.startsWith('local:')?{development:scope.value==='workspace'&&development.value}:{})}});}
function editFilters(item:any){filterId.value=item.id;filterText.value=JSON.stringify(item.effective_filters||item.filters||{},null,2);}
async function saveFilters(){try{const filters=JSON.parse(filterText.value);const item=packages.value.find(item=>item.id===filterId.value);if(item?.inherited)await override(item,{filters});else await change({action:'configure',id:filterId.value,filters});if(!error.value)filterId.value='';}catch{error.value='资源筛选需要使用有效的 JSON 对象';}}
async function override(item:any,value:any){const version=epoch;busy.value=true;error.value='';try{await post(`/workspaces/${workspace.value}/plugins/override`,{id:item.id,...value});if(version===epoch)await load();}catch(e){if(version===epoch)error.value=(e as Error).message;}finally{if(version===epoch)busy.value=false;}}
const spaces=computed(()=>zelos.workspaces.filter(space=>!space.archived_at&&!space.deleted_at));const working=computed(()=>busy.value||operation.value.status==='running');let epoch=0;
watch(spaces,values=>{if(!values.some(space=>space.id===workspace.value))workspace.value=values[0]?.id||'';},{immediate:true});
async function load(){const id=workspace.value,version=epoch;if(!id)return;try{const result=await api<any>(`/workspaces/${id}/plugins`);if(version===epoch){packages.value=result.packages;operation.value=result.operation;runtime.value=result.runtime||{};}}catch(e){if(version===epoch)error.value=(e as Error).message;}}
watch([workspace,()=>zelos.user?.id],()=>{epoch++;busy.value=false;packages.value=[];operation.value={};runtime.value={};error.value='';removeId.value='';token.value='';filterId.value='';void load();},{immediate:true});
const timer=setInterval(()=>{if(operation.value.status==='running')void load();},1000);onBeforeUnmount(()=>{epoch++;clearInterval(timer);});
async function change(value:any){if(!workspace.value)return;const version=epoch;busy.value=true;error.value='';try{await post(`/workspaces/${workspace.value}/plugins`,{...value,idempotencyKey:crypto.randomUUID()});if(version!==epoch)return;source.value='';token.value='';removeId.value='';await load();}catch(e){if(version===epoch)error.value=(e as Error).message;}finally{if(version===epoch)busy.value=false;}}
async function cancel(){try{await post(`/workspaces/${workspace.value}/plugins/cancel`,{id:operation.value.id});await load();}catch(e){error.value=(e as Error).message;}}
const resourceCount=(item:any)=>Object.entries(item.metadata?.resources||{}).filter(([,value])=>Array.isArray(value)&&value.length).map(([key,value])=>`${(value as any[]).length} ${{extensions:'扩展',skills:'技能',prompts:'模板',themes:'终端主题'}[key]||key}`).join(' · ');
</script>
<template>
  <section class="extension-packages">
    <div class="extension-heading plugin-section-heading">
      <div><h2>扩展包</h2><p>安装扩展、技能和提示模板，在工作空间中使用。</p></div>
      <div class="package-workspace"><Icon name="Folder" :size="15"/><SettingsSelect v-model="workspace" label="插件工作空间" :options="spaces.map(space=>({value:space.id,label:space.name}))" :disabled="working"/></div>
    </div>

    <section class="package-install-panel" aria-label="安装扩展包">
      <div class="package-install-heading"><h3><Icon name="Package" :size="16"/>安装扩展包</h3><SettingsSelect v-model="scope" label="安装范围" :options="[{value:'workspace',label:'当前工作空间'},{value:'personal',label:'个人 · 同类空间通用'}]" :disabled="working"/></div>
      <form class="package-install" @submit.prevent="install">
        <input v-model="source" aria-label="插件包来源" placeholder="npm:包名、git:仓库地址 或 local:相对路径" :disabled="working" spellcheck="false"/>
        <button class="primary" :disabled="working||!workspace||!source.trim()"><Icon name="Plus" :size="14"/>安装</button>
      </form>
      <details class="package-options install-options">
        <summary><Icon name="ChevronRight" :size="13"/>安装选项<span>私有仓库与开发模式</span></summary>
        <div class="package-options-body">
          <div class="package-options-grid">
            <label>npm 仓库<input v-model="registry" placeholder="https://registry.npmjs.org" :disabled="working"/></label>
            <label>访问令牌<input v-model="token" type="password" autocomplete="new-password" placeholder="私有 npm / Git 仓库" :disabled="working"/></label>
            <label v-if="source.startsWith('git:')">Git 用户名<input v-model="username" placeholder="oauth2" :disabled="working"/></label>
          </div>
          <label v-if="source.startsWith('local:')&&scope==='workspace'" class="package-development"><input v-model="development" type="checkbox" :disabled="working"/>开发模式：运行或重新加载时读取源文件</label>
          <p>本地路径相对于当前空间，默认保存独立快照。令牌加密保存，仅用于安装和更新。</p>
          <p>个人包在同类空间间继承，项目同来源包优先。更新或移除个人包作用于全部同类空间；开关和资源规则仅影响当前空间。</p>
          <p>默认权限下，代码插件首次运行会在消息流中请求允许；更新版本后重新授权。</p>
        </div>
      </details>
    </section>

    <div v-if="operation.status==='running'" class="package-progress" role="status"><Icon name="LoaderCircle" :size="16"/><span>正在{{operation.request?.action==='remove'?'移除':operation.request?.action==='install'?'安装':'更新'}}扩展包…</span><button @click="cancel">取消</button></div>
    <p v-if="error||['failed','interrupted'].includes(operation.status)" class="package-error" role="alert">{{error||operation.error}}</p>

    <div class="package-list-heading"><h3>已安装<span>{{packages.length}}</span></h3><div v-if="packages.length" class="package-search"><Icon name="Search" :size="14"/><input v-model="query" aria-label="搜索扩展包" placeholder="搜索扩展包"/></div></div>
    <div v-if="visiblePackages.length" class="package-list">
      <article v-for="item in visiblePackages" :key="item.id" :class="{inactive:!item.effective_enabled||item.shadowed}">
        <span class="package-icon"><Icon name="Package" :size="18"/></span>
        <div class="package-name"><strong :title="item.source">{{packageTitle(item.source)}}</strong><small><span class="package-kind">{{packageKind(item.source)}}</span><span>{{item.inherited?'个人继承':'当前空间'}}</span><span>{{item.metadata?.restoreRequired?'需要重新安装':resourceCount(item)||'已安装'}}</span><span v-if="item.shadowed">项目包已覆盖</span><span v-else-if="!item.effective_enabled">已停用</span><span v-if="item.metadata?.development">开发模式</span></small></div>
        <div class="package-row-actions">
          <button class="package-toggle" role="switch" :aria-checked="!!(item.effective_enabled&&!item.shadowed)" :aria-label="(item.effective_enabled?'停用':'启用')+item.source" :disabled="working||item.metadata?.restoreRequired||item.shadowed" @click="item.inherited?override(item,{enabled:!item.effective_enabled}):change({action:'enable',id:item.id,enabled:!item.enabled})"><span/></button>
          <span class="package-action-divider"/>
          <button class="package-action" :class="{selected:filterId===item.id}" :aria-label="'配置资源 '+item.source" :aria-expanded="filterId===item.id" title="配置资源" :disabled="working" @click="filterId===item.id?filterId='':editFilters(item)"><Icon name="SlidersHorizontal" :size="15"/></button>
          <button v-if="item.inherited&&(item.override_enabled!==null||item.override_filters!==null)" class="package-action" title="恢复继承" :aria-label="'恢复继承 '+item.source" :disabled="working" @click="override(item,{enabled:null,filters:null})"><Icon name="RotateCcw" :size="15"/></button>
          <button class="package-action" :title="item.metadata?.restoreRequired?'重新安装':'更新扩展包'" :aria-label="(item.metadata?.restoreRequired?'重新安装 ':'更新 ')+item.source" :disabled="working" @click="change({action:'update',id:item.id})"><Icon name="RefreshCw" :size="15"/></button>
          <button class="package-action package-delete" :disabled="working" :aria-label="'移除'+item.source" title="移除扩展包" @click="removeId=removeId===item.id?'':item.id"><Icon name="Trash2" :size="15"/></button>
        </div>
        <div v-if="removeId===item.id" class="package-remove"><span>{{item.inherited?'从所有同类空间移除此个人插件及安装文件？':'移除此扩展包及其安装文件？'}}</span><button :disabled="working" @click="removeId=''">取消</button><button class="danger" :disabled="working" @click="change({action:'remove',id:item.id})">移除</button></div>
        <div v-if="filterId===item.id" class="package-resource-editor">
          <div class="package-editor-heading"><h4>包内资源</h4><button aria-label="关闭资源规则" @click="filterId=''" :disabled="working"><Icon name="X" :size="14"/></button></div>
          <label>资源规则 JSON<textarea v-model="filterText" rows="5" spellcheck="false" aria-label="包内资源规则" :disabled="working"/></label>
          <p>用 extensions、skills、prompts、themes 路径列表筛选，支持通配符及 !、+、-。空对象恢复全部资源；autoload: false 仅加载选中资源。</p>
          <div class="package-editor-actions"><button :disabled="working" @click="filterId=''">取消</button><button class="primary" :disabled="working" @click="saveFilters">保存资源选择</button></div>
        </div>
      </article>
    </div>
    <div v-else-if="!working" class="package-empty"><span class="package-empty-icon"><Icon :name="query?'Search':'Package'" :size="23"/></span><p>{{query?'没有匹配的扩展包':'这个空间还没有扩展包'}}</p><small>{{query?'换个关键词试试':'在上方输入包来源，安装后即可使用。'}}</small></div>

    <details class="package-compatibility">
      <summary><Icon name="ListChecks" :size="15"/><strong>运行与兼容报告</strong><span>{{runtime.checkedAt?new Date(runtime.checkedAt).toLocaleString():'尚未加载'}}</span><Icon name="ChevronRight" :size="13" class="report-arrow"/></summary>
      <div class="package-report-body">
        <template v-if="runtime.version">
          <p>Pi {{runtime.sdkVersion}} · {{runtime.target==='cloud'?'云端空间':'本地空间'}} · {{runtime.platform}} / {{runtime.architecture}} · Node {{runtime.node}}</p>
          <p>{{runtime.network}}。{{runtime.filesystem}}。</p>
          <article v-for="item in runtime.extensions" :key="item.path" class="capability-entry"><strong>{{item.name}}</strong><p>{{item.tools.length}} 个工具 · {{item.commands.length}} 个命令<template v-if="item.flags.length"> · {{item.flags.length}} 个参数</template></p><p v-for="(line,index) in [...item.adaptations,...item.conditions]" :key="index">{{line}}</p><p v-if="item.terminal.length" class="package-error">需适配的终端接口：{{item.terminal.join('、')}}</p><p v-if="item.flags.length">参数：{{item.flags.map((flag:any)=>`${flag.name} (${flag.type}，${flag.configured?'已配置':'默认值'})`).join(' · ')}}</p></article>
          <p v-for="(item,index) in runtime.errors" :key="index" class="package-error">{{item.message}}</p>
          <ul><li v-for="line in runtime.contracts" :key="line">{{line}}</li></ul>
          <p>显示上次加载时的环境和接口状态；外部依赖以实际运行结果为准。</p>
        </template>
        <p v-else>在会话首次加载插件后，这里会显示运行环境、能力适配、参数及加载错误。</p>
      </div>
    </details>
  </section>
</template>
<style scoped>
.extension-packages { max-width:960px; margin:0 auto; color:var(--wb-text); }
.extension-heading { margin-bottom:20px; }
.package-workspace { display:flex; align-items:center; gap:8px; min-width:0; flex:0 1 230px; color:var(--wb-secondary); }
.package-workspace :deep(.settings-select) { min-width:0; flex:1; }
h3,h4 { margin:0; font-size:13px; font-weight:600; }
button { display:inline-flex; align-items:center; justify-content:center; gap:5px; border:1px solid transparent; border-radius:7px; padding:6px 10px; color:inherit; cursor:pointer; font-size:12px; white-space:nowrap; }
button:hover:not(:disabled) { background:var(--wb-hover); }
button:disabled { opacity:.4; cursor:default; }
button:focus-visible,summary:focus-visible { outline:2px solid var(--wb-secondary); outline-offset:2px; }
button.primary { background:var(--wb-text); color:var(--wb-canvas); padding:7px 13px; }
button.primary:hover:not(:disabled) { opacity:.85; }
input,textarea { color:var(--wb-text); }
.package-install-panel { border:1px solid var(--wb-line); border-radius:12px; padding:16px 18px 0; background:var(--wb-canvas); }
.package-install-heading { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:12px; }
.package-install-heading h3 { display:flex; align-items:center; gap:8px; flex-shrink:0; }
.package-install-heading :deep(.settings-select) { width:190px; height:30px; min-height:30px; font-size:11px; }
.package-install { display:flex; gap:8px; align-items:center; padding:5px; border:1px solid var(--wb-line); border-radius:8px; background:var(--wb-surface); }
.package-install:focus-within { outline:2px solid var(--ring); border-color:var(--wb-secondary); }
.package-install input { flex:1; min-width:0; padding:6px 7px; border:0; outline:0; background:transparent; font-size:12px; }
.package-options { color:var(--wb-secondary); font-size:12px; }
.package-options summary { display:flex; align-items:center; gap:6px; padding:12px 0; list-style:none; cursor:pointer; font-size:11px; }
.package-options summary span { margin-left:auto; color:var(--wb-tertiary); font-size:10px; }
summary::-webkit-details-marker { display:none; }
.package-options[open] summary>svg,.package-compatibility[open] .report-arrow { transform:rotate(90deg); }
.package-options-body { display:grid; gap:10px; padding:2px 0 15px; }
.package-options-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }
.package-options label,.package-resource-editor label { display:grid; gap:6px; min-width:0; font-size:11px; }
.package-options input:not([type=checkbox]),.package-resource-editor textarea { width:100%; min-width:0; padding:8px 10px; border:1px solid var(--wb-line); border-radius:7px; background:var(--wb-surface); }
.package-options input:focus-visible,.package-resource-editor textarea:focus-visible { outline:2px solid var(--ring); border-color:var(--wb-secondary); }
.package-options p,.package-resource-editor p { margin:0; font-size:11px; line-height:1.7; color:var(--wb-tertiary); }
.package-options .package-development { display:flex; align-items:center; gap:7px; }
.package-development input { accent-color:var(--wb-text); width:14px; height:14px; }
.package-progress { display:flex; align-items:center; gap:8px; padding:12px 0; font-size:12px; }
.package-progress>svg { animation:package-spin 1s linear infinite; }
.package-progress button { margin-left:auto; }
.package-error { font-size:12px; color:var(--z-danger); line-height:1.7; overflow-wrap:anywhere; margin:10px 0; }
.package-list-heading { display:flex; align-items:center; justify-content:space-between; gap:12px; margin:22px 0 10px; }
.package-list-heading h3 { display:flex; gap:7px; align-items:center; white-space:nowrap; }
.package-list-heading h3 span { font-size:11px; font-weight:400; color:var(--wb-tertiary); }
.package-search { display:flex; align-items:center; gap:7px; max-width:210px; min-width:0; padding:6px 9px; border:1px solid var(--wb-line); border-radius:7px; color:var(--wb-tertiary); }
.package-search input { width:100%; min-width:0; font-size:11px; background:transparent; outline:0; }
.package-search:focus-within { outline:2px solid var(--ring); }
.package-list { border:1px solid var(--wb-line); border-radius:11px; overflow:hidden; background:var(--wb-canvas); }
.package-list>article { display:grid; grid-template-columns:34px minmax(0,1fr) auto; align-items:center; gap:12px; padding:15px; }
.package-list>article+article { border-top:1px solid var(--wb-line); }
.package-icon,.package-empty-icon { display:grid; place-items:center; width:34px; height:34px; background:var(--wb-panel); border-radius:8px; color:var(--wb-secondary); }
.package-name { min-width:0; }
.package-name strong { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:13px; font-weight:550; }
.package-name small { display:flex; align-items:center; flex-wrap:wrap; gap:4px 9px; font-size:10px; color:var(--wb-tertiary); margin-top:5px; line-height:1.5; }
.package-kind { padding:1px 5px; background:var(--wb-panel); border-radius:4px; }
.package-row-actions { display:flex; align-items:center; gap:3px; }
.package-action { width:28px; height:28px; padding:0; color:var(--wb-secondary); }
.package-action.selected { background:var(--wb-panel); color:var(--wb-text); }
.package-delete:hover:not(:disabled) { color:var(--z-danger); background:var(--z-danger-soft); }
.package-action-divider { height:14px; width:1px; background:var(--wb-line); margin:0 6px; }
.package-toggle { display:block; flex:none; width:29px; height:18px; border:0; border-radius:20px; padding:3px; background:var(--wb-line); }
.package-toggle span { display:block; width:12px; height:12px; border-radius:50%; background:var(--wb-canvas); transition:transform .15s; }
.package-toggle[aria-checked=true],.package-toggle[aria-checked=true]:hover:not(:disabled) { background:var(--wb-text); }
.package-toggle[aria-checked=true] span { transform:translateX(11px); }
.package-remove,.package-resource-editor { grid-column:1/-1; padding:12px; border-radius:8px; background:var(--wb-panel); }
.package-remove { display:flex; align-items:center; gap:8px; font-size:12px; }
.package-remove span { flex:1; line-height:1.6; }
button.danger { background:var(--z-danger-soft); color:var(--z-danger); }
.package-resource-editor { display:grid; gap:10px; }
.package-editor-heading { display:flex; justify-content:space-between; align-items:center; }
.package-editor-heading button { padding:4px; }
.package-resource-editor textarea { resize:vertical; font:12px/1.6 ui-monospace,Consolas,monospace; }
.package-editor-actions { display:flex; justify-content:flex-end; gap:6px; }
.package-empty { display:grid; justify-items:center; gap:8px; padding:30px 16px; border:1px dashed var(--wb-line); border-radius:11px; text-align:center; color:var(--wb-secondary); }
.package-empty-icon { width:42px; height:42px; border-radius:11px; margin-bottom:4px; }
.package-empty p { font-size:13px; margin:0; }
.package-empty small { font-size:11px; color:var(--wb-tertiary); }
.package-compatibility { margin-top:18px; border:1px solid var(--wb-line); border-radius:10px; font-size:12px; color:var(--wb-secondary); }
.package-compatibility summary { display:flex; align-items:center; gap:8px; padding:12px 14px; cursor:pointer; list-style:none; }
.package-compatibility summary strong { font-size:12px; font-weight:500; }
.package-compatibility summary span { margin-left:auto; font-size:10px; color:var(--wb-tertiary); }
.package-report-body { padding:0 14px 14px; line-height:1.8; font-size:11px; overflow-wrap:anywhere; }
.package-report-body p { margin:6px 0; }
.package-report-body ul { padding-left:18px; }
.capability-entry { padding:10px 0; border-top:1px solid var(--wb-line); }
.capability-entry strong { color:var(--wb-text); }
@keyframes package-spin { to { transform:rotate(360deg); } }
@media(max-width:740px) { .extension-heading { align-items:flex-start; flex-wrap:wrap; } .package-workspace { flex:0 1 210px; } .package-list>article { grid-template-columns:32px minmax(0,1fr); gap:10px; padding:12px; } .package-row-actions { grid-column:2; justify-content:flex-end; } }
@media(max-width:480px) { .package-workspace { flex-basis:100%; } .package-install-panel { padding:12px 12px 0; } .package-install-heading { flex-wrap:wrap; gap:10px; } .package-install-heading :deep(.settings-select) { width:100%; } .package-options-grid { grid-template-columns:1fr; } .package-options summary span { display:none; } .package-remove { flex-wrap:wrap; justify-content:flex-end; } .package-remove span { flex-basis:100%; } .package-compatibility summary { flex-wrap:wrap; } .package-compatibility summary span { width:100%; order:1; margin-left:23px; } .package-compatibility summary .report-arrow { margin-left:auto; } }
@media(prefers-reduced-motion:reduce) { .package-progress>svg { animation:none; } .package-toggle span { transition:none; } }
</style>
