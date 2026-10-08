<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { api, formatDate } from "@/lib/api";
import { useZelos } from "@/stores/zelos";
import { canUseWorkspace } from "@/lib/workspaces";
import LocalResources from './LocalResources.vue';
import McpLogin from './McpLogin.vue';
import SettingsSelect from './SettingsSelect.vue';
import { copyText } from '@/lib/clipboard';
const localImport = ref(false), hasLocalResources = !!window.zelosDesktop?.resources;
const props = defineProps<{ embedded?: boolean; filter?: string }>();

type Server = {
  id: string;
  name: string;
  target: string;
  workspaceId: string | null;
  extensionTaskId?:string;extensionActive?:boolean;
  workspaceOverrides?:{workspaceId:string;settings:{enabled?:boolean;exposure?:string;toolExposure?:Record<string,string>}}[];
  transport: string;
  endpoint: string;
  enabled: boolean;
  version: number;
  timeoutMs: number;
  secretKeys: string[];
  exposure?:string;description?:string;cwd?:string;credentialKeys?:string[];
  tools: { name: string; description?: string; inputSchema?: unknown }[];
  toolExposure?: Record<string, string>;
  capabilities?: { resources?: object };
  checkedAt: string | null;
  error: string | null;
  oauth?: { supported: boolean; status: string; authorizationUrl?: string; clientRegistration?: string; clientMetadataUrl?: string; callbackPath?: string };
};
const zelos = useZelos(),
  items = ref<Server[]>([]),
  loading = ref(false),
  busy = ref(""),
  error = ref(""),
  notice = ref("");
const editing = ref(false),
  selected = ref<Server | null>(null),
  deleting = ref<Server | null>(null),
  expanded = ref(""),
  query = ref("");
const empty = () => ({
  name: "",
  target: "auto",
  workspaceId: "",
  transport: "http",
  url: "",
  command: "npx",
  args: '["-y", "package-name@version"]',
  secrets: "{}", apiKey: "",
  exposure:'deferred',description:'',cwd:'',credentialValues:'{}',
  clientId: '', clientSecret: '', scope: '',
  clientRegistration: 'dcr', clientMetadataUrl: '',
  timeout: 60,
  replace: true,
});
const form = ref(empty());
const visibleItems = computed(() =>
  items.value.filter((item) =>
    `${item.name} ${item.endpoint}`
      .toLowerCase()
      .includes((props.filter || "").trim().toLowerCase()),
  ),
);
const workspaces = computed(() =>
  zelos.workspaces.filter(
    (space) =>
      canUseWorkspace(space) &&
      (form.value.target==='auto'||space.execution_target===form.value.target),
  ),
);
let epoch = 0,
  request: AbortController | undefined;
function cancel() {
  request?.abort();
}
function reset() {
  epoch++;
  cancel();
  loading.value = false;
  items.value = [];
  editing.value = false;
  deleting.value = null;
  selected.value = null;
  form.value = empty();
  busy.value = "";
  error.value = "";
  notice.value = "";
}
onUnmounted(reset);
watch(
  () => zelos.user?.id,
  () => {
    reset();
    void load();
  },
  { immediate: true },
);

async function load() {
  if (!zelos.authenticated) return;
  const token = epoch;
  loading.value = true;
  try {
    const data = await api<Server[]>("/mcp");
    if (token === epoch) items.value = data;
  } catch (cause) {
    if (token === epoch) error.value = (cause as Error).message;
  } finally {
    if (token === epoch) loading.value = false;
  }
}
function open(item?: Server) {
  if (!zelos.requireLogin()) return;
  selected.value = item || null;
  form.value = {
    ...empty(),
    ...(item
      ? {
          name: item.name,
          target: item.target,
          workspaceId: item.workspaceId || "",
          transport: item.transport,
          url:item.transport==='http'?item.endpoint:'', command:item.transport==='stdio'?item.endpoint:'npx',
          timeout: item.timeoutMs / 1000,
          exposure:item.exposure||'deferred',description:item.description||'',cwd:item.cwd||'',
          clientRegistration: item.oauth?.clientRegistration || 'dcr',
          clientMetadataUrl: item.oauth?.clientMetadataUrl || '',
          replace: false,
        }
      : {}),
  };
  error.value = "";
  editing.value = true;
}
function addPreset(preset?: { name: string; url: string }) {
  if (!zelos.requireLogin() || busy.value) return false;
  open();
  if (preset) Object.assign(form.value, preset);
  return true;
}
function importLocal(value: any) {
  open();
  const connection = value.connection;
  Object.assign(form.value, { name: value.name, transport: connection.transport,
    target: connection.transport === 'stdio' ? 'desktop' : 'cloud', url: connection.url || '', command: connection.command || 'npx',
    args: JSON.stringify(connection.args || [], null, 2), secrets: JSON.stringify(connection.headers || connection.env || {}, null, 2),
    clientId: connection.oauth?.clientId || '', clientSecret: connection.oauth?.clientSecret || '', scope: connection.oauth?.scope || '',
    clientRegistration: connection.oauth?.clientRegistration || 'dcr', clientMetadataUrl: connection.oauth?.clientMetadataUrl || '' });
  localImport.value = false;
}
defineExpose({ addPreset });
function json(value: string, array = false) {
  const data = JSON.parse(value || (array ? "[]" : "{}"));
  if (
    array
      ? !Array.isArray(data) || data.some((v: unknown) => typeof v !== "string")
      : !data ||
        Array.isArray(data) ||
        typeof data !== "object" ||
        Object.values(data).some((v) => typeof v !== "string")
  )
    throw Error(
      array
        ? "启动参数需要 JSON 字符串数组"
        : "请求头或环境变量需要 JSON 对象，值为字符串",
    );
  return data;
}
async function action(
  key: string,
  fn: (signal: AbortSignal) => Promise<unknown>,
  success: string,
) {
  if (busy.value || !zelos.requireLogin()) return;
  const token = epoch;
  busy.value = key;
  error.value = "";
  notice.value = "";
  request = new AbortController();
  try {
    await fn(request.signal);
    if (token !== epoch) return;
    notice.value = success;
    if (key === "save") {
      editing.value = false;
      selected.value = null;
      form.value = empty();
    }
    deleting.value = null;
  } catch (cause) {
    if (token === epoch)
      error.value = request.signal.aborted
        ? "已取消操作"
        : (cause as Error).message;
  } finally {
    if (token === epoch) {
      busy.value = "";
      request = undefined;
      await load();
    }
  }
}
function save() {
  void action(
    "save",
    async (signal) => {
      const value = form.value,
        connection = value.replace
          ? value.transport === "http"
            ? {
                transport: "http",
                url: value.url.trim(),
                headers: {...json(value.secrets),...(value.apiKey.trim()?{Authorization:`Bearer ${value.apiKey.trim()}`}:{})},
                exposure:value.exposure,description:value.description,credentialValues:json(value.credentialValues),
                ...(value.clientId.trim() || value.clientSecret || value.scope.trim() || value.clientRegistration === 'cimd' ? { oauth: {
                  ...(value.clientRegistration === 'cimd' ? { clientRegistration:'cimd',clientMetadataUrl:value.clientMetadataUrl.trim() } : {
                    ...(value.clientId.trim() ? { clientId: value.clientId.trim() } : {}),
                    ...(value.clientSecret ? { clientSecret: value.clientSecret } : {}),
                  }),
                  ...(value.scope.trim() ? { scope: value.scope.trim() } : {}),
                } } : {}),
              }
            : {
                transport: "stdio",
                command: value.command.trim(),
                args: value.args.trim().startsWith('[')?json(value.args,true):value.args.split('\n').map(v=>v.trim()).filter(Boolean),
                env: json(value.secrets),
                exposure:value.exposure,description:value.description,credentialValues:json(value.credentialValues),...(value.cwd.trim()?{cwd:value.cwd.trim()}:{}),
              }
          : undefined;
      const saved = await api<Server>(selected.value ? `/mcp/${selected.value.id}` : "/mcp", {
        method: selected.value ? "PATCH" : "POST",
        signal,
        body: JSON.stringify({
          name: value.name,
          target: value.target,
          workspaceId: value.workspaceId || null,
          timeoutMs: value.timeout * 1000,
          connection,
          ...(selected.value ? { version: selected.value.version } : {}),
        }),
      });
      editing.value=false;selected.value=null;
      await api(`/mcp/${saved.id}/connect`,{method:'POST',signal,body:JSON.stringify({version:saved.version})});
    },
    "已连接，后续对话可直接使用。",
  );
}
function probe(item: Server) {
  void action(
    item.id,
    (signal) =>
      api(`/mcp/${item.id}/connect`, {
        method: "POST",
        body: JSON.stringify({ version: item.version }),
        signal: AbortSignal.any([
          signal,
          AbortSignal.timeout(item.timeoutMs + 140000),
        ]),
      }),
    "已连接，工具和资源已就绪。",
  );
}
function toggle(item: Server) {
  if(!item.enabled){probe(item);return;}
  void action(
    item.id,
    (signal) =>
      api(`/mcp/${item.id}/enabled`, {
        method: "PATCH",
        body: JSON.stringify({ version: item.version, enabled: !item.enabled }),
        signal,
      }),
    item.enabled
      ? "已停用，不再接受新的调用。"
      : "已启用，可在所有工作空间使用。",
  );
}
function remove(item: Server) {
  void action(
    item.id,
    (signal) =>
      api(`/mcp/${item.id}`, {
        method: "DELETE",
        body: JSON.stringify({ version: item.version }),
        signal,
      }),
    "MCP 配置已删除。",
  );
}
function tools(item: Server) {
  return item.tools
    .filter((tool) =>
      `${tool.name} ${tool.description || ""}`
        .toLowerCase()
        .includes(query.value.toLowerCase()),
    )
    .slice(0, 50);
}
const exposureOptions = [{value:'deferred',label:'按需搜索'},{value:'direct',label:'直接可用'},{value:'codemode',label:'脚本发现'},{value:'hidden',label:'隐藏工具'}];
function clientDocument(item:Server) {
  return JSON.stringify({client_id:item.oauth?.clientMetadataUrl,client_name:'Zelos',redirect_uris:[new URL(item.oauth?.callbackPath || '/api/mcp/oauth/callback',location.origin).href],grant_types:['authorization_code','refresh_token'],response_types:['code'],token_endpoint_auth_method:'none'},null,2);
}
async function copyClientDocument(item:Server) { try { await copyText(clientDocument(item)); zelos.notify('客户端元数据已复制'); } catch { error.value='复制失败，请选择下方 JSON 手动复制'; } }
function setExposure(item:Server, name:string, value:string) {
  const policy = { ...item.toolExposure }; if(value === 'deferred') delete policy[name]; else policy[name] = value;
  void action(item.id, signal=>api(`/mcp/${item.id}/tools`, {method:'PATCH',body:JSON.stringify({version:item.version,toolExposure:policy}),signal}), '工具策略已更新，将在下一轮加载时生效。');
}
watch(()=>form.value.transport, (transport)=>{if(form.value.replace&&!selected.value)form.value.target=transport==='stdio'&&window.zelosDesktop?'desktop':'auto';});
</script>

<template>
  <div class="mcp-settings" :class="{'mcp-embedded':embedded}">
    <header v-if="!embedded" class="mcp-heading"><div><h2>连接器</h2><p>连接一次，在所有工作空间使用。</p></div><Button @click="open()"><Icon name="Plus" :size="15"/>添加连接器</Button></header>
    <div v-if="hasLocalResources" class="mcp-import"><button :disabled="!!busy" @click="localImport=!localImport"><Icon name="FolderOpen" :size="14"/>从本机导入</button></div>
    <LocalResources v-if="localImport" kind="mcp" @select="importLocal"/>
    <p v-if="error&&!editing" class="form-error" role="alert">{{error}}</p><p v-if="notice" class="mcp-notice" role="status">{{notice}}</p>
    <div v-if="loading&&!items.length" class="mcp-empty">正在读取连接器…</div>
    <div v-else-if="!items.length" class="mcp-empty"><Icon name="Plug" :size="26"/><h3>连接常用工具</h3><p>添加服务地址或本地程序，交给 Zelos 使用。</p><Button variant="outline" @click="open()">添加连接器</Button></div>
    <article v-for="item in visibleItems" :key="item.id" class="mcp-card" :aria-busy="busy===item.id">
      <div class="mcp-card-top"><span class="mcp-service-icon"><Icon name="Plug" :size="19"/></span><div class="mcp-service-name"><h3>{{item.name}}</h3><p v-if="item.description">{{item.description}}</p></div><span class="mcp-state" :class="{enabled:item.enabled,failed:item.error}"><i/>{{busy===item.id?'连接中':item.error?'连接异常':item.enabled?'已连接':'未连接'}}</span></div>
      <p v-if="item.error" class="form-error">{{item.error}}</p><McpLogin :server="item" :disabled="!!busy" @refresh="load"/>
      <footer class="mcp-card-actions"><button class="mcp-tools-toggle" :aria-expanded="expanded===item.id" @click="expanded=expanded===item.id?'':item.id;query=''"><Icon name="Wrench" :size="14"/>{{item.tools.length}} 个工具<Icon name="ChevronDown" :size="12"/></button><div class="mcp-actions"><Button v-if="!item.extensionTaskId" variant="ghost" size="sm" :disabled="!!busy" @click="open(item)">设置</Button><Button v-if="!item.extensionTaskId" variant="ghost" size="sm" :disabled="!!busy" @click="deleting=item">移除</Button><Button v-if="busy===item.id" variant="outline" size="sm" @click="cancel">取消</Button><Button v-else-if="!item.extensionTaskId" variant="outline" size="sm" :disabled="!!busy" @click="toggle(item)">{{item.enabled?'停用':item.error?'重新连接':'连接'}}</Button></div></footer>
      <div v-if="expanded===item.id" class="mcp-tool-list"><Input v-if="item.tools.length>8" v-model="query" placeholder="搜索工具"/><p v-if="!item.tools.length" class="settings-hint">连接后显示可用工具。</p><article v-for="tool in tools(item)" :key="tool.name" class="mcp-tool-description"><b>{{tool.name}}</b><p>{{tool.description}}</p></article>
        <details class="mcp-oauth-options"><summary>开发者详情</summary><code class="mcp-endpoint">{{item.endpoint}}</code><p>上次连接：{{formatDate(item.checkedAt)}}</p><Button size="sm" variant="ghost" :disabled="!!busy" @click="probe(item)">重新连接并刷新工具</Button><details v-if="item.oauth?.clientRegistration==='cimd'"><summary>OAuth 元数据</summary><Button size="sm" @click="copyClientDocument(item)">复制 JSON</Button><pre>{{clientDocument(item)}}</pre></details><details v-for="tool in tools(item)" :key="tool.name"><summary>{{tool.name}}</summary><pre>{{JSON.stringify(tool.inputSchema,null,2)}}</pre><SettingsSelect :model-value="item.toolExposure?.[tool.name]||item.exposure||'deferred'" :options="exposureOptions" :label="tool.name+' 调用方式'" :disabled="!!busy||!!item.extensionTaskId" @update:model-value="value=>setExposure(item,tool.name,value)"/></details></details>
      </div>
    </article>
    <Dialog :open="editing" @update:open="value=>{if(!busy)editing=value;}"><DialogContent class="mcp-dialog"><DialogTitle>{{selected?'连接器设置':'添加连接器'}}</DialogTitle><DialogDescription>配置保存在账号中，所有工作空间均可使用。</DialogDescription>
      <form class="mcp-form" @submit.prevent="save"><label>名称<Input v-model="form.name" required maxlength="60" placeholder="例如：文档工具"/></label>
        <label v-if="selected" class="mcp-replace"><input v-model="form.replace" type="checkbox"/>修改连接地址或凭据<span>未修改时保留已保存的连接参数</span></label>
        <template v-if="form.replace"><label>连接类型<SettingsSelect v-model="form.transport" label="连接类型" :options="[{value:'http',label:'服务地址'},{value:'stdio',label:'启动程序'}]"/></label><template v-if="form.transport==='http'"><label>服务地址<Input v-model="form.url" type="url" required placeholder="https://example.com/mcp"/></label><label>访问密钥 <small>可选</small><Input v-model="form.apiKey" type="password" autocomplete="new-password" placeholder="服务需要 Bearer 密钥时填写"/></label></template><template v-else><label>启动程序<Input v-model="form.command" required placeholder="npx、node 或程序路径"/></label><label>启动参数<textarea v-model="form.args" rows="3" spellcheck="false" placeholder="每行一项，也可粘贴 JSON 数组"/></label></template></template>
        <details class="mcp-oauth-options"><summary>高级连接设置</summary><label>运行环境<SettingsSelect v-model="form.target" label="运行环境" :options="[{value:'auto',label:'自动'},{value:'desktop',label:'本地'},{value:'cloud',label:'云端'}]" @update:model-value="form.workspaceId=''"/></label><label v-if="form.transport==='stdio'">固定工作目录 <small>可选</small><SettingsSelect v-model="form.workspaceId" label="固定工作目录" :options="[{value:'',label:'自动，无需绑定目录'},...workspaces.map(space=>({value:space.id,label:space.name}))]"/></label><p class="settings-hint">仅依赖特定目录的程序需要固定目录。本地程序由桌面版运行；云端程序使用隔离环境。</p>
          <template v-if="form.replace"><label>{{form.transport==='http'?'自定义请求头':'环境变量'}}<textarea v-model="form.secrets" rows="3" spellcheck="false" placeholder="JSON 对象，可选"/></label><label v-if="form.transport==='stdio'">启动子目录<Input v-model="form.cwd" placeholder="留空使用默认目录"/></label><label>说明<Input v-model="form.description"/></label>
          <details v-if="form.transport==='http'"><summary>OAuth 客户端</summary><p class="settings-hint">默认自动完成服务支持的登录流程。仅固定客户端需要填写。</p><SettingsSelect v-model="form.clientRegistration" label="OAuth 注册方式" :options="[{value:'dcr',label:'自动 / 固定客户端'},{value:'cimd',label:'客户端元数据文档'}]"/><label v-if="form.clientRegistration==='cimd'">元数据地址<Input v-model="form.clientMetadataUrl" type="url" required/></label><template v-else><label>Client ID<Input v-model="form.clientId"/></label><label>Client Secret<Input v-model="form.clientSecret" type="password" autocomplete="new-password"/></label></template><label>授权范围<Input v-model="form.scope"/></label></details>
          <details><summary>开发者参数</summary><label>工具调用方式<SettingsSelect v-model="form.exposure" label="工具调用方式" :options="exposureOptions"/></label><label>凭据变量 JSON<textarea v-model="form.credentialValues" rows="3" autocomplete="off"/></label></details></template>
          <label>无响应超时（秒）<Input v-model.number="form.timeout" type="number" min="1" max="2147468" required/></label><p class="settings-hint">收到进度会重新计时，不限制总执行时间。</p>
        </details><p v-if="error" class="form-error" role="alert">{{error}}</p><div class="mcp-form-actions"><Button type="button" variant="outline" :disabled="!!busy" @click="editing=false">取消</Button><Button type="submit" :disabled="!!busy">{{busy==='save'?'正在连接…':'保存并连接'}}</Button></div>
      </form></DialogContent></Dialog>
    <Dialog :open="!!deleting" @update:open="value=>{if(!value&&!busy)deleting=null;}"><DialogContent><DialogTitle>移除 {{deleting?.name}}？</DialogTitle><DialogDescription>移除账号中的连接配置。外部服务和文件保留。</DialogDescription><div class="mcp-form-actions"><Button variant="outline" :disabled="!!busy" @click="deleting=null">取消</Button><Button :disabled="!!busy" @click="deleting&&remove(deleting)">移除</Button></div></DialogContent></Dialog>
  </div>
</template>
<style scoped>
.mcp-rules-input { display:block; width:100%; margin:8px 0; padding:8px 10px; border:1px solid var(--wb-line); border-radius:8px; background:var(--wb-surface); color:inherit; font:12px/1.5 monospace; resize:vertical; }
.tool-exposure{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 0;font-size:12px;color:var(--wb-secondary)}.tool-exposure>span{white-space:nowrap;flex-shrink:0}.tool-exposure>:last-child{width:min(220px,75%)}
.mcp-settings {
  max-width: 850px;
}
.mcp-embedded {
  max-width: none;
}
.mcp-heading,
.mcp-card-top,
.mcp-card-actions,
.mcp-actions,
.mcp-form-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}
.mcp-heading {
  justify-content: space-between;
  margin-bottom: 22px;
}
.mcp-heading h2 {
  font-size: 20px;
  font-weight: 600;
}
.mcp-heading p,
.mcp-service-name p {
  color: var(--wb-tertiary);
  font-size: 12px;
  margin-top: 6px;
}
.mcp-guide {
  display: flex;
  gap: 12px;
  padding: 16px;
  border: 1px solid var(--wb-line);
  border-radius: 12px;
  background: var(--wb-panel);
  font-size: 13px;
  line-height: 1.8;
  margin-bottom: 20px;
}
.mcp-guide > svg {
  margin-top: 4px;
  flex-shrink: 0;
}
.mcp-guide span,
.mcp-footnote,
.mcp-last-check,
.mcp-optional {
  color: var(--wb-tertiary);
}
.mcp-card {
  border: 1px solid var(--wb-line);
  border-radius: 11px;
  padding: 13px 15px;
  margin-bottom: 10px;
  background: var(--wb-canvas);
}
.mcp-card .mcp-service-icon { width:34px; height:34px; border-radius:8px; border:0; }
.mcp-card .mcp-service-name h3 { font-size:13px; }
.mcp-card .mcp-service-name p { margin-top:3px; font-size:11px; }
.mcp-card .mcp-actions button { height:27px; padding:0 9px; font-size:11px; }
.mcp-service-icon,
.mcp-empty-icon {
  display: grid;
  place-items: center;
  background: var(--wb-panel);
  border: 1px solid var(--wb-line);
  border-radius: 12px;
  flex-shrink: 0;
  width: 40px;
  height: 40px;
}
.mcp-service-name {
  flex: 1;
  min-width: 0;
}
.mcp-service-name h3 {
  font-size: 14px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.mcp-state {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  white-space: nowrap;
  color: var(--wb-tertiary);
}
.mcp-state i {
  width: 6px;
  height: 6px;
  background: currentColor;
  border-radius: 50%;
}
.mcp-state.enabled {
  color: #43836a;
}
.mcp-state.failed {
  color: #c76555;
}
.mcp-endpoint {
  display: block;
  font-size: 11px;
  color: var(--wb-tertiary);
  margin: 10px 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mcp-card-actions {
  flex-wrap: wrap;
  gap: 8px;
}
.mcp-tools-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}
.mcp-last-check {
  font-size: 10px;
}
.mcp-actions {
  margin-left: auto;
  gap: 4px;
}
.mcp-progress {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 0;
  font-size: 12px;
  color: var(--wb-tertiary);
}
.mcp-progress button {
  margin-left: auto;
  text-decoration: underline;
}
.mcp-tool-list {
  margin-top: 16px;
  padding-top: 15px;
  border-top: 1px solid var(--wb-line);
}
.mcp-tool-list details {
  padding: 12px 0;
  border-bottom: 1px solid var(--wb-line);
}
.mcp-tool-list summary {
  cursor: pointer;
  font-size: 12px;
  overflow-wrap: anywhere;
}
.mcp-tool-list summary span {
  display: block;
  margin: 5px 0 0 13px;
  color: var(--wb-tertiary);
  line-height: 1.7;
}
.mcp-tool-list pre {
  font-size: 11px;
  max-height: 220px;
  overflow: auto;
  background: var(--wb-panel);
  padding: 12px;
  margin-top: 12px;
  border-radius: 8px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.mcp-empty {
  display: flex;
  align-items: center;
  flex-direction: column;
  gap: 14px;
  padding: 50px 20px;
  text-align: center;
  border: 1px dashed var(--wb-line);
  border-radius: 14px;
  color: var(--wb-tertiary);
  font-size: 13px;
}
.mcp-empty h3 {
  font-weight: 500;
  color: var(--wb-text);
}
.mcp-empty-icon {
  width: 56px;
  height: 56px;
}
.mcp-footnote {
  font-size: 11px;
  line-height: 1.9;
  margin-top: 20px;
}
.mcp-notice {
  display: flex;
  align-items: center;
  gap: 7px;
  color: #43836a;
  font-size: 12px;
  margin-bottom: 15px;
}
.mcp-dialog {
  max-width: 540px !important;
  max-height: 90vh;
  overflow: auto;
}
.mcp-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding-top: 6px;
}
.mcp-form label {
  display: flex;
  flex-direction: column;
  gap: 7px;
  font-size: 12px;
}
.mcp-form select,
.mcp-form textarea {
  border: 1px solid var(--wb-line);
  border-radius: 8px;
  padding: 9px 11px;
  background: var(--wb-canvas);
  color: var(--wb-text);
  width: 100%;
  font: inherit;
}
.mcp-form textarea {
  font-family: monospace;
  resize: vertical;
}
.mcp-form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
.mcp-form-actions {
  justify-content: flex-end;
  margin-top: 6px;
}
.mcp-form .mcp-replace {
  flex-direction: row;
  align-items: center;
  flex-wrap: wrap;
}
.mcp-replace span {
  font-size: 11px;
  color: var(--wb-tertiary);
}
.mcp-spin {
  animation: mcp-spin 1.2s linear infinite;
}
@keyframes mcp-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .mcp-spin {
    animation: none;
  }
}
@media (max-width: 600px) {
  .mcp-form-grid {
    grid-template-columns: 1fr;
  }
  .mcp-state {
    font-size: 10px;
  }
  .mcp-card {
    padding: 14px;
  }
  .mcp-actions {
    width: 100%;
    justify-content: flex-end;
  }
  .mcp-heading {
    align-items: flex-start;
  }
  .mcp-heading p {
    max-width: 190px;
    line-height: 1.7;
  }
}
</style>

<style scoped>.mcp-import{display:flex;justify-content:flex-end;margin-bottom:12px}.mcp-import button{display:flex;gap:6px;align-items:center;font-size:12px;color:var(--wb-secondary)}.mcp-tool-description{padding:10px 0;border-bottom:1px solid var(--wb-line);font-size:12px}.mcp-tool-description p{font-size:11px;line-height:1.7;margin-top:4px;color:var(--wb-secondary)}.mcp-form small{color:var(--wb-tertiary);font-weight:400}.mcp-oauth-options[open]{display:grid;gap:12px}.mcp-service-name p{max-height:3.4em;overflow:hidden}.mcp-dialog{max-height:85dvh;overflow:auto}</style>
