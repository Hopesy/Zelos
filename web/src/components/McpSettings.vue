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

type Server = {
  id: string;
  name: string;
  target: string;
  workspaceId: string | null;
  transport: string;
  endpoint: string;
  enabled: boolean;
  version: number;
  timeoutMs: number;
  secretKeys: string[];
  tools: { name: string; description?: string; inputSchema?: unknown }[];
  checkedAt: string | null;
  error: string | null;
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
  target: "cloud",
  workspaceId: "",
  transport: "http",
  url: "",
  command: "npx",
  args: '["-y", "package-name@version"]',
  secrets: "{}",
  timeout: 60,
  replace: true,
});
const form = ref(empty());
const workspaces = computed(() =>
  zelos.workspaces.filter(
    (space) =>
      canUseWorkspace(space) &&
      (form.value.target !== "desktop" || space.execution_target === "desktop"),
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
          timeout: item.timeoutMs / 1000,
          replace: false,
        }
      : {}),
  };
  error.value = "";
  editing.value = true;
}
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
              }
            : {
                transport: "stdio",
                command: value.command.trim(),
                args: json(value.args, true),
                env: json(value.secrets),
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
    "连接成功，工具列表已刷新。",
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
      : "已启用，Agent 可在匹配的工作空间中发现工具。",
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
const workspaceName = (id: string | null) =>
  id
    ? zelos.workspaces.find((space) => space.id === id)?.name ||
      "工作空间不可用"
    : "全部工作空间";
</script>

<template>
  <div class="mcp-settings">
    <header class="mcp-heading">
      <div>
        <h2>MCP 工具</h2>
        <p>连接你的工具，让 Agent 在工作中直接使用</p>
      </div>
      <Button :disabled="!!busy" @click="open()"
        ><Icon name="Plus" :size="15" />添加服务</Button
      >
    </header>
    <div class="mcp-guide">
      <Icon name="Plug" :size="18" />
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
      <span class="mcp-empty-icon"><Icon name="Plug" :size="26" /></span>
      <h3>把常用工具连接到 Zelos</h3>
      <p>支持 HTTP / SSE 远程服务与本机 stdio 程序</p>
      <Button variant="outline" @click="open()">添加第一个 MCP 服务</Button>
    </div>
    <article
      v-for="item in items"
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
            {{ workspaceName(item.workspaceId) }} ·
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
                : item.enabled
                  ? "已启用"
                  : item.checkedAt
                    ? "已连接 · 未启用"
                    : "待测试"
          }}</span
        >
      </div>
      <code class="mcp-endpoint">{{ item.endpoint }}</code>
      <p v-if="item.error" class="form-error">{{ item.error }}</p>
      <div v-if="busy === item.id" class="mcp-progress" role="status">
        <Icon name="LoaderCircle" class="mcp-spin" :size="14" /><span>{{
          item.target === "desktop"
            ? "等待本机处理，请留意桌面端确认窗口…"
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
          <Icon name="Blocks" :size="14" />{{ item.tools.length }} 个工具<Icon
            name="ChevronDown"
            :size="12"
          /></button
        ><span class="mcp-last-check" :title="formatDate(item.checkedAt)">{{
          item.checkedAt ? "已验证" : "尚未验证"
        }}</span>
        <div class="mcp-actions">
          <Button
            variant="ghost"
            size="sm"
            :disabled="!!busy"
            @click="open(item)"
            >编辑</Button
          ><Button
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
        </details>
        <p v-if="query && !tools(item).length" class="settings-hint">
          没有匹配的工具
        </p>
        <p v-if="item.tools.length > 50" class="settings-hint">
          每次显示前 50 个匹配结果，可搜索缩小范围。
        </p>
      </div>
    </article>
    <p class="mcp-footnote">
      默认权限下，Agent
      调用前会请求确认。本机服务还需在桌面端授权。当前支持公开服务和请求头凭据；OAuth
      登录暂未接入。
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
              >执行位置<select
                v-model="form.target"
                @change="
                  form.workspaceId = '';
                  form.replace = true;
                  if (form.target === 'cloud') form.transport = 'http';
                "
              >
                <option value="cloud">云端 · 远程服务</option>
                <option value="desktop">本机 · 桌面执行器</option>
              </select></label
            ><label
              >工作空间<select
                v-model="form.workspaceId"
                :required="form.target === 'desktop'"
              >
                <option value="">
                  {{
                    form.target === "desktop"
                      ? "请选择已授权目录"
                      : "全部工作空间"
                  }}
                </option>
                <option
                  v-for="space in workspaces"
                  :key="space.id"
                  :value="space.id"
                >
                  {{ space.name }}
                </option>
              </select></label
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
              >连接方式<select v-model="form.transport">
                <option value="http">HTTP / SSE</option>
                <option v-if="form.target === 'desktop'" value="stdio">
                  stdio · 本机程序
                </option>
              </select></label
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
                程序在所选本机目录启动，拥有当前系统账号权限。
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
          ></template>
          <label
            >调用超时（秒）<Input
              v-model.number="form.timeout"
              type="number"
              min="5"
              max="120"
              required
          /></label>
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
.mcp-settings {
  max-width: 850px;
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
  border: 1px solid var(--border);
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
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 18px;
  margin-bottom: 14px;
  background: var(--wb-canvas);
}
.mcp-service-icon,
.mcp-empty-icon {
  display: grid;
  place-items: center;
  background: var(--wb-panel);
  border: 1px solid var(--border);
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
  margin: 15px 0;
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
  border-top: 1px solid var(--border);
}
.mcp-tool-list details {
  padding: 12px 0;
  border-bottom: 1px solid var(--border);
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
  border: 1px dashed var(--border);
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
  border: 1px solid var(--border);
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
