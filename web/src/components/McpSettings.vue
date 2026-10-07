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
const overrideSpaces=ref<Record<string,string>>({}),overrideRules=ref<Record<string,string>>({});
const empty = () => ({
  name: "",
  target: "cloud",
  workspaceId: "",
  transport: "http",
  url: "",
  command: "npx",
  args: '["-y", "package-name@version"]',
  secrets: "{}",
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
      (form.value.transport==='stdio'?space.execution_target===form.value.target:form.value.target !== "desktop" || space.execution_target === "desktop"),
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
  overrideSpaces.value={};overrideRules.value={};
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
                headers: json(value.secrets),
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
                args: json(value.args, true),
                env: json(value.secrets),
                exposure:value.exposure,description:value.description,credentialValues:json(value.credentialValues),...(value.cwd.trim()?{cwd:value.cwd.trim()}:{}),
              }
          : undefined;
      await api(selected.value ? `/mcp/${selected.value.id}` : "/mcp", {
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
    },
    "已保存。测试连接后即可启用。",
  );
}
function probe(item: Server) {
  void action(
    item.id,
    (signal) =>
      api(`/mcp/${item.id}/probe`, {
        method: "POST",
        body: JSON.stringify({ version: item.version }),
        signal: AbortSignal.any([
          signal,
          AbortSignal.timeout(item.timeoutMs + 140000),
        ]),
      }),
    "连接成功，工具和资源能力已刷新。",
  );
}
function toggle(item: Server) {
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
      : "已启用，Agent 可在匹配的工作空间中使用工具和资源。",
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
const overrideSpaceOptions=computed(()=>zelos.workspaces.filter(canUseWorkspace).map(space=>({value:space.id,label:space.name})));
const inheritedExposure=[{value:'inherit',label:'继承个人设置'},...exposureOptions];
const inheritedEnabled=[{value:'inherit',label:'继承个人设置'},{value:'on',label:'在此空间启用'},{value:'off',label:'在此空间停用'}];
function workspaceSettings(item:Server){return item.workspaceOverrides?.find(value=>value.workspaceId===overrideSpaces.value[item.id])?.settings||{};}
function selectOverride(item:Server,id:string){overrideSpaces.value[item.id]=id;overrideRules.value[item.id]=JSON.stringify(workspaceSettings(item).toolExposure||{},null,2);}
function override(item:Server,key:'enabled'|'exposure'|'toolExposure',value:string){
 const space=overrideSpaces.value[item.id];if(!space)return;
 void action(item.id,async signal=>{
  const settings={...workspaceSettings(item)};
  if(value==='inherit')delete settings[key];
  else if(key==='enabled')settings.enabled=value==='on';
  else if(key==='exposure')settings.exposure=value;
  else settings.toolExposure=json(value);
  await api(`/mcp/${item.id}/workspaces/${space}`,{method:'PATCH',signal,body:JSON.stringify({version:item.version,settings})});
 },'已更新工作空间策略');
}
function clientDocument(item:Server) {
  return JSON.stringify({client_id:item.oauth?.clientMetadataUrl,client_name:'Zelos',redirect_uris:[new URL(item.oauth?.callbackPath || '/api/mcp/oauth/callback',location.origin).href],grant_types:['authorization_code','refresh_token'],response_types:['code'],token_endpoint_auth_method:'none'},null,2);
}
async function copyClientDocument(item:Server) { try { await copyText(clientDocument(item)); zelos.notify('客户端元数据已复制'); } catch { error.value='复制失败，请选择下方 JSON 手动复制'; } }
function setExposure(item:Server, name:string, value:string) {
  const policy = { ...item.toolExposure }; if(value === 'deferred') delete policy[name]; else policy[name] = value;
  void action(item.id, signal=>api(`/mcp/${item.id}/tools`, {method:'PATCH',body:JSON.stringify({version:item.version,toolExposure:policy}),signal}), '工具策略已更新，将在下一轮加载时生效。');
}
const workspaceName = (id: string | null) =>
  id
    ? zelos.workspaces.find((space) => space.id === id)?.name ||
      "工作空间不可用"
    : "全部工作空间";
</script>

<template>
  <div class="mcp-settings" :class="{ 'mcp-embedded': embedded }">
    <div v-if="hasLocalResources" style="display:flex;justify-content:flex-end;margin-bottom:12px"><Button variant="outline" :disabled="!!busy" @click="localImport = !localImport">{{ localImport ? '收起本机资源' : '从本机导入 MCP' }}</Button></div>
    <LocalResources v-if="localImport" kind="mcp" @select="importLocal" />
    <header v-if="!embedded" class="mcp-heading">
      <div>
        <h2>MCP 工具</h2>
        <p>连接你的工具，让 Agent 在工作中直接使用</p>
      </div>
      <Button :disabled="!!busy" @click="open()"
        ><Icon name="Plus" :size="15" />添加服务</Button
      >
    </header>
    <div v-if="!embedded" class="mcp-guide">
      <Icon name="Network" :size="18" />
      <p>
        远程服务由云端连接，本机服务在所选工作空间的设备上执行。<br /><span
          >连接信息加密保存，密钥不会放入模型上下文。</span
        >
      </p>
    </div>
    <p v-if="error && !editing" class="form-error" role="alert">{{ error }}</p>
    <p v-if="notice" class="mcp-notice" role="status">
      <Icon name="Check" :size="14" />{{ notice }}
    </p>
    <div v-if="loading && !items.length" class="mcp-empty" aria-busy="true">
      <Icon name="LoaderCircle" class="mcp-spin" />正在读取服务…
    </div>
    <div v-else-if="!items.length" class="mcp-empty">
      <span class="mcp-empty-icon"><Icon name="Network" :size="26" /></span>
      <h3>把常用工具连接到 Zelos</h3>
      <p>支持 HTTP / SSE 远程服务与本机 stdio 程序</p>
      <Button variant="outline" @click="open()">添加第一个 MCP 服务</Button>
    </div>
    <article
      v-for="item in visibleItems"
      :key="item.id"
      class="mcp-card"
      :aria-busy="busy === item.id"
    >
      <div class="mcp-card-top">
        <span class="mcp-service-icon"
          ><Icon
            :name="item.target === 'desktop' ? 'Monitor' : 'Globe'"
            :size="19"
        /></span>
        <div class="mcp-service-name">
          <h3>{{ item.name }}</h3>
          <p>
            {{ item.extensionTaskId ? '插件注册 · 当前会话' : workspaceName(item.workspaceId) }} ·
            {{ item.target === "desktop" ? "本机执行" : "云端连接" }}
          </p>
        </div>
        <span
          :class="['mcp-state', { enabled: item.enabled, failed: item.error }]"
          ><i />{{
            busy === item.id
              ? "处理中"
              : item.error
                ? "连接异常"
                : item.extensionTaskId && !item.extensionActive ? '等待会话加载' : item.enabled
                  ? "已启用"
                  : item.checkedAt
                    ? "已连接 · 未启用"
                    : "待测试"
          }}</span
        >
      </div>
      <code class="mcp-endpoint">{{ item.endpoint }}</code>
      <p v-if="item.error" class="form-error">{{ item.error }}</p>
      <McpLogin :server="item" :disabled="!!busy" @refresh="load" />
      <div v-if="busy === item.id" class="mcp-progress" role="status">
        <Icon name="LoaderCircle" class="mcp-spin" :size="14" /><span>{{
          item.target === "desktop"
            ? "等待本机处理…"
            : "正在连接服务…"
        }}</span
        ><button @click="cancel">取消</button>
      </div>
      <footer class="mcp-card-actions">
        <button
          class="mcp-tools-toggle"
          :aria-expanded="expanded === item.id"
          @click="
            expanded = expanded === item.id ? '' : item.id;
            query = '';
          "
        >
          <Icon name="Blocks" :size="14" />{{ item.tools.length }} 个工具{{ item.capabilities?.resources ? ' · 支持资源读取' : '' }}<Icon
            name="ChevronDown"
            :size="12"
          /></button
        ><span class="mcp-last-check" :title="formatDate(item.checkedAt)">{{
          item.checkedAt ? "已验证" : "尚未验证"
        }}</span>
        <div class="mcp-actions">
          <Button
            v-if="!item.extensionTaskId"
            variant="ghost"
            size="sm"
            :disabled="!!busy"
            @click="open(item)"
            >编辑</Button
          ><Button
            v-if="!item.extensionTaskId"
            variant="ghost"
            size="sm"
            :disabled="!!busy"
            @click="deleting = item"
            >删除</Button
          ><Button
            variant="outline"
            size="sm"
            :disabled="!!busy"
            @click="probe(item)"
            ><Icon name="RefreshCw" :size="13" />测试连接</Button
          ><Button
            v-if="!item.extensionTaskId"
            :variant="item.enabled ? 'outline' : 'default'"
            size="sm"
            :disabled="
              !!busy || (!item.enabled && (!item.checkedAt || !!item.error))
            "
            @click="toggle(item)"
            >{{ item.enabled ? "停用" : "启用" }}</Button
          >
        </div>
      </footer>
      <div v-if="expanded === item.id" class="mcp-tool-list">
        <details v-if="!item.workspaceId && !item.extensionTaskId && overrideSpaceOptions.length"><summary>工作空间策略</summary>
          <p class="settings-hint">默认继承个人连接；工作空间的同名连接优先。这里的调整只影响所选空间。</p>
          <SettingsSelect :model-value="overrideSpaces[item.id] || ''" :options="overrideSpaceOptions" label="选择工作空间" placeholder="选择工作空间" @update:model-value="value=>selectOverride(item,value)" />
          <template v-if="overrideSpaces[item.id]">
            <div class="tool-exposure"><span>启用状态</span><SettingsSelect :model-value="workspaceSettings(item).enabled === undefined ? 'inherit' : workspaceSettings(item).enabled ? 'on' : 'off'" :options="inheritedEnabled" label="工作空间启用状态" :disabled="!!busy" @update:model-value="value=>override(item,'enabled',value)" /></div>
            <div class="tool-exposure"><span>调用方式</span><SettingsSelect :model-value="workspaceSettings(item).exposure || 'inherit'" :options="inheritedExposure" label="工作空间调用方式" :disabled="!!busy" @update:model-value="value=>override(item,'exposure',value)" /></div>
            <details><summary>按工具设置规则</summary><p class="settings-hint">JSON 对象；支持 * 通配符。精确名称优先，多个通配规则按填写顺序匹配。</p><textarea v-model="overrideRules[item.id]" class="mcp-rules-input" rows="4" aria-label="工作空间工具规则" /><Button size="sm" variant="outline" :disabled="!!busy" @click="override(item,'toolExposure',overrideRules[item.id] || '{}')">保存规则</Button><Button size="sm" variant="ghost" :disabled="!!busy" @click="override(item,'toolExposure','inherit')">恢复继承</Button></details>
          </template>
        </details>
        <details v-if="item.oauth?.clientRegistration === 'cimd'"><summary>客户端元数据文档</summary><p class="settings-hint">请将以下 JSON 发布到 {{ item.oauth.clientMetadataUrl }}，授权服务会从该地址读取客户端信息。回调地址应与当前登录地址一致。</p><Button variant="outline" size="sm" @click="copyClientDocument(item)"><Icon name="Copy" :size="12" />复制 JSON</Button><pre>{{ clientDocument(item) }}</pre></details>
        <Input
          v-if="item.tools.length"
          v-model="query"
          :aria-label="`搜索 ${item.name} 的工具`"
          placeholder="搜索工具名称或说明"
        />
        <p v-else class="settings-hint">
          测试连接后，这里会显示服务提供的真实工具。
        </p>
        <details v-for="tool in tools(item)" :key="tool.name">
          <summary>
            <b>{{ tool.name }}</b
            ><span>{{ tool.description || "没有工具说明" }}</span>
          </summary>
          <pre>{{ JSON.stringify(tool.inputSchema, null, 2) }}</pre>
          <div class="tool-exposure"><span>调用方式</span><SettingsSelect :model-value="item.toolExposure?.[tool.name] || item.exposure || 'deferred'" :options="exposureOptions" :label="tool.name + ' 调用方式'" :disabled="!!busy || !!item.extensionTaskId" @update:model-value="value=>setExposure(item,tool.name,value)" /></div>
        </details>
        <p v-if="query && !tools(item).length" class="settings-hint">
          没有匹配的工具
        </p>
        <p v-if="item.tools.length > 50" class="settings-hint">
          每次显示前 50 个匹配结果，可搜索缩小范围。
        </p>
      </div>
    </article>
    <p v-if="items.length && !visibleItems.length" class="settings-hint">
      没有找到匹配的连接器
    </p>
    <p class="mcp-footnote">
      默认权限下，Agent
      调用前会在消息流中请求确认，本地与云端规则一致。支持公开服务、请求头凭据，以及远程服务的浏览器登录。
    </p>
    <Dialog
      :open="editing"
      @update:open="
        (value) => {
          if (!busy) editing = value;
        }
      "
      ><DialogContent class="mcp-dialog"
        ><DialogTitle>{{
          selected ? "编辑 MCP 服务" : "添加 MCP 服务"
        }}</DialogTitle
        ><DialogDescription
          >配置连接，测试通过后启用给 Agent 使用。</DialogDescription
        >
        <form class="mcp-form" @submit.prevent="save">
          <label
            >服务名称<Input
              v-model="form.name"
              required
              maxlength="60"
              placeholder="例如：项目文档"
          /></label>
          <div class="mcp-form-grid">
            <label
              >执行位置<AppSelect
                v-model="form.target"
                @update:model-value="
                  form.workspaceId = '';
                  form.replace = true;
                "
                :options="[
                  { value: 'cloud', label: '云端' },
                  { value: 'desktop', label: '本机 · 桌面执行器' },
                ]"
              /></label
            ><label
              >工作空间<AppSelect
                v-model="form.workspaceId"
                :required="form.target === 'desktop'||form.transport==='stdio'"
                :options="[
                  {
                    value: '',
                    label: String(form.target === 'desktop' ? '请选择已授权目录' :form.transport==='stdio'?'请选择云端工作空间': '全部工作空间').trim(),
                  },
                  ...workspaces.map((space) => ({ value: space.id, label: String(space.name).trim() })),
                ]"
              /></label
            >
          </div>
          <p
            v-if="form.target === 'desktop' && !workspaces.length"
            class="settings-hint"
          >
            请先在桌面端添加本机工作空间。
          </p>
          <label v-if="selected" class="mcp-replace"
            ><input type="checkbox" v-model="form.replace" />更新连接参数<span
              >不勾选则保留已保存的凭据</span
            ></label
          >
          <template v-if="form.replace"
            ><label
              >连接方式<AppSelect
                v-model="form.transport"
                :options="[
                  { value: 'http', label: 'HTTP / SSE' },
                  { value: 'stdio', label: form.target==='desktop'?'stdio · 本机程序':'stdio · 云端程序' },
                ]"
              /></label
            ><label v-if="form.transport === 'http'"
              >服务地址<Input
                v-model="form.url"
                type="url"
                required
                placeholder="https://example.com/mcp" /></label
            ><template v-else
              ><label
                >启动程序<Input
                  v-model="form.command"
                  required
                  placeholder="npx、node 或程序绝对路径" /></label
              ><label
                >启动参数<textarea
                  v-model="form.args"
                  rows="2"
                  spellcheck="false"
                  placeholder='["-y", "package-name@version"]'
                />
              </label>
              <p class="settings-hint">
                {{ form.target==='desktop'?'程序在所选本机目录启动，拥有当前系统账号权限。':'程序在所选云端工作空间的隔离容器中启动。依赖需先在工作空间安装；需要联网的服务可使用 HTTP 连接。' }}
              </p></template
            ><label
              >{{ form.transport === "http" ? "请求头" : "环境变量" }}
              <span class="mcp-optional">JSON 对象，可选</span
              ><textarea
                v-model="form.secrets"
                rows="3"
                spellcheck="false"
                autocomplete="off"
                :placeholder="
                  form.transport === 'http'
                    ? '{&quot;Authorization&quot;: &quot;Bearer your-token&quot;}'
                    : '{&quot;API_KEY&quot;: &quot;your-token&quot;}'
                "
              /></label
          >
            <details v-if="form.transport === 'http'" class="mcp-oauth-options">
              <summary>OAuth 客户端（可选）</summary>
              <SettingsSelect v-model="form.clientRegistration" :options="[{value:'dcr',label:'动态注册 / 预注册客户端'},{value:'cimd',label:'客户端元数据文档（CIMD）'}]" label="OAuth 客户端注册方式" />
              <template v-if="form.clientRegistration === 'cimd'"><label>元数据文档地址<Input v-model="form.clientMetadataUrl" type="url" placeholder="https://example.com/zelos-client.json" required /></label><p class="settings-hint">需要服务支持 CIMD。保存后展开工具列表查看 Zelos 的元数据 JSON，并发布到上述公开 HTTPS 地址。</p></template>
              <template v-else><p class="settings-hint">留空使用动态注册；固定客户端请填写服务商提供的信息。</p><label>Client ID<Input v-model="form.clientId" autocomplete="off" /></label>
              <label>Client Secret<Input v-model="form.clientSecret" type="password" autocomplete="new-password" /></label></template>
              <label>授权范围<Input v-model="form.scope" placeholder="由服务提供，多个范围用空格分隔" /></label>
            </details>
            <details class="mcp-oauth-options"><summary>高级连接设置</summary>
              <label>工具默认展示<SettingsSelect v-model="form.exposure" label="工具默认展示" :options="[{value:'deferred',label:'按需发现'},{value:'direct',label:'始终可用'},{value:'codemode',label:'通过脚本调用'},{value:'hidden',label:'隐藏'}]" /></label>
              <label v-if="form.transport==='stdio'">启动目录<Input v-model="form.cwd" placeholder="留空使用工作空间；可填写相对目录" /></label>
              <label>服务说明<textarea v-model="form.description" rows="2" placeholder="留空使用 MCP 服务提供的说明" /></label>
              <label>凭据值（JSON）<textarea v-model="form.credentialValues" rows="2" autocomplete="off" spellcheck="false" placeholder='{"TOKEN":"..."}' /></label>
              <p class="settings-hint">请求头、参数和环境变量可引用 ${TOKEN}，只使用此连接中保存的值。</p>
            </details>
          </template>
          <label
            >无响应超时（秒）<Input
              v-model.number="form.timeout"
              type="number"
              min="1"
              max="2147468"
              required
          /></label>
          <p class="settings-hint">收到工具进度会重新计时，持续执行不会因总时长被中断。</p>
          <p v-if="error" class="form-error" role="alert">{{ error }}</p>
          <div class="mcp-form-actions">
            <Button
              type="button"
              variant="ghost"
              :disabled="!!busy"
              @click="editing = false"
              >取消</Button
            ><Button type="submit" :disabled="!!busy"
              ><Icon
                v-if="busy === 'save'"
                name="LoaderCircle"
                class="mcp-spin"
                :size="14"
              />保存配置</Button
            >
          </div>
        </form></DialogContent
      ></Dialog
    >
    <Dialog
      :open="!!deleting"
      @update:open="
        (value) => {
          if (!value && !busy) deleting = null;
        }
      "
      ><DialogContent
        ><DialogTitle>删除 {{ deleting?.name }}？</DialogTitle
        ><DialogDescription
          >删除连接配置和凭据，并停止正在进行的调用。外部服务和文件不会被删除。</DialogDescription
        >
        <div class="mcp-form-actions">
          <Button variant="ghost" :disabled="!!busy" @click="deleting = null"
            >取消</Button
          ><Button :disabled="!!busy" @click="deleting && remove(deleting)"
            >删除服务</Button
          >
        </div></DialogContent
      ></Dialog
    >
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
