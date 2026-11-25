<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from "vue";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { api, formatDate } from "@/lib/api";
import { useZelos } from "@/stores/zelos";
import LocalResources from './LocalResources.vue';
import McpLogin from './McpLogin.vue';
import SettingsSelect from './SettingsSelect.vue';
import { copyText } from '@/lib/clipboard';
import McpEntryRows from './McpEntryRows.vue';
import McpConfigImport from './McpConfigImport.vue';
import type { McpConfig } from '@/lib/mcp-config';
import { entry, entries, entryValues } from '@/lib/mcp-form';
const localImport = ref(false), hasLocalResources = !!window.zelosDesktop?.resources;
const props = defineProps<{ embedded?: boolean; filter?: string }>();
const emit = defineEmits<{ editingChange: [value: boolean] }>();
const managerRoot = ref<HTMLElement>(), editorHeading = ref<HTMLElement>();

type Server = {
  id: string;
  name: string;
  target: string;
  workspaceId: string | null;
  extensionTaskId?:string;extensionActive?:boolean;configSource?:string;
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
  command: "",
  args: [entry()], headers: entries(), env: entries(), apiKey: "",
  exposure:'deferred',description:'',cwd:'',credentialValues:entries(),
  clientId: '', clientSecret: '', scope: '',
  clientRegistration: 'dcr', clientMetadataUrl: '',
  timeout: 60,
  replace: true,
});
const form = ref(empty());
const configMode = ref<'form' | 'json'>('form');
const canSave = computed(() => !!form.value.name.trim() && (!form.value.replace || !!(form.value.transport === 'http' ? form.value.url.trim() : form.value.command.trim())));
let listScrollTop = 0;
watch(editing, async value => {
  const viewport = managerRoot.value?.closest<HTMLElement>('[data-reka-scroll-area-viewport]');
  if (value) listScrollTop = viewport?.scrollTop || 0;
  emit('editingChange', value);
  await nextTick();
  if (viewport) viewport.scrollTop = value ? 0 : listScrollTop;
  if (value) editorHeading.value?.focus({ preventScroll: true });
});
const visibleItems = computed(() =>
  items.value.filter((item) =>
    `${item.name} ${item.endpoint}`
      .toLowerCase()
      .includes((props.filter || "").trim().toLowerCase()),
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
  configMode.value = 'form';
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
  configMode.value = 'form';
  selected.value = item || null;
  form.value = {
    ...empty(),
    ...(item
      ? {
          name: item.name,
          target: item.target,
          workspaceId: item.workspaceId || "",
          transport: item.transport,
          url:item.transport==='http'?item.endpoint:'', command:item.transport==='stdio'?item.endpoint:'',
          timeout: item.timeoutMs / 1000,
          exposure:item.exposure||'deferred',description:item.description||'',cwd:item.cwd||'',
          clientRegistration: item.oauth?.clientRegistration || 'dcr',
          clientMetadataUrl: item.oauth?.clientMetadataUrl || '',
          replace: false,
        }
      : { transport: 'stdio' }),
  };
  error.value = "";
  editing.value = true;
}
function addPreset(preset?: { name: string; url: string }) {
  if (!zelos.requireLogin() || busy.value) return false;
  open();
  if (preset) Object.assign(form.value, preset, { transport: 'http' });
  return true;
}
function importLocal(value: any) {
  open();
  const connection = value.connection;
  Object.assign(form.value, { name: value.name, transport: connection.transport,
    target: connection.transport === 'stdio' ? 'desktop' : 'cloud', url: connection.url || '', command: connection.command || 'npx',
    args: connection.args?.length ? connection.args.map((value: string) => entry(value)) : [entry()], headers: entries(connection.headers), env: entries(connection.env),
    cwd: connection.cwd || '', description: connection.description || '', exposure: connection.exposure || 'deferred', credentialValues: entries(connection.credentialValues),
    clientId: connection.oauth?.clientId || '', clientSecret: connection.oauth?.clientSecret || '', scope: connection.oauth?.scope || '',
    clientRegistration: connection.oauth?.clientRegistration || 'dcr', clientMetadataUrl: connection.oauth?.clientMetadataUrl || '' });
  localImport.value = false;
}
defineExpose({ addPreset });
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
      const value = form.value;
      const headers = value.replace && value.transport === 'http' ? entryValues(value.headers, '请求头', true) : {};
      if (value.apiKey.trim() && Object.keys(headers).some(key => key.toLowerCase() === 'authorization')) throw Error('访问令牌与 Authorization 请求头请只填写一处。');
      const connection = value.replace
          ? value.transport === "http"
            ? {
                transport: "http",
                url: value.url.trim(),
                headers: {...headers,...(value.apiKey.trim()?{Authorization:`Bearer ${value.apiKey.trim()}`}:{})},
                exposure:value.exposure,description:value.description,credentialValues:entryValues(value.credentialValues,'凭据变量'),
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
                args: value.args.map(row => row.value).filter(value => value !== ''),
                env: entryValues(value.env,'环境变量'),
                exposure:value.exposure,description:value.description,credentialValues:entryValues(value.credentialValues,'凭据变量'),...(value.cwd.trim()?{cwd:value.cwd.trim()}:{}),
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
function saveJson(config: McpConfig) {
  void action('save', async signal => {
    const saved = await api<Server>(selected.value ? `/mcp/${selected.value.id}` : '/mcp', {
      method: selected.value ? 'PATCH' : 'POST', signal,
      body: JSON.stringify({
        name: config.name, connection: config.connection,
        target: config.target ?? form.value.target,
        workspaceId: config.connection.transport === 'stdio' ? form.value.workspaceId || null : null,
        timeoutMs: config.timeoutMs ?? form.value.timeout * 1000,
        ...(selected.value ? { version: selected.value.version } : {}),
      }),
    });
    editing.value = false; selected.value = null;
    if (config.enabled) await api(`/mcp/${saved.id}/connect`, { method: 'POST', signal, body: JSON.stringify({ version: saved.version }) });
  }, config.enabled ? '已连接，后续对话可直接使用。' : '配置已保存，保持停用。');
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
watch(()=>form.value.transport, (transport)=>{if(transport==='http')form.value.workspaceId='';});
</script>

<template>
  <div ref="managerRoot" class="mcp-settings" :class="{'mcp-embedded':embedded}">
    <template v-if="!editing">
    <header v-if="!embedded" class="mcp-heading"><div><h2>连接器</h2><p>连接一次，在所有工作空间使用。</p></div><Button @click="open()"><Icon name="Plus" :size="15"/>添加连接器</Button></header>
    <div v-if="hasLocalResources" class="mcp-import"><button :disabled="!!busy" @click="localImport=!localImport"><Icon name="FolderOpen" :size="14"/>从本机导入</button></div>
    <LocalResources v-if="localImport" kind="mcp" @select="importLocal"/>
    <p v-if="error&&!editing" class="form-error" role="alert">{{error}}</p><p v-if="notice" class="mcp-notice" role="status">{{notice}}</p>
    <div v-if="loading&&!items.length" class="mcp-empty">正在读取连接器…</div>
    <div v-else-if="!items.length" class="mcp-empty"><Icon name="Plug" :size="26"/><h3>连接常用工具</h3><p>添加服务地址或本地程序，交给 Zelos 使用。</p><Button variant="outline" @click="open()">添加连接器</Button></div>
    <article v-for="item in visibleItems" :key="item.id" class="mcp-card" :aria-busy="busy===item.id">
      <div class="mcp-card-top"><span class="mcp-service-icon"><Icon name="Plug" :size="19"/></span><div class="mcp-service-name"><h3>{{item.name}}</h3><p v-if="item.description">{{item.description}}</p></div><span class="mcp-state" :class="{enabled:item.enabled,failed:item.error}"><i/>{{busy===item.id?'处理中':item.error?'连接异常':item.enabled?'已连接':'未连接'}}</span></div>
      <p v-if="item.error" class="form-error">{{item.error}}</p><McpLogin :server="item" :disabled="!!busy" @refresh="load"/>
      <p v-if="item.configSource" class="settings-hint">配置来源：{{item.configSource === '$USER_CLAUDE_CONFIG' ? '~/.claude.json' : item.configSource}}。请在源文件中修改，下次回答自动重新加载。</p>
      <footer class="mcp-card-actions">
        <button class="mcp-tools-toggle" :aria-expanded="expanded===item.id" @click="expanded=expanded===item.id?'':item.id;query=''"><Icon name="Wrench" :size="14"/>{{item.tools.length}} 个工具<Icon name="ChevronDown" :size="12"/></button>
        <div class="mcp-actions" role="group" :aria-label="item.name+' 操作'">
          <template v-if="!item.extensionTaskId">
            <Button class="mcp-action mcp-configure" variant="outline" size="sm" :aria-label="'设置 '+item.name" :disabled="!!busy" @click="open(item)"><Icon name="Settings" :size="14"/>设置</Button>
            <Button class="mcp-action mcp-remove" variant="ghost" size="icon-sm" title="移除" :aria-label="'移除 '+item.name" :disabled="!!busy" @click="deleting=item"><Icon name="Trash2" :size="15"/></Button>
            <Button v-if="item.error" class="mcp-action" variant="ghost" size="icon-sm" title="重新连接" :aria-label="'重新连接 '+item.name" :disabled="!!busy" @click="probe(item)"><Icon name="RefreshCw" :size="15"/></Button>
            <span class="mcp-action-divider" aria-hidden="true"/>
            <Switch class="mcp-enabled" :model-value="item.enabled" :disabled="!!busy" :aria-label="'启用 '+item.name" :title="item.enabled?'停用':'启用'" @update:model-value="toggle(item)"/>
          </template>
          <Button v-if="busy===item.id" class="mcp-cancel" variant="ghost" size="sm" @click="cancel"><Icon name="LoaderCircle" :size="14" class="mcp-spin"/>取消</Button>
        </div>
      </footer>
      <div v-if="expanded===item.id" class="mcp-tool-list"><Input v-if="item.tools.length>8" v-model="query" placeholder="搜索工具"/><p v-if="!item.tools.length" class="settings-hint">连接后显示可用工具。</p><article v-for="tool in tools(item)" :key="tool.name" class="mcp-tool-description"><b>{{tool.name}}</b><p>{{tool.description}}</p></article>
        <details class="mcp-oauth-options"><summary>开发者详情</summary><code class="mcp-endpoint">{{item.endpoint}}</code><p>上次连接：{{formatDate(item.checkedAt)}}</p><Button size="sm" variant="ghost" :disabled="!!busy" @click="probe(item)">重新连接并刷新工具</Button><details v-if="item.oauth?.clientRegistration==='cimd'"><summary>OAuth 元数据</summary><Button size="sm" @click="copyClientDocument(item)">复制 JSON</Button><pre>{{clientDocument(item)}}</pre></details><details v-for="tool in tools(item)" :key="tool.name"><summary>{{tool.name}}</summary><pre>{{JSON.stringify(tool.inputSchema,null,2)}}</pre><SettingsSelect :model-value="item.toolExposure?.[tool.name]||item.exposure||'deferred'" :options="exposureOptions" :label="tool.name+' 调用方式'" :disabled="!!busy||!!item.extensionTaskId" @update:model-value="value=>setExposure(item,tool.name,value)"/></details></details>
      </div>
    </article>
    </template>
    <section v-else class="mcp-editor" aria-label="MCP 连接设置">
      <button type="button" class="mcp-back" :disabled="!!busy" @click="editing=false"><Icon name="ArrowLeft" :size="14"/>返回连接器</button>
      <h2 ref="editorHeading" tabindex="-1">{{selected?'连接器设置':'连接至自定义 MCP'}}</h2>
      <div class="mcp-config-method" role="group" aria-label="配置方式"><button type="button" :aria-pressed="configMode==='form'" :disabled="!!busy" @click="configMode='form';error=''">手动填写</button><button type="button" :aria-pressed="configMode==='json'" :disabled="!!busy" @click="configMode='json';error=''">JSON / 文件</button></div>
      <McpConfigImport v-show="configMode==='json'" :disabled="!!busy" :name="form.name" :error="error" @save="saveJson" @cancel="editing=false"/>
      <form v-show="configMode==='form'" class="mcp-form" @submit.prevent="save">
        <fieldset :disabled="!!busy">
          <section class="mcp-field-group">
            <label for="mcp-name">名称<Input id="mcp-name" v-model="form.name" required maxlength="60" placeholder="为连接器起个名称"/></label>
            <div v-if="form.replace" class="mcp-type-row"><span id="mcp-type-label">类型</span><div class="mcp-type-switch" role="group" aria-labelledby="mcp-type-label"><button v-for="kind in [{id:'stdio',label:'STDIO'},{id:'http',label:'流式 HTTP'}]" :key="kind.id" type="button" :aria-pressed="form.transport===kind.id" @click="form.transport=kind.id">{{kind.label}}</button></div></div>
            <div v-else class="mcp-saved-connection"><div><span>{{form.transport==='http'?'流式 HTTP':'STDIO'}}</span><code>{{selected?.endpoint}}</code></div><button type="button" @click="form.replace=true">修改连接参数</button></div>
          </section>
          <template v-if="form.replace">
            <section v-if="form.transport==='http'" class="mcp-field-group">
              <label for="mcp-url">URL<Input id="mcp-url" v-model="form.url" type="url" required placeholder="https://example.com/mcp" spellcheck="false"/></label>
              <label for="mcp-token"><span>访问令牌 <small>可选</small></span><Input id="mcp-token" v-model="form.apiKey" type="password" autocomplete="new-password" placeholder="Bearer Token"/></label>
              <div class="mcp-field"><span>请求头 <small>可选</small></span><McpEntryRows v-model="form.headers" label="请求头" pairs secret/></div>
            </section>
            <section v-else class="mcp-field-group">
              <label for="mcp-command">命令（command）<Input id="mcp-command" v-model="form.command" required placeholder="npx、uvx、node 或可执行程序路径" spellcheck="false"/></label>
              <div class="mcp-field"><span>参数（args） <small>可选</small></span><McpEntryRows v-model="form.args" label="参数" :limit="80" placeholder="例如 @playwright/mcp@latest"/></div>
              <div class="mcp-field"><span>环境变量 <small>可选</small></span><McpEntryRows v-model="form.env" label="环境变量" pairs secret/></div>
              <label for="mcp-cwd"><span>工作目录 <small>可选</small></span><Input id="mcp-cwd" v-model="form.cwd" placeholder="留空跟随任务，或填写子目录，如 tools/mcp"/></label>
            </section>
          </template>
        </fieldset>
        <p v-if="error" class="form-error" role="alert">{{error}}</p>
        <div class="mcp-form-actions"><Button type="button" variant="outline" :disabled="!!busy" @click="editing=false">取消</Button><Button type="submit" :disabled="!!busy||!canSave">{{busy==='save'?'正在连接…':'保存并连接'}}</Button></div>
      </form>
    </section>
    <Dialog :open="!!deleting" @update:open="value=>{if(!value&&!busy)deleting=null;}"><DialogContent><DialogTitle>移除 {{deleting?.name}}？</DialogTitle><DialogDescription>移除账号中的连接配置。外部服务和文件保留。</DialogDescription><div class="mcp-form-actions"><Button variant="outline" :disabled="!!busy" @click="deleting=null">取消</Button><Button variant="destructive" :disabled="!!busy" @click="deleting&&remove(deleting)">移除</Button></div></DialogContent></Dialog>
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
  color: var(--z-success);
}
.mcp-state.failed {
  color: var(--z-danger);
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
  margin-top: 8px;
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
.mcp-action { color:var(--wb-secondary); }
.mcp-action:hover:not(:disabled) { color:var(--wb-text); background:var(--wb-hover); }
.mcp-configure { height:28px; gap:5px; padding:0 8px; border-color:var(--wb-line); background:var(--wb-canvas); font-size:12px; box-shadow:none; }
.mcp-remove:hover:not(:disabled) { color:var(--z-danger); background:var(--z-danger-soft); }
.mcp-action-divider { width:1px; height:14px; margin:0 9px 0 5px; background:var(--wb-line); }
.mcp-enabled { margin-right:6px; }
:deep(.mcp-enabled[aria-checked=true] [data-slot="switch-thumb"]) { background:var(--wb-canvas) !important; }
.mcp-cancel { color:var(--wb-secondary); }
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
  border: 1px solid var(--wb-line);
  background: var(--wb-surface);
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
  color: var(--z-success);
  font-size: 12px;
  margin-bottom: 15px;
}
.mcp-editor { max-width:700px; margin:0 auto; }
.mcp-back { display:inline-flex; align-items:center; gap:6px; margin-bottom:18px; font-size:12px; color:var(--wb-tertiary); }
.mcp-back:hover:not(:disabled) { color:var(--wb-text); }
.mcp-editor h2 { font-size:20px; font-weight:600; letter-spacing:-.4px; margin:0 0 18px; outline:none; }
.mcp-config-method { display:inline-flex; gap:3px; padding:3px; margin-bottom:16px; border:1px solid var(--wb-line); border-radius:9px; background:var(--wb-panel); }
.mcp-config-method button { padding:6px 12px; border-radius:6px; color:var(--wb-tertiary); font-size:12px; font-weight:500; transition:all 120ms ease; }
.mcp-config-method button[aria-pressed=true] { color:var(--wb-text); background:var(--wb-canvas); box-shadow:0 1px 2px rgba(0,0,0,.06), 0 0 0 1px var(--wb-line); }
.mcp-config-method button:focus-visible { outline:2px solid var(--z-focus-line); outline-offset:2px; }
.mcp-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.mcp-form fieldset { display:grid; gap:10px; min-width:0; border:0; }
.mcp-field-group { border:1px solid var(--z-border-strong); border-radius:12px; padding:0 14px; background:var(--wb-surface); min-width:0; }
.mcp-field-group > * { padding:13px 0; }
.mcp-field-group > * + * { border-top:1px solid var(--wb-line); }
.mcp-type-row,.mcp-saved-connection { display:flex; align-items:center; justify-content:space-between; gap:12px; font-size:12px; }
.mcp-type-switch { display:flex; gap:3px; padding:3px; border:1px solid var(--wb-line); background:var(--wb-panel); border-radius:8px; }
.mcp-type-switch button { padding:5px 10px; border-radius:6px; font-size:11px; font-weight:500; color:var(--wb-tertiary); transition:all 120ms ease; }
.mcp-type-switch button[aria-pressed=true] { color:var(--wb-text); background:var(--wb-canvas); box-shadow:0 1px 2px rgba(0,0,0,.06), 0 0 0 1px var(--wb-line); }
.mcp-saved-connection > div { min-width:0; display:grid; gap:5px; }
.mcp-saved-connection code { color:var(--wb-secondary); font-family:var(--font-mono); font-size:11px; overflow-wrap:anywhere; }
.mcp-saved-connection > button { flex:none; color:var(--wb-secondary); text-decoration:underline; text-underline-offset:3px; font-size:11px; }
.mcp-field { display:grid; gap:8px; min-width:0; font-size:12px; }
.mcp-form small { margin-left:4px; font-size:11px; font-weight:400; color:var(--wb-tertiary); }
.mcp-back:focus-visible,.mcp-type-switch button:focus-visible,.mcp-saved-connection > button:focus-visible { outline:2px solid var(--wb-secondary); outline-offset:2px; border-radius:5px; }
.mcp-form label {
  display: flex;
  flex-direction: column;
  gap: 7px;
  font-size: 12px;
}
.mcp-form-actions {
  justify-content: flex-end;
  margin-top: 6px;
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
  .mcp-state {
    font-size: 10px;
  }
  .mcp-card {
    padding: 14px;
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

<style scoped>.mcp-import{display:flex;justify-content:flex-end;margin-bottom:12px}.mcp-import button{display:flex;gap:6px;align-items:center;font-size:12px;color:var(--wb-secondary)}.mcp-tool-description{padding:10px 0;border-bottom:1px solid var(--wb-line);font-size:12px}.mcp-tool-description p{font-size:11px;line-height:1.7;margin-top:4px;color:var(--wb-secondary)}.mcp-oauth-options[open]{display:grid;gap:12px}.mcp-service-name p{max-height:3.4em;overflow:hidden}</style>
