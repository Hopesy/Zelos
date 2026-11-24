<script setup lang="ts">
import CapabilityResources from './CapabilityResources.vue';
import {ref,computed,watch,onBeforeUnmount} from 'vue';import {useZelos} from '@/stores/zelos';import {api,post} from '@/lib/api';
const zelos=useZelos(),source=ref(''),packages=ref<any[]>([]),operation=ref<any>({}),runtimes=ref<any[]>([]),cleanup=ref<any[]>([]),error=ref(''),busy=ref(false),removeId=ref('');
const registry=ref(''),token=ref(''),username=ref(''),filterId=ref(''),filterText=ref('');
const importOpen=ref(false),importing=ref(false),importError=ref(''),importName=ref(''),importBundle=ref<{entry:string;files:{path:string;data:string}[]}|null>(null),fileInput=ref<HTMLInputElement>(),folderInput=ref<HTMLInputElement>();
const query=ref(''),installOpen=ref(false),developerOpen=ref(false);
const visiblePackages=computed(()=>packages.value.filter(item=>item.source.toLowerCase().includes(query.value.trim().toLowerCase())));
const packageTitle=(source:string)=>source.replace(/^(npm:|git:|local:)/,'');
const packageKind=(source:string)=>source.startsWith('npm:')?'npm':source.startsWith('git:')?'Git':'本地';
const installation=()=>({...registry.value.trim()?{registry:registry.value.trim()}:{},...token.value?{token:token.value}:{},...username.value.trim()?{username:username.value.trim()}:{}});
async function install(){if(await change({action:'install',source:source.value.trim(),installation:installation()}))installOpen.value=false;}
function editFilters(item:any){filterId.value=item.id;filterText.value=JSON.stringify(item.filters||{},null,2);}
async function saveFilters(){try{const filters=JSON.parse(filterText.value);if(await change({action:'configure',id:filterId.value,filters}))filterId.value='';}catch{error.value='资源筛选需要使用有效的 JSON 对象';}}
const working=computed(()=>busy.value||operation.value.status==='running');let epoch=0,loadVersion=0;
async function load(){const version=epoch,request=++loadVersion;if(!zelos.user)return;try{const result=await api<any>('/plugins');if(version===epoch&&request===loadVersion){packages.value=result.packages;operation.value=result.operation;runtimes.value=result.runtimes||[];cleanup.value=result.cleanup||[];}}catch(e){if(version===epoch&&request===loadVersion)error.value=(e as Error).message;}}
watch(()=>zelos.user?.id,()=>{epoch++;busy.value=false;packages.value=[];operation.value={};runtimes.value=[];cleanup.value=[];error.value='';removeId.value='';source.value='';registry.value='';username.value='';token.value='';filterId.value='';filterText.value='';installOpen.value=false;developerOpen.value=false;importOpen.value=false;importBundle.value=null;void load();},{immediate:true});
const cleanupDevices=computed(()=>new Set(cleanup.value.map(item=>item.device_id)).size);
let ticks=0;const timer=setInterval(()=>{if(operation.value.status==='running'||cleanup.value.length&&++ticks%30===0)void load();},1000);onBeforeUnmount(()=>{epoch++;clearInterval(timer);});
async function change(value:any){if(working.value||!zelos.requireLogin())return false;const version=epoch;busy.value=true;error.value='';try{await post('/plugins',{...value,idempotencyKey:crypto.randomUUID()});if(version!==epoch)return false;source.value='';token.value='';removeId.value='';await load();return true;}catch(e){if(version===epoch)error.value=(e as Error).message;return false;}finally{if(version===epoch)busy.value=false;}}
async function cancel(){try{await post('/plugins/cancel',{id:operation.value.id});await load();}catch(e){error.value=(e as Error).message;}}
async function selectLocal(event:Event){
 const input=event.target as HTMLInputElement,list=[...input.files||[]],version=epoch;input.value='';if(!list.length)return;
 importing.value=true;importError.value='';importBundle.value=null;
 try{
  const folder=!!list[0]!.webkitRelativePath,files=list.filter(file=>!(file.webkitRelativePath||file.name).split('/').some(part=>['node_modules','.git','.npmrc','.env'].includes(part)));
  if(!files.length||files.length>4096||files.reduce((sum,file)=>sum+file.size,0)>32*1024*1024)throw Error('请选择不含依赖和缓存的扩展源文件，合计不超过 32 MB');
  const encoded=[];
  for(const file of files){const bytes=new Uint8Array(await file.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));encoded.push({path:folder?file.webkitRelativePath.split('/').slice(1).join('/'):file.name,data:btoa(binary)});}
  if(version!==epoch)return;importName.value=folder?list[0]!.webkitRelativePath.split('/')[0]!:list[0]!.name;importBundle.value={entry:folder?'.':files[0]!.name,files:encoded};
 }catch(e){if(version===epoch)importError.value=(e as Error).message;}finally{if(version===epoch)importing.value=false;}
}
async function importLocal(){if(!importBundle.value||importing.value)return;if(await change({action:'install',source:'local:'+importName.value,bundle:importBundle.value,installation:installation()})){importOpen.value=false;importBundle.value=null;}else importError.value=error.value;}
const resourceCount=(item:any)=>[...Object.entries(item.metadata?.resources||{}).filter(([,value])=>Array.isArray(value)&&value.length).map(([key,value])=>`${(value as any[]).length} ${{extensions:'扩展',skills:'技能',prompts:'模板',themes:'主题资源'}[key]||key}`),...(item.metadata?.contributions?.scenes?.length?[`${item.metadata.contributions.scenes.length} 场景`]:[]),...(item.metadata?.contributions?.activation==='on-demand'?['按需加载']:[])].join(' · ');
</script>
<template>
  <section class="extension-packages">
    <div class="extension-heading plugin-section-heading">
      <div><h2>扩展包</h2><p>安装额外能力，所有工作空间均可使用。</p></div><Button class="package-add" :disabled="working" @click="installOpen=true"><Icon name="Plus" :size="15"/>添加扩展包</Button>
    </div>

    <Modal v-model:open="installOpen" title="添加扩展包"><section class="package-install-panel" aria-label="安装扩展包">
      <div class="package-install-heading"><h3><Icon name="Package" :size="16"/>安装扩展包</h3><button :disabled="working" @click="importError='';installOpen=false;importOpen=true"><Icon name="FolderOpen" :size="14"/>导入本地包</button></div>
      <form class="package-install" @submit.prevent="install">
        <input v-model="source" aria-label="插件包来源" placeholder="npm:包名 或 git:仓库地址" :disabled="working" spellcheck="false"/>
        <button class="primary" :disabled="working||!source.trim()"><Icon name="Plus" :size="14"/>安装</button>
      </form>
      <details class="package-options install-options">
        <summary><Icon name="ChevronRight" :size="13"/>安装选项<span>私有仓库认证</span></summary>
        <div class="package-options-body">
          <div class="package-options-grid">
            <label>npm 仓库<input v-model="registry" placeholder="https://registry.npmjs.org" :disabled="working"/></label>
            <label>访问令牌<input v-model="token" type="password" autocomplete="new-password" placeholder="私有 npm / Git 仓库" :disabled="working"/></label>
            <label v-if="source.startsWith('git:')">Git 用户名<input v-model="username" placeholder="oauth2" :disabled="working"/></label>
          </div>
          <p>令牌加密保存，仅用于安装和更新。导入的本地包保存源文件副本。</p>
          <p>默认权限下，代码插件首次运行会在消息流中请求允许；更新版本后重新授权。</p>
        </div>
      </details>
    </section></Modal>

    <div v-if="operation.status==='running'" class="package-progress" role="status"><Icon name="LoaderCircle" :size="16"/><span>正在{{operation.request?.action==='remove'?'移除':operation.request?.action==='install'?'安装':'更新'}}扩展包…</span><button @click="cancel">取消</button></div>
    <p v-if="error||['failed','interrupted'].includes(operation.status)" class="package-error" role="alert">{{error||operation.error}}</p>
    <p v-if="cleanup.length" class="package-progress" role="status">{{cleanupDevices}} 台设备的扩展缓存待清理，设备上线后自动重试。</p>

    <div class="package-list-heading"><h3>已安装<span>{{packages.length}}</span></h3><div v-if="packages.length" class="package-search"><Icon name="Search" :size="14"/><input v-model="query" aria-label="搜索扩展包" placeholder="搜索扩展包"/></div></div>
    <div v-if="visiblePackages.length" class="package-list">
      <article v-for="item in visiblePackages" :key="item.id" :class="{inactive:!item.enabled}">
        <span class="package-icon"><Icon name="Package" :size="18"/></span>
        <div class="package-name"><strong :title="item.source">{{packageTitle(item.source)}}</strong><small><span class="package-kind">{{packageKind(item.source)}}</span><span>{{item.metadata?.restoreRequired?'需要重新安装':resourceCount(item)||'已安装'}}</span><span v-if="!item.enabled">已停用</span></small></div>
        <div class="package-row-actions">
          <button class="package-toggle" role="switch" :aria-checked="!!item.enabled" :aria-label="(item.enabled?'停用':'启用')+item.source" :disabled="working||item.metadata?.restoreRequired" @click="change({action:'enable',id:item.id,enabled:!item.enabled})"><span/></button>
          <span class="package-action-divider"/>
          <button class="package-action" :title="item.metadata?.restoreRequired?'重新安装':'更新扩展包'" :aria-label="(item.metadata?.restoreRequired?'重新安装 ':'更新 ')+item.source" :disabled="working" @click="change({action:'update',id:item.id})"><Icon name="RefreshCw" :size="15"/></button>
          <button class="package-action package-delete" :disabled="working" :aria-label="'移除'+item.source" title="移除扩展包" @click="removeId=removeId===item.id?'':item.id"><Icon name="Trash2" :size="15"/></button>
        </div>
        <div v-if="removeId===item.id" class="package-remove"><span>移除此扩展包？所有工作空间将停止使用。</span><button :disabled="working" @click="removeId=''">取消</button><button class="danger" :disabled="working" @click="change({action:'remove',id:item.id})">移除</button></div>
      </article>
    </div>
    <div v-else-if="!working" class="package-empty"><span class="package-empty-icon"><Icon :name="query?'Search':'Package'" :size="23"/></span><p>{{query?'没有匹配的扩展包':'还没有安装扩展包'}}</p><small>{{query?'换个关键词试试':'安装一次，即可在所有工作空间使用。'}}</small></div>

    <button class="package-developer-link" @click="developerOpen=true"><Icon name="Code2" :size="14"/>开发者工具</button><Modal v-model:open="developerOpen" title="扩展包开发者工具"><section class="package-developer-resources"><h3>包内资源设置</h3><div v-for="item in packages" :key="item.id"><button @click="filterId===item.id?filterId='':editFilters(item)">{{packageTitle(item.source)}}<Icon name="SlidersHorizontal" :size="14"/></button>        <div v-if="filterId===item.id" class="package-resource-editor">
          <div class="package-editor-heading"><h4>包内资源</h4><button aria-label="关闭资源规则" @click="filterId=''" :disabled="working"><Icon name="X" :size="14"/></button></div>
          <label>高级资源规则 JSON<textarea v-model="filterText" rows="5" spellcheck="false" aria-label="包内资源规则" :disabled="working"/></label>
          <p>用 extensions、skills、prompts、themes 路径列表筛选，支持通配符及 !、+、-。空对象恢复全部资源；autoload: false 仅加载选中资源。</p>
          <div class="package-editor-actions"><button :disabled="working" @click="filterId=''">取消</button><button class="primary" :disabled="working" @click="saveFilters">保存资源选择</button></div>
        </div>
</div></section><details open class="package-compatibility">
      <summary><Icon name="ListChecks" :size="15"/><strong>运行与兼容报告</strong><span>{{runtimes.length?'查看运行环境':'尚未加载'}}</span><Icon name="ChevronRight" :size="13" class="report-arrow"/></summary>
      <div class="package-report-body">
        <div v-for="runtime in runtimes" :key="runtime.target">
          <p>Pi {{runtime.sdkVersion}} · {{runtime.target==='cloud'?'云端空间':'本地空间'}} · {{runtime.platform}} / {{runtime.architecture}} · Node {{runtime.node}}</p>
          <p>{{runtime.network}}。{{runtime.filesystem}}。</p>
          <article v-for="item in runtime.extensions" :key="item.path" class="capability-entry"><strong>{{item.name}}</strong><p>{{item.tools.length}} 个工具 · {{item.commands.length}} 个命令<template v-if="item.flags.length"> · {{item.flags.length}} 个参数</template></p><p v-for="(line,index) in [...item.adaptations,...item.conditions]" :key="index">{{line}}</p><p v-if="item.terminal.length" class="package-error">需适配的终端接口：{{item.terminal.join('、')}}</p><p v-if="item.flags.length">参数：{{item.flags.map((flag:any)=>`${flag.name} (${flag.type}，${flag.configured?'已配置':'默认值'})`).join(' · ')}}</p></article>
          <p v-for="(item,index) in runtime.errors" :key="index" class="package-error">{{item.message}}</p>
          <ul><li v-for="line in runtime.contracts" :key="line">{{line}}</li></ul>
          <p>显示上次加载时的环境和接口状态；外部依赖以实际运行结果为准。</p>
        </div>
        <p v-if="!runtimes.length">在会话首次加载插件后，这里会显示运行环境、能力适配、参数及加载错误。</p>
      </div>
    </details></Modal>
    <CapabilityResources/>
    <Modal :open="importOpen" title="导入本地扩展包" @update:open="importOpen=$event">
      <div class="package-import">
        <p>选择扩展包文件夹，或单个 JavaScript / TypeScript 扩展文件。</p>
        <div class="package-import-actions"><button :disabled="importing||working" @click="folderInput?.click()"><Icon name="FolderOpen" :size="15"/>选择文件夹</button><button :disabled="importing||working" @click="fileInput?.click()"><Icon name="FileCode" :size="15"/>选择文件</button></div>
        <input ref="folderInput" type="file" webkitdirectory multiple hidden @change="selectLocal"/>
        <input ref="fileInput" type="file" accept=".ts,.js,.mjs,.cjs" hidden @change="selectLocal"/>
        <p v-if="importing">正在读取源文件…</p><p v-else-if="importBundle" class="package-import-selection"><Icon name="Package" :size="16"/><strong>{{importName}}</strong><span>{{importBundle.files.length}} 个文件</span></p>
        <p v-if="importError" class="package-error" role="alert">{{importError}}</p>
        <div class="modal-actions"><button @click="importOpen=false">取消</button><button class="primary" :disabled="!importBundle||importing||working" @click="importLocal">导入并安装</button></div>
      </div>
    </Modal>
  </section>
</template>
<style scoped>
.extension-packages { max-width:960px; margin:0 auto; color:var(--wb-text); }
.extension-heading { margin-bottom:20px; }
h3,h4 { margin:0; font-size:13px; font-weight:600; }
button:where(:not([data-slot])) { display:inline-flex; align-items:center; justify-content:center; gap:5px; border:1px solid transparent; border-radius:7px; padding:6px 10px; color:inherit; cursor:pointer; font-size:12px; white-space:nowrap; }
button:where(:not([data-slot])):hover:not(:disabled) { background:var(--wb-hover); }
button:where(:not([data-slot])):disabled { opacity:.4; cursor:default; }
button:where(:not([data-slot])):focus-visible,summary:focus-visible { outline:2px solid var(--wb-secondary); outline-offset:2px; }
.package-add:hover:not(:disabled) { opacity:.88; }
button.primary { background:var(--wb-text); color:var(--wb-canvas); padding:7px 13px; }
button.primary:hover:not(:disabled) { opacity:.85; }
input,textarea { color:var(--wb-text); }
.package-install-panel { border:1px solid var(--wb-line); border-radius:12px; padding:16px 18px 0; background:var(--wb-canvas); }
.package-install-heading { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:12px; }
.package-install-heading h3 { display:flex; align-items:center; gap:8px; flex-shrink:0; }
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
.package-import { display:grid; gap:14px; font-size:12px; color:var(--wb-secondary); }
.package-import p { margin:0; line-height:1.7; }
.package-import-actions,.package-import-selection { display:flex; align-items:center; gap:10px; }
.package-import-actions button { border-color:var(--wb-line); }
.package-import-selection { padding:12px; border-radius:8px; background:var(--wb-panel); }
.package-import-selection strong { flex:1; min-width:0; overflow-wrap:anywhere; color:var(--wb-text); }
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
.package-empty { display:grid; justify-items:center; gap:8px; padding:36px 16px; border:1px solid var(--wb-line); border-radius:12px; background:var(--wb-surface); text-align:center; color:var(--wb-secondary); }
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
@media(max-width:740px) { .extension-heading { align-items:flex-start; flex-wrap:wrap; } .package-list>article { grid-template-columns:32px minmax(0,1fr); gap:10px; padding:12px; } .package-row-actions { grid-column:2; justify-content:flex-end; } }
@media(max-width:480px) { .package-install-panel { padding:12px 12px 0; } .package-install-heading { flex-wrap:wrap; gap:10px; } .package-options-grid { grid-template-columns:1fr; } .package-options summary span { display:none; } .package-remove { flex-wrap:wrap; justify-content:flex-end; } .package-remove span { flex-basis:100%; } .package-compatibility summary { flex-wrap:wrap; } .package-compatibility summary span { width:100%; order:1; margin-left:23px; } .package-compatibility summary .report-arrow { margin-left:auto; } }
@media(prefers-reduced-motion:reduce) { .package-progress>svg { animation:none; } .package-toggle span { transition:none; } }
</style>

<style scoped>.package-developer-link{display:flex;align-items:center;gap:6px;margin:24px 0 0 auto;font-size:11px;color:var(--wb-tertiary)}.package-compatibility{max-height:60dvh;overflow:auto}.package-install-panel{margin:0;border:0;padding:0}</style>

<style scoped>.package-developer-resources h3{font-size:13px;margin-bottom:10px}.package-developer-resources>div>button{display:flex;justify-content:space-between;gap:12px;align-items:center;width:100%;padding:10px 0;font-size:12px}.package-developer-resources{max-height:40dvh;overflow:auto}.package-name small .package-kind{display:none}</style>
