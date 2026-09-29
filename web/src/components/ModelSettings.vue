<script setup lang="ts">
import { ref, reactive, watch, computed, onBeforeUnmount } from "vue";
import { useZelos } from "@/stores/zelos";
import { api, post } from "@/lib/api";
import { DEFAULT_CONTEXT_WINDOW } from "@/lib/model-options";
import SettingsSelect from "./SettingsSelect.vue";
const zelos = useZelos(),
  busy = ref(false),
  error = ref(""),
  saved = ref(false);
const testing = ref(false),
  testResult = ref("");
const headers = ref<{ name: string; value: string }[]>([]);
const protocols = [
  { value: "openai-completions", label: "Chat Completions" },
  { value: "openai-responses", label: "Responses" },
  { value: "anthropic-messages", label: "Anthropic Messages" },
];
const outputOptions = [{ value: "auto", label: "自动 · 由模型服务决定" }, { value: "custom", label: "自定义上限" }];
const thinkingOptions = [
  { value: "off", label: "关闭" }, { value: "minimal", label: "最低" },
  { value: "low", label: "低" }, { value: "medium", label: "中" }, { value: "high", label: "高" },
];
let generation = 0;
const form = reactive({
  provider: "openai-completions",
  model: "",
  baseUrl: "https://api.openai.com/v1",
  apiKey: "",
  options: {
    contextWindow: DEFAULT_CONTEXT_WINDOW,
    outputLimit: 'auto',
    maxOutputTokens: 4096,
    reasoning: false,
    vision: false,
    thinkingLevel: "off",
  },
});
const endpointChanged = computed(() =>
  form.provider !== zelos.modelConfig.provider ||
  form.baseUrl.replace(/\/$/, "") !== zelos.modelConfig.baseUrl.replace(/\/$/, ""),
);
const capacityLabel = computed(() => {
  const size = form.options.contextWindow;
  if (!Number.isFinite(size) || size <= 0) return "—";
  return size >= 1_000_000 ? `${Number((size / 1_000_000).toFixed(2))}M` : `${Number((size / 1000).toFixed(1))}k`;
});
const dirty = computed(
  () =>
    form.provider !== zelos.modelConfig.provider ||
    form.model !== zelos.modelConfig.model ||
    form.baseUrl.replace(/\/$/, "") !==
      zelos.modelConfig.baseUrl.replace(/\/$/, "") ||
    !!form.apiKey.trim() ||
    JSON.stringify(form.options) !==
      JSON.stringify(zelos.modelConfig.options) ||
    headers.value.some((h) => !!h.value || !h.name.trim()) ||
    JSON.stringify(
      headers.value.map((h) => h.name.trim().toLowerCase()).sort(),
    ) !== JSON.stringify([...(zelos.modelConfig.headerNames || [])].sort()),
);
watch(
  () => zelos.user?.id,
  () => {
    generation++;
    busy.value = false;
    testing.value = false;
    error.value = "";
    testResult.value = "";
    saved.value = false;
    form.apiKey = "";
    headers.value = [];
  },
);
watch(form, () => {
  testResult.value = "";
  saved.value = false;
}, { flush: "sync" });
watch(
  headers,
  () => {
    testResult.value = "";
    saved.value = false;
  },
  { deep: true, flush: "sync" },
);
onBeforeUnmount(() => {
  generation++;
});
function chooseProvider() {
  if (
    ["https://api.openai.com/v1", "https://api.anthropic.com"].includes(
      form.baseUrl,
    )
  )
    form.baseUrl =
      form.provider === "anthropic-messages"
        ? "https://api.anthropic.com"
        : "https://api.openai.com/v1";
}
watch(
  () => zelos.modelConfig,
  (value) => {
    Object.assign(form, value, { apiKey: "", options: { ...value.options } });
    headers.value = (value.headerNames || []).map((name) => ({
      name,
      value: "",
    }));
  },
  { immediate: true, flush: "sync" },
);
async function save() {
  if (!zelos.requireLogin() || busy.value || testing.value) return;
  const current = generation;
  busy.value = true;
  error.value = "";
  saved.value = false;
  try {
    const names = headers.value.map((h) => h.name.trim().toLowerCase());
    if (names.some((name) => !name) || new Set(names).size !== names.length)
      throw Error("请求头名称不能为空或重复");
    const config = await post("/models", {
      ...form,
      headers: Object.fromEntries(
        headers.value.map((h, i) => [names[i], h.value]),
      ),
    });
    if (current !== generation) return;
    zelos.modelConfig = config;
    zelos.settings.model = zelos.modelConfig.model;
    form.apiKey = "";
    saved.value = true;
    zelos.notify("模型配置已保存");
  } catch (e) {
    if (current === generation) error.value = (e as Error).message;
  } finally {
    if (current === generation) busy.value = false;
  }
}
async function testConnection() {
  if (!zelos.requireLogin() || busy.value || testing.value || dirty.value)
    return;
  const current = generation;
  testing.value = true;
  error.value = "";
  testResult.value = "";
  try {
    const result = await api<{ latencyMs: number; model: string }>(
      "/models/test",
      {
        method: "POST",
        signal: AbortSignal.timeout(
          form.provider === "openai-responses" ? 95000 : 30000,
        ),
      },
    );
    if (current === generation)
      testResult.value = `连接成功 · ${result.model} · ${(result.latencyMs / 1000).toFixed(2)} 秒`;
  } catch (e) {
    if (current === generation) error.value = (e as Error).message;
  } finally {
    if (current === generation) testing.value = false;
  }
}
</script>
<template>
  <section class="model-settings">
    <header class="model-page-heading">
      <div><h2>模型配置</h2><p>连接模型服务，设置 Agent 的模型能力。</p></div>
      <span class="model-status" :class="{ configured: zelos.modelConfig.configured }">
        <span />{{ zelos.modelConfig.configured ? "已配置" : "未配置" }}
      </span>
    </header>

    <form v-if="zelos.authenticated" @submit.prevent="save">
      <fieldset :disabled="busy || testing" class="model-fields">
        <section class="model-section" aria-labelledby="model-connection-heading">
          <div class="section-heading"><Icon name="Plug" :size="15" /><h3 id="model-connection-heading">服务连接</h3></div>
          <div class="connection-grid">
            <div class="field-label">
              <span>接口协议</span>
              <SettingsSelect v-model="form.provider" :options="protocols" label="接口协议" :disabled="busy || testing" @update:model-value="chooseProvider" />
            </div>
            <label class="field-label">模型 ID
              <Input v-model.trim="form.model" required placeholder="供应商提供的模型标识" autocomplete="off" spellcheck="false" />
            </label>
            <label class="field-label full-width">API 地址
              <Input v-model.trim="form.baseUrl" type="url" required placeholder="https://api.example.com/v1" autocomplete="off" spellcheck="false" />
            </label>
            <label class="field-label full-width">
              <span class="field-caption">API Key<small v-if="zelos.modelConfig.hasApiKey && !endpointChanged"><Icon name="Lock" :size="11" />已加密保存</small></span>
              <Input v-model.trim="form.apiKey" type="password" autocomplete="new-password" :required="!zelos.modelConfig.hasApiKey || endpointChanged"
                :placeholder="zelos.modelConfig.hasApiKey && !endpointChanged ? '留空保留已保存的密钥' : '输入 API Key'" />
            </label>
          </div>
          <p class="field-hint">{{ endpointChanged ? "服务地址或协议已更改，请重新填写密钥和请求头值。" : "密钥加密保存在服务端，仅用于模型请求。" }}</p>
        </section>

        <section class="model-section" aria-labelledby="model-capabilities-heading">
          <div class="section-heading"><Icon name="SlidersHorizontal" :size="15" /><h3 id="model-capabilities-heading">模型能力</h3><span class="capacity-badge">{{ capacityLabel }} 上下文</span></div>
          <div class="connection-grid">
            <label class="field-label">
              <span class="field-caption">上下文窗口<small>tokens</small></span>
              <Input v-model.number="form.options.contextWindow" type="number" min="8192" max="2000000" step="1" required />
            </label>
            <div v-if="form.provider !== 'anthropic-messages'" class="field-label">
              <span>单次输出</span>
              <SettingsSelect v-model="form.options.outputLimit" :options="outputOptions" label="单次输出" :disabled="busy || testing" />
            </div>
            <label v-if="form.options.outputLimit === 'custom' || form.provider === 'anthropic-messages'" class="field-label">
              <span class="field-caption">输出上限<small>tokens</small></span>
              <Input v-model.number="form.options.maxOutputTokens" type="number" min="256" max="65536" step="1" required />
            </label>
          </div>
          <p class="field-hint context-hint">
            <span>默认 1M（1,000,000 tokens），用于计算用量和自动整理。</span>
            <button v-if="form.options.contextWindow !== DEFAULT_CONTEXT_WINDOW" type="button" @click="form.options.contextWindow = DEFAULT_CONTEXT_WINDOW">恢复默认</button>
          </p>
          <p v-if="form.provider === 'anthropic-messages'" class="field-hint">Anthropic 协议需要填写单次输出上限。</p>
          <div class="capability-row">
            <div><label for="model-reasoning">推理能力</label><p>为支持推理的模型启用思考强度设置</p></div>
            <Switch id="model-reasoning" v-model="form.options.reasoning" :disabled="busy || testing" />
          </div>
          <div v-if="form.options.reasoning" class="thinking-row">
            <span>思考强度</span><SettingsSelect v-model="form.options.thinkingLevel" :options="thinkingOptions" label="思考强度" :disabled="busy || testing" />
          </div>
          <div class="capability-row">
            <div><label for="model-vision">图片理解</label><p>允许支持视觉的模型直接读取图片</p></div>
            <Switch id="model-vision" v-model="form.options.vision" :disabled="busy || testing" />
          </div>
        </section>

        <details class="model-section model-headers">
          <summary><Icon name="Code2" :size="15" /><span>自定义请求头</span><small>{{ headers.length ? headers.length + " 项" : "可选" }}</small><Icon name="ChevronDown" :size="14" class="disclosure-arrow" /></summary>
          <div class="headers-body">
            <p class="field-hint">用于网关鉴权或兼容设置。已保存的值留空保留；更换地址或协议后需重新填写。</p>
            <div v-for="(header, index) in headers" :key="index" class="header-row">
              <Input v-model="header.name" :aria-label="`请求头名称 ${index + 1}`" placeholder="请求头名称" autocomplete="off" spellcheck="false" />
              <Input v-model="header.value" :aria-label="`请求头值 ${index + 1}`" type="password" autocomplete="new-password"
                :placeholder="!endpointChanged && zelos.modelConfig.headerNames?.includes(header.name.trim().toLowerCase()) ? '已保存 · 留空保留' : '请求头值'" />
              <Button type="button" variant="ghost" class="remove-header" :aria-label="`删除请求头 ${index + 1}`" @click="headers.splice(index, 1)"><Icon name="X" :size="14" /></Button>
            </div>
            <Button type="button" variant="outline" class="add-header" :disabled="headers.length >= 16" @click="headers.push({ name: '', value: '' })"><Icon name="Plus" :size="13" />添加请求头</Button>
          </div>
        </details>
      </fieldset>

      <div class="model-feedback" aria-live="polite">
        <p v-if="error" class="model-feedback-error" role="alert"><Icon name="CircleAlert" :size="14" />{{ error }}</p>
        <p v-else-if="testResult" class="model-feedback-success"><Icon name="Check" :size="14" />{{ testResult }}</p>
      </div>
      <footer class="model-footer">
        <div class="save-state">
          <span v-if="saved && !dirty"><Icon name="Check" :size="13" />已保存</span>
          <span v-else-if="dirty">有未保存的更改</span>
          <span v-else>{{ zelos.modelConfig.configured ? '配置已同步到账号' : '填写连接信息后保存' }}</span>
          <small>测试连接会发起一次简短的模型请求</small>
        </div>
        <div class="model-actions">
          <Button type="button" variant="outline" :disabled="busy || testing || dirty || !zelos.modelConfig.configured" :title="dirty ? '请先保存更改' : '使用已保存的配置发送测试请求，可能产生少量费用'" @click="testConnection">
            <Icon v-if="testing" name="LoaderCircle" :size="14" class="model-spinner" />{{ testing ? "连接中" : "测试连接" }}
          </Button>
          <Button type="submit" :disabled="busy || testing || (!dirty && zelos.modelConfig.configured)">
            <Icon v-if="busy" name="LoaderCircle" :size="14" class="model-spinner" />{{ busy ? "保存中" : "保存配置" }}
          </Button>
        </div>
      </footer>
    </form>
    <div v-else class="model-login"><Icon name="Lock" :size="24" /><p>登录后配置你的模型服务</p><Button @click="zelos.requestLogin()">登录账号</Button></div>
  </section>
</template>

<style scoped>
.model-settings { padding: 0 4px; min-width: 0; container-type: inline-size; }
.model-page-heading { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 0 2px 20px; }
.model-page-heading h2 { font-size: 18px; font-weight: 600; letter-spacing: -.3px; }
.model-page-heading p { margin-top: 6px; font-size: 12px; line-height: 1.6; color: var(--wb-secondary); }
.model-status { display: inline-flex; align-items: center; gap: 6px; color: var(--wb-tertiary); font-size: 11px; white-space: nowrap; }
.model-status > span { width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
.model-status.configured { color: var(--z-success); }
.model-fields { gap: 12px; }
.model-section { border: 1px solid var(--wb-line); border-radius: 12px; background: var(--wb-canvas); padding: 18px; min-width: 0; }
.section-heading { display: flex; align-items: center; gap: 8px; margin-bottom: 18px; color: var(--wb-secondary); }
.section-heading h3 { color: var(--wb-text); font-size: 13px; font-weight: 550; }
.capacity-badge { margin-left: auto; border-radius: 5px; padding: 2px 6px; color: var(--wb-secondary); background: var(--wb-panel); font-size: 10px; font-variant-numeric: tabular-nums; }
.connection-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 14px 16px; }
.model-settings .field-label { display: flex; flex-direction: column; gap: 7px; min-width: 0; margin: 0; font-size: 12px; font-weight: 400; color: var(--wb-secondary); }
.full-width { grid-column: 1 / -1; }
.field-caption { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.field-caption small { display: inline-flex; align-items: center; gap: 4px; font-size: 10px; color: var(--wb-tertiary); }
.model-settings :deep(input) { width: 100%; height: 36px; min-width: 0; padding: 0 11px; font-size: 12px; font-variant-numeric: tabular-nums; border: 1px solid var(--wb-line); border-radius: 8px; color: var(--wb-text); background: var(--wb-canvas); box-shadow: none; }
.model-settings :deep(input::placeholder) { color: var(--wb-tertiary); }
.model-settings :deep(input:focus-visible) { border-color: var(--z-border-strong); outline: 2px solid var(--ring); outline-offset: 1px; }
.field-hint { margin: 10px 0 0; color: var(--wb-tertiary); font-size: 11px; line-height: 1.7; }
.context-hint { display: flex; flex-wrap: wrap; gap: 3px 10px; }
.context-hint button { color: var(--wb-secondary); text-decoration: underline; text-underline-offset: 3px; }
.capability-row { display: flex; align-items: center; justify-content: space-between; gap: 20px; margin-top: 15px; padding-top: 15px; border-top: 1px solid var(--wb-line); }
.capability-row label { font-size: 12px; color: var(--wb-text); cursor: pointer; }
.capability-row p { margin-top: 4px; color: var(--wb-tertiary); font-size: 11px; line-height: 1.6; }
.thinking-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding-top: 13px; color: var(--wb-secondary); font-size: 12px; }
.thinking-row :deep(.settings-select) { width: 148px; }
.model-headers { padding: 0; }
.model-headers summary { display: flex; align-items: center; gap: 8px; padding: 15px 18px; font-size: 12px; cursor: pointer; color: var(--wb-secondary); list-style: none; }
.model-headers summary::-webkit-details-marker { display: none; }
.model-headers summary > span { color: var(--wb-text); font-weight: 500; }
.model-headers summary small { margin-left: auto; color: var(--wb-tertiary); font-size: 11px; }
.disclosure-arrow { transition: transform 160ms ease; }
.model-headers[open] .disclosure-arrow { transform: rotate(180deg); }
.headers-body { padding: 0 18px 16px; display: grid; gap: 12px; }
.headers-body .field-hint { margin-top: 0; }
.header-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr) 28px; gap: 8px; align-items: center; }
.remove-header { width: 28px; height: 28px; padding: 0; color: var(--wb-tertiary); }
.add-header { justify-self: start; height: 29px; font-size: 11px; }
.model-feedback:empty { display: none; }
.model-feedback p { display: flex; align-items: flex-start; gap: 7px; margin-top: 12px; border-radius: 8px; padding: 10px 12px; font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.model-feedback :deep(svg) { flex-shrink: 0; margin-top: 3px; }
.model-feedback-error { background: var(--z-danger-soft); color: var(--z-danger); }
.model-feedback-success { background: var(--z-success-soft); color: var(--z-success); }
.model-footer { position: sticky; bottom: 0; z-index: 2; display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-top: 16px; padding: 14px 0 18px; background: var(--wb-panel); border-top: 1px solid var(--wb-line); }
.save-state { display: grid; gap: 4px; min-width: 0; font-size: 11px; color: var(--wb-secondary); }
.save-state span { display: flex; align-items: center; gap: 5px; }
.save-state small { font-size: 10px; color: var(--wb-tertiary); }
.model-actions { display: flex; gap: 8px; flex-shrink: 0; }
.model-actions > button { height: 33px; padding: 0 13px; font-size: 12px; border-radius: 8px; }
.model-login { display: grid; justify-items: center; gap: 16px; padding: 64px 20px; color: var(--wb-secondary); font-size: 13px; }
.model-spinner { animation: model-spin 1s linear infinite; }
@keyframes model-spin { to { transform: rotate(360deg); } }
@container (max-width: 420px) {
  .connection-grid { grid-template-columns: minmax(0, 1fr); }
  .model-section { padding: 16px; }
  .model-headers { padding: 0; }
  .model-footer { flex-wrap: wrap; }
  .save-state small { display: none; }
  .model-actions { margin-left: auto; }
  .header-row { grid-template-columns: minmax(0, 1fr) 28px; }
  .header-row > :first-child { grid-column: 1 / -1; }
}
@media (prefers-reduced-motion: reduce) {
  .disclosure-arrow { transition: none; }
  .model-spinner { animation: none; }
}
</style>
