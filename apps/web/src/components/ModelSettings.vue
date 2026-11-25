<script setup lang="ts">
import ModelAccounts from './ModelAccounts.vue';
import LlamaModels from './LlamaModels.vue';
import FieldHint from './FieldHint.vue';
import { ref, reactive, watch, computed, onBeforeUnmount, nextTick, useId } from "vue";
import { useZelos } from "@/stores/zelos";
import { api, post } from "@/lib/api";
import { DEFAULT_CONTEXT_WINDOW, DEFAULT_THINKING_LEVEL } from "@/lib/model-options";
import SettingsSelect from "./SettingsSelect.vue";
import ThinkingSlider from "./ThinkingSlider.vue";
import ModelPricingSettings from './ModelPricingSettings.vue';
import ModelSamplingSettings from './ModelSamplingSettings.vue';
import ModelRuntimeSettings from './ModelRuntimeSettings.vue';
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
defineProps<{ taskId?: string }>();
const zelos = useZelos(),
  busy = ref(false),
  error = ref(""),
  saved = ref(false);
const testing = ref(false),
  testResult = ref(""),
  testFailed = ref(false),
  showKey = ref(false);
const revealedKey=ref(''),keyLoading=ref(false);
let revealController:AbortController|undefined,revealVersion=0;
function hideKey(){revealController?.abort();revealVersion++;keyLoading.value=false;revealedKey.value='';showKey.value=false;}
function editKey(value:string|number){revealController?.abort();revealVersion++;keyLoading.value=false;revealedKey.value='';form.apiKey=String(value).trim();}
async function toggleKey(){
  if(showKey.value){hideKey();return;}
  if(form.apiKey){showKey.value=true;return;}
  if(!zelos.modelConfig.hasApiKey||endpointChanged.value||keyLoading.value)return;
  const version=++revealVersion,current=generation,controller=new AbortController();revealController=controller;keyLoading.value=true;error.value='';
  try{const value=await api<{apiKey:string}>('/models/key/reveal',{method:'POST',body:JSON.stringify({provider:form.provider,baseUrl:form.baseUrl}),signal:controller.signal});if(version!==revealVersion||current!==generation)return;revealedKey.value=value.apiKey;showKey.value=true;}
  catch(e){if(version===revealVersion&&current===generation&&!controller.signal.aborted)error.value=(e as Error).message;}
  finally{if(version===revealVersion)keyLoading.value=false;}
}
const headers = ref<{ name: string; value: string }[]>([]);
const formElement = ref<HTMLFormElement | null>(null);
const formId = useId();
const scrollElement = ref<HTMLElement | null>(null);
const manualIds = ref("");
const modelSearch = ref("");
const candidates = ref<string[]>([]);
const discovering = ref(false);
const discoveryError = ref("");
const modelListOpen = ref(false);
const modelPullButton = ref<HTMLButtonElement | null>(null);
const modelSearchInput = ref<HTMLInputElement | null>(null);
let discoveryController: AbortController | undefined;
const protocols = [
  { value: "openai-completions", label: "Chat Completions" },
  { value: "openai-responses", label: "Responses" },
  { value: "anthropic-messages", label: "Anthropic Messages" },
  { value: "google-generative-ai", label: "Google Gemini" },
  { value: "mistral-conversations", label: "Mistral" },
  { value: "azure-openai-responses", label: "Azure Responses" },
];
const manualConnection = ref(false);
const tabs = [{ id: 'connection', label: '连接与模型' }, { id: 'generation', label: '回复偏好' }, { id: 'advanced', label: '高级设置' }] as const;
const activeTab = ref<string>('connection');
watch(activeTab, () => { if (scrollElement.value) scrollElement.value.scrollTop = 0;if(activeTab.value!=='connection')hideKey(); }, { flush: 'sync' });
function tabKeys(event: KeyboardEvent, index: number) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
  activeTab.value = tabs[next]!.id;
  (event.currentTarget as HTMLElement).parentElement?.querySelectorAll<HTMLButtonElement>('button')[next]?.focus();
}
const nativeConnection = computed(() => !!zelos.modelConfig.accountProvider && !manualConnection.value);
const outputOptions = [
  { value: "auto", label: "自动 · 由模型服务决定" },
  { value: "custom", label: "自定义上限" },
];
let generation = 0;
const form = reactive({
  provider: "openai-completions",
  model: "",
  modelIds: [] as string[],
  baseUrl: "https://api.openai.com/v1",
  apiKey: "",
  options: {
    contextWindow: DEFAULT_CONTEXT_WINDOW,
    contextWindowMode: 'auto',
    outputLimit: "auto",
    maxOutputTokens: 4096,
    reasoning: true,
    vision: true,
    thinkingLevel: DEFAULT_THINKING_LEVEL,
    modelPrices: {} as Record<string, {input:number;output:number;cacheRead:number;cacheWrite:number}|null>,
    cacheWarming: 'off',
    samplingParams: {} as Record<string, number>,
    samplingParamsByThinkingLevel: {} as Record<string, Record<string, number>>,
    harness:{} as Record<string,any>,
  },
});
const endpointChanged = computed(
  () =>
    form.provider !== zelos.modelConfig.provider ||
    form.baseUrl.replace(/\/$/, "") !==
      zelos.modelConfig.baseUrl.replace(/\/$/, ""),
);
const thinkingDepth = computed({
  get: () => form.options.thinkingLevel,
  set: (level: string) => { form.options.thinkingLevel=level;form.options.reasoning=true; },
});
const thinkingLevels=ref<string[]>([]),thinkingLoading=ref(false),thinkingError=ref('');
let thinkingRequest=0;
watch(()=>[form.provider,form.model,nativeConnection.value,zelos.user?.id],async()=>{
  const request=++thinkingRequest;thinkingError.value='';thinkingLevels.value=[];
  if(!form.model||!zelos.user){thinkingLoading.value=false;return;}
  thinkingLoading.value=true;
  try{
    const result=await post<{levels:string[]}>('/models/thinking-levels',{provider:form.provider,model:form.model,...(nativeConnection.value?{accountProvider:zelos.modelConfig.accountProvider}:{})});
    if(request===thinkingRequest)thinkingLevels.value=result.levels;
  }catch(error){if(request===thinkingRequest)thinkingError.value=(error as Error).message;}
  finally{if(request===thinkingRequest)thinkingLoading.value=false;}
},{immediate:true});
const capacityLabel = computed(() => {
  const size = form.options.contextWindow;
  if (!Number.isFinite(size) || size <= 0) return "—";
  return size >= 1_000_000
    ? `${Number((size / 1_000_000).toFixed(2))}M`
    : `${Number((size / 1000).toFixed(1))}k`;
});
const dirty = computed(
  () =>
    form.provider !== zelos.modelConfig.provider ||
    form.model !== zelos.modelConfig.model ||
    JSON.stringify(form.modelIds) !==
      JSON.stringify(zelos.modelConfig.modelIds) ||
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
const statusLabel = computed(() => {
  if (busy.value) return "保存中";
  if (testing.value) return "测试中";
  if (dirty.value) return "待保存";
  if (testFailed.value) return "连接失败";
  if (testResult.value) return "连接正常";
  return zelos.modelConfig.configured ? "已配置" : "待配置";
});
const capabilitySummary = computed(() =>
  [
    form.options.contextWindowMode === 'auto' ? '自动匹配上下文' : `${capacityLabel.value} 上下文`,
    form.options.outputLimit === "custom"
      ? "自定义输出"
      : "自动输出",
    ...(form.options.reasoning ? ["推理"] : []),
    ...(form.options.vision ? ["图片理解"] : []),
  ].join(" · "),
);
const protocolHint = computed(() =>
  form.provider === 'google-generative-ai' ? '填写 Gemini 服务地址，包含 /v1beta 或服务要求的版本路径。' :
  form.provider === 'azure-openai-responses' ? '填写 Azure 部署服务地址；模型 ID 使用部署名称。' :
  form.provider === 'mistral-conversations' ? '填写 Mistral 服务根地址，无需追加 /v1/chat/completions。' :
  form.provider === "anthropic-messages"
    ? "填写服务根地址，无需追加 /messages。"
    : "填写服务根地址，无需追加 /chat/completions 或 /responses。",
);
function clearFeedback() {
  error.value = "";
  testResult.value = "";
  testFailed.value = false;
  saved.value = false;
}
function resetForm(value = zelos.modelConfig) {
  hideKey();
  Object.assign(form, value, {
    apiKey: "",
    modelIds: [...value.modelIds],
    options: { ...structuredClone(JSON.parse(JSON.stringify(value.options))), samplingParams: { ...value.options.samplingParams }, samplingParamsByThinkingLevel: JSON.parse(JSON.stringify(value.options.samplingParamsByThinkingLevel || {})), vision: value.options.vision !== false },
  });
  candidates.value = [...new Set([...candidates.value, ...value.modelIds])];
  headers.value = (value.headerNames || []).map((name) => ({
    name,
    value: "",
  }));
  showKey.value = false;
  clearFeedback();
}
function revealInvalidField(event: Event) {
  if (!(event.target instanceof HTMLElement)) return;
  const field = event.target;
  if (field.getClientRects().length) return;
  event.preventDefault();
  const panel = field.closest<HTMLElement>('[data-model-tab]');
  if (panel) activeTab.value = panel.dataset.modelTab!;
  for (let node: HTMLElement | null = field; node; node = node.parentElement) if (node instanceof HTMLDetailsElement) node.open = true;
  void nextTick(() => { field.focus(); if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) field.reportValidity(); });
}
watch(
  () => zelos.user?.id,
  () => {
    generation++;
    hideKey();
    manualConnection.value = false;
    discoveryController?.abort();
    discovering.value = false;
    candidates.value = [];
    manualIds.value = "";
    modelSearch.value = "";
    discoveryError.value = "";
    modelListOpen.value = false;
    busy.value = false;
    testing.value = false;
    error.value = "";
    testResult.value = "";
    testFailed.value = false;
    saved.value = false;
    form.apiKey = "";
    showKey.value = false;
    headers.value = [];
  },
);
watch(form, clearFeedback, { flush: "sync" });
watch(headers, clearFeedback, { deep: true, flush: "sync" });
onBeforeUnmount(() => {
  generation++;
  thinkingRequest++;
  hideKey();
  discoveryController?.abort();
});
watch(
  () => [form.provider, form.baseUrl.replace(/\/+$/, "")],
  () => {
    hideKey();
    discoveryController?.abort();
    candidates.value = [...form.modelIds];
    discoveryError.value = "";
    modelListOpen.value = false;
  },
);
function chooseProvider() {
  const urls:Record<string,string>={'openai-completions':'https://api.openai.com/v1','openai-responses':'https://api.openai.com/v1','anthropic-messages':'https://api.anthropic.com','google-generative-ai':'https://generativelanguage.googleapis.com/v1beta','mistral-conversations':'https://api.mistral.ai','azure-openai-responses':'https://your-resource.openai.azure.com/openai/v1'};
  if(Object.values(urls).includes(form.baseUrl))form.baseUrl=urls[form.provider]||form.baseUrl;
}
watch(
  () => zelos.modelConfig,
  (value) => resetForm(value),
  { immediate: true, flush: "sync" },
);
function requestHeaders() {
  const names = headers.value.map((h) => h.name.trim().toLowerCase());
  if (names.some((name) => !name) || new Set(names).size !== names.length)
    throw Error("请求头名称不能为空或重复");
  return Object.fromEntries(headers.value.map((h, i) => [names[i], h.value]));
}
const visibleModels = computed(() =>
  candidates.value.filter((id) =>
    id.toLowerCase().includes(modelSearch.value.trim().toLowerCase()),
  ),
);
async function save(notify = true) {
  if (!zelos.requireLogin() || busy.value || testing.value || discovering.value)
    return false;
  const current = generation;
  busy.value = true;
  error.value = "";
  saved.value = false;
  try {
    const config = nativeConnection.value ? await post(`/model-accounts/${encodeURIComponent(zelos.modelConfig.accountProvider!)}/options`,form.options) : await post("/models", {
      ...form,
      headers: requestHeaders(),
    });
    if (current !== generation) return false;
    await window.zelosDesktop?.models?.sync(false);
    if (current !== generation) return false;
    zelos.acceptModelConfig(config);
    form.apiKey = "";
    saved.value = true;
    if (notify) zelos.notify("模型配置已保存");
    return true;
  } catch (e) {
    if (current === generation) error.value = (e as Error).message;
    return false;
  } finally {
    if (current === generation) busy.value = false;
  }
}
async function saveSelection(ids: string[], preferred = form.model) {
  if (
    busy.value ||
    testing.value ||
    discovering.value ||
    !formElement.value?.reportValidity()
  )
    return false;
  const previous = { model: form.model, ids: [...form.modelIds] },
    current = generation;
  form.modelIds = ids;
  form.model = ids.includes(preferred) ? preferred : ids[0] || "";
  const ok = await save(false);
  if (!ok && current === generation) {
    const message = error.value;
    form.modelIds = previous.ids;
    form.model = previous.model;
    error.value = message;
  }
  return ok;
}
async function toggleModel(id: string, event: Event) {
  const selected = form.modelIds.includes(id);
  (event.target as HTMLInputElement).checked = selected;
  await saveSelection(
    selected
      ? form.modelIds.filter((value) => value !== id)
      : [...form.modelIds, id],
  );
}
async function addModels() {
  const ids = [
    ...new Set(manualIds.value.split(/[\s,，;；]+/).filter(Boolean)),
  ];
  if (!ids.length) return;
  if (ids.some((id) => id.length > 200)) {
    error.value = "模型 ID 不能超过 200 个字符";
    return;
  }
  if (await saveSelection([...new Set([...form.modelIds, ...ids])])) {
    manualIds.value = "";
    modelSearch.value = "";
  }
}
async function discoverModels() {
  if (
    !zelos.requireLogin() ||
    busy.value ||
    testing.value ||
    discovering.value ||
    !formElement.value?.reportValidity()
  )
    return;
  const current = generation,
    controller = new AbortController();
  discoveryController = controller;
  modelListOpen.value = true;
  discovering.value = true;
  error.value = "";
  discoveryError.value = "";
  try {
    const result = await api<{ modelIds: string[] }>("/models/discover", {
      method: "POST",
      body: JSON.stringify({
        provider: form.provider,
        baseUrl: form.baseUrl,
        apiKey: form.apiKey,
        headers: requestHeaders(),
      }),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(25000)]),
    });
    if (current !== generation || controller.signal.aborted) return;
    candidates.value = [
      ...new Set([...form.modelIds, ...candidates.value, ...result.modelIds]),
    ];
  } catch (e) {
    if (current === generation && !controller.signal.aborted)
      discoveryError.value = (e as Error).message;
  } finally {
    if (current === generation) discovering.value = false;
  }
}
async function openModels() {
  if (modelListOpen.value) {
    modelListOpen.value = false;
    return;
  }
  modelSearch.value = "";
  await discoverModels();
}
async function testConnection() {
  if (!zelos.requireLogin() || busy.value || testing.value || dirty.value)
    return;
  const current = generation;
  testing.value = true;
  error.value = "";
  testResult.value = "";
  testFailed.value = false;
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
    if (current === generation) {
      error.value = (e as Error).message;
      testFailed.value = true;
    }
  } finally {
    if (current === generation) testing.value = false;
  }
}
</script>
<template>
  <section class="model-settings">
    <header class="model-page-heading">
      <div class="model-heading-copy">
        <h2>模型配置</h2>
        <p>连接模型服务，选择你要使用的模型。</p>
      </div>
      <span
        v-if="zelos.authenticated"
        class="model-status"
        :class="{
          connected: !!testResult && !dirty,
          failed: testFailed && !dirty,
          pending: dirty,
        }"
        role="status"
      >
        <Icon
          :name="
            busy || testing || discovering
              ? 'LoaderCircle'
              : dirty
                ? 'Pencil'
                : testFailed
                  ? 'CircleAlert'
                  : testResult
                    ? 'Check'
                    : 'Plug'
          "
          :size="12"
          :class="{ 'model-spinner': busy || testing || discovering }"
        />{{ statusLabel }}
      </span>
    </header>
    <nav v-if="zelos.authenticated" class="model-tabs" role="tablist" aria-label="模型设置分类">
      <button v-for="(tab,index) in tabs" :id="'model-tab-'+tab.id" :key="tab.id" type="button" role="tab" :aria-selected="activeTab===tab.id" :aria-controls="'model-panel-'+tab.id" :tabindex="activeTab===tab.id?0:-1" @click="activeTab=tab.id" @keydown="tabKeys($event,index)">{{tab.label}}</button>
    </nav>
    <div v-if="zelos.authenticated" ref="scrollElement" class="model-scroll">
    <div v-show="activeTab==='connection'" class="model-connections">
      <ModelAccounts :task-id="taskId" @custom="manualConnection=true" @selected="manualConnection=false" />
      <LlamaModels />
    </div>

    <form
      :id="formId"
      ref="formElement"
      class="model-form"
      @submit.prevent="save()"
      @invalid.capture="revealInvalidField"
    >
      <fieldset :disabled="busy || testing || discovering" class="model-fields">
        <div id="model-panel-connection" v-show="activeTab==='connection'" class="model-panel connection-panel" role="tabpanel" aria-labelledby="model-tab-connection" data-model-tab="connection">
        <p v-if="nativeConnection" class="native-model-summary"><Icon name="Check" :size="15"/><span>已使用供应商账号连接<strong>{{form.modelIds.join(' · ')}}</strong></span></p>
        <section
          class="model-section"
          aria-labelledby="model-connection-heading" v-if="!nativeConnection"
        >
          <div class="model-section-heading">
            <span class="model-section-icon"
              ><Icon name="Server" :size="16"
            /></span>
            <div>
              <h3 id="model-connection-heading">连接信息</h3>
            </div>
          </div>
          <div class="connection-grid service-connection-grid">
            <div class="field-label protocol-field">
              <span>接口协议</span>
              <SettingsSelect
                v-model="form.provider"
                :options="protocols"
                label="接口协议"
                :disabled="busy || testing || discovering"
                @update:model-value="chooseProvider"
              />
            </div>
            <div class="field-label url-field">
              <div class="field-caption"><label for="model-api-url">API 地址</label><FieldHint :text="protocolHint" label="API 地址填写说明"/></div>
              <Input
                id="model-api-url"
                v-model.trim="form.baseUrl"
                type="url"
                required
                placeholder="https://api.example.com/v1"
                autocomplete="off"
                spellcheck="false"
              />
            </div>
            <div class="field-label full-width">
              <div class="field-caption">
                <label for="model-api-key">API Key</label>
              </div>
              <div class="model-key-input">
                <Icon
                  name="KeyRound"
                  :size="15"
                  class="model-key-icon"
                  aria-hidden="true"
                />
                <Input
                  id="model-api-key"
                  :model-value="form.apiKey || (showKey ? revealedKey : '')"
                  @update:model-value="editKey"
                  :type="showKey ? 'text' : 'password'"
                  autocomplete="new-password"
                  spellcheck="false"
                  :required="!zelos.modelConfig.hasApiKey || endpointChanged"
                  :aria-describedby="endpointChanged ? 'model-key-hint' : undefined"
                  :placeholder="
                    zelos.modelConfig.hasApiKey && !endpointChanged
                      ? '********'
                      : '输入 API Key'
                  "
                />
                <button
                  type="button"
                  class="model-key-toggle"
                  :aria-label="
                    showKey ? '隐藏密钥' : '显示密钥'
                  "
                  :aria-pressed="showKey"
                  :disabled="(!form.apiKey && (!zelos.modelConfig.hasApiKey || endpointChanged)) || busy || testing || discovering || keyLoading"
                  @click="toggleKey"
                >
                  <Icon :name="keyLoading ? 'LoaderCircle' : showKey ? 'EyeOff' : 'Eye'" :class="{'animate-spin':keyLoading}" :size="15" />
                </button>
              </div>
            </div>
          </div>
          <p
            v-if="endpointChanged"
            id="model-key-hint"
            class="field-hint key-hint"
            :class="{ 'endpoint-notice': endpointChanged }"
          >
            <Icon
              :name="endpointChanged ? 'Info' : 'ShieldCheck'"
              :size="13"
            />地址或协议已更改，请重新填写密钥和请求头值。
          </p>
        </section>

        <section
          class="model-section model-catalog"
          aria-labelledby="model-catalog-heading" v-if="!nativeConnection"
        >
          <Popover
            :open="modelListOpen"
            @update:open="
              (value) => (value ? openModels() : (modelListOpen = false))
            "
          >
            <div class="model-section-heading">
              <span class="model-section-icon"><Icon name="Blocks" :size="16"/></span>
              <div class="model-catalog-copy">
                <h3 id="model-catalog-heading">
                  <span class="model-catalog-label">模型 ID <FieldHint text="输入后按 Enter 添加，支持逗号或换行分隔多个 ID，也可从右侧拉取模型列表。" label="模型 ID 填写说明"/></span>
                  <span class="model-count">{{ form.modelIds.length }} 个已启用</span>
                </h3>
              </div>
            </div>
            <PopoverAnchor as-child>
              <div class="model-id-field">
                <div
                  class="model-id-tags"
                  aria-label="已启用的模型"
                >
                  <span
                    v-for="id in form.modelIds"
                    :key="id"
                    class="model-id-tag"
                  >
                    <span :title="id">{{ id }}</span
                    ><small v-if="id === form.model">默认</small>
                    <button
                      type="button"
                      :aria-label="`停用 ${id}`"
                      @click="
                        saveSelection(
                          form.modelIds.filter((value) => value !== id),
                        )
                      "
                    >
                      <Icon name="X" :size="11" />
                    </button>
                  </span>
                <div class="model-id-entry">
                  <textarea
                    v-model="manualIds"
                    aria-label="手动添加模型 ID"
                    rows="1"
                    spellcheck="false"
                    @keydown.enter.exact.prevent="
                      !$event.isComposing && addModels()
                    "
                  />
                  <button
                    v-if="manualIds.trim()"
                    type="button"
                    class="add-model-ids"
                    aria-label="添加模型 ID"
                    @click="addModels"
                  >
                    <Icon name="Plus" :size="14" />
                  </button>
                </div>
                </div>
                <PopoverTrigger as-child>
                  <button ref="modelPullButton" type="button" class="discover-models">
                    <Icon :name="discovering ? 'LoaderCircle' : 'RefreshCw'" :size="13" :class="{ 'model-spinner': discovering }"/>
                    {{ discovering ? "拉取中…" : "拉取模型" }}
                  </button>
                </PopoverTrigger>
              </div>
            </PopoverAnchor>
            <PopoverContent
              class="model-catalog-popover"
              align="start"
              side="top"
              :side-offset="6"
              aria-label="选择模型"
              @open-auto-focus.prevent="modelSearchInput?.focus()"
              @close-auto-focus.prevent="modelPullButton?.focus()"
            >
              <div class="model-popup-heading">
                <strong>选择模型</strong
                ><span>{{ form.modelIds.length }} 个已启用</span
                ><button
                  type="button"
                  aria-label="关闭模型列表"
                  @click="modelListOpen = false"
                >
                  <Icon name="X" :size="14" />
                </button>
              </div>
              <div class="model-search">
                <Icon name="Search" :size="14" /><input
                  ref="modelSearchInput"
                  v-model="modelSearch"
                  aria-label="筛选模型 ID"
                  placeholder="搜索模型 ID"
                />
              </div>
              <p v-if="discovering" class="model-popup-notice" role="status">
                <Icon
                  name="LoaderCircle"
                  :size="14"
                  class="model-spinner"
                />正在拉取模型…
              </p>
              <p
                v-else-if="discoveryError"
                class="model-popup-error"
                role="alert"
              >
                {{ discoveryError }}
              </p>
              <div
                class="model-catalog-scroll"
                role="group"
                aria-label="可用模型"
                :aria-busy="busy || discovering"
              >
                <div
                  v-for="id in visibleModels"
                  :key="id"
                  class="model-catalog-row"
                  :class="{ enabled: form.modelIds.includes(id) }"
                >
                  <label
                    ><input
                      type="checkbox"
                      :disabled="busy || testing || discovering"
                      :checked="form.modelIds.includes(id)"
                      :aria-label="`启用 ${id}`"
                      @change="toggleModel(id, $event)"
                    /><span :title="id">{{ id }}</span></label
                  >
                  <span v-if="id === form.model" class="default-model-badge"
                    >默认</span
                  >
                  <button
                    v-else-if="form.modelIds.includes(id)"
                    type="button"
                    class="set-default-model"
                    :disabled="busy || testing || discovering"
                    :aria-label="`将 ${id} 设为默认`"
                    @click="saveSelection([...form.modelIds], id)"
                  >
                    设为默认
                  </button>
                </div>
                <p
                  v-if="
                    !visibleModels.length && !discovering && !discoveryError
                  "
                  class="model-catalog-empty"
                >
                  {{
                    modelSearch
                      ? "没有匹配的模型"
                      : "服务未返回模型，可手动输入模型 ID"
                  }}
                </p>
              </div>
              <div class="model-popup-footer">
                <span role="status">{{
                  busy ? "保存中…" : error ? "保存失败，请重试" : "勾选即保存"
                }}</span
                ><button
                  type="button"
                  :disabled="busy || testing || discovering"
                  @click="discoverModels"
                >
                  重新拉取
                </button>
              </div>
              <p v-if="error" class="model-popup-error" role="alert">
                {{ error }}
              </p>
            </PopoverContent>
          </Popover>
        </section>

        </div>
        <div id="model-panel-generation" v-show="activeTab==='generation'" class="model-panel" role="tabpanel" aria-labelledby="model-tab-generation" data-model-tab="generation">
        <p class="model-panel-description">设置默认回复行为，也可以在对话中调整思考程度。</p>
        <section class="model-section model-thinking-section">
          <ThinkingSlider v-model="thinkingDepth" :levels="thinkingLevels" :disabled="busy || testing || discovering || thinkingLoading" />
          <p v-if="thinkingError" role="alert">{{thinkingError}}</p>
        </section>


        </div>
        <div id="model-panel-advanced" v-show="activeTab==='advanced'" class="model-panel" role="tabpanel" aria-labelledby="model-tab-advanced" data-model-tab="advanced">
        <p class="model-panel-description">按需调整费用、连接与运行策略，未设置的项目沿用默认值。</p>
        <ModelPricingSettings :models="form.modelIds" v-model:prices="form.options.modelPrices" v-model:warming="form.options.cacheWarming" />
        <details class="model-section model-disclosure model-capabilities">
          <summary>
            <span class="model-section-icon"
              ><Icon name="SlidersHorizontal" :size="16" /></span
            ><span class="disclosure-copy"
              ><strong>模型能力</strong
              ><small>{{ capabilitySummary }}</small></span
            ><Icon name="ChevronDown" :size="15" class="disclosure-arrow" />
          </summary>
          <div class="capabilities-body">
            <div class="connection-grid">
              <label class="field-label">
                <span class="field-caption"
                  >上下文窗口<small>tokens</small></span
                >
                <SettingsSelect
                  v-model="form.options.contextWindowMode"
                  :options="[{ value: 'auto', label: '按模型自动匹配' }, { value: 'custom', label: '自定义窗口' }]"
                  label="上下文窗口"
                  :disabled="busy || testing || discovering"
                />
                <Input
                  v-if="form.options.contextWindowMode === 'custom'"
                  v-model.number="form.options.contextWindow"
                  type="number"
                  min="8192"
                  max="2000000"
                  step="1"
                  required
                />
              </label>
              <div class="field-label">
                <span>单次输出</span>
                <SettingsSelect
                  v-model="form.options.outputLimit"
                  :options="outputOptions"
                  label="单次输出"
                  :disabled="busy || testing || discovering"
                />
              </div>
              <label
                v-if="form.options.outputLimit === 'custom'"
                class="field-label"
              >
                <span class="field-caption">输出上限<small>tokens</small></span>
                <Input
                  v-model.number="form.options.maxOutputTokens"
                  type="number"
                  min="256"
                  max="65536"
                  step="1"
                  required
                />
              </label>
            </div>
            <p class="field-hint context-hint">
              <span>{{ form.options.contextWindowMode === 'auto' ? '自动使用模型规格；无法识别时按 1M 处理，可切换为自定义。' : '按服务实际规格填写，用于上下文占用和自动整理。' }}</span>
              <button
                v-if="form.options.contextWindowMode === 'custom'"
                type="button"
                @click="form.options.contextWindowMode = 'auto'"
              >
                自动匹配
              </button>
            </p>
            <p v-if="form.provider === 'anthropic-messages'" class="field-hint">
              Anthropic 自动模式使用模型规格中的输出容量；未识别的模型可自定义上限。
            </p>
            <div class="capability-row">
              <span class="capability-icon"
                ><Icon name="Image" :size="16"
              /></span>
              <div class="capability-copy">
                <label for="model-vision">图片理解</label>
                <p>默认开启，可直接理解图片与截图；纯文本模型可关闭</p>
              </div>
              <Switch
                id="model-vision"
                v-model="form.options.vision"
                :disabled="busy || testing || discovering"
              />
            </div>
          </div>
        </details>

        <ModelSamplingSettings v-model:base="form.options.samplingParams" v-model:levels="form.options.samplingParamsByThinkingLevel" :protocol="form.provider" />
        <ModelRuntimeSettings v-model="form.options.harness" :models="form.modelIds" />

        <details v-if="!nativeConnection" class="model-section model-disclosure model-headers">
          <summary>
            <span class="model-section-icon"
              ><Icon name="Code2" :size="16" /></span
            ><span class="disclosure-copy"
              ><strong>自定义请求头</strong
              ><small>{{
                headers.length
                  ? `已添加 ${headers.length} 项`
                  : "可选，用于网关鉴权或兼容设置"
              }}</small></span
            ><Icon name="ChevronDown" :size="15" class="disclosure-arrow" />
          </summary>
          <div class="headers-body">
            <p class="field-hint">
              用于网关鉴权或兼容设置。已保存的值留空保留；更换地址或协议后需重新填写。
            </p>
            <div
              v-for="(header, index) in headers"
              :key="index"
              class="header-row"
            >
              <Input
                v-model="header.name"
                :aria-label="`请求头名称 ${index + 1}`"
                placeholder="请求头名称"
                autocomplete="off"
                spellcheck="false"
              />
              <Input
                v-model="header.value"
                :aria-label="`请求头值 ${index + 1}`"
                type="password"
                autocomplete="new-password"
                :placeholder="
                  !endpointChanged &&
                  zelos.modelConfig.headerNames?.includes(
                    header.name.trim().toLowerCase(),
                  )
                    ? '已保存 · 留空保留'
                    : '请求头值'
                "
              />
              <Button
                type="button"
                variant="ghost"
                class="remove-header"
                :aria-label="`删除请求头 ${index + 1}`"
                @click="headers.splice(index, 1)"
                ><Icon name="X" :size="14"
              /></Button>
            </div>
            <Button
              type="button"
              variant="outline"
              class="add-header"
              :disabled="headers.length >= 16"
              @click="headers.push({ name: '', value: '' })"
              ><Icon name="Plus" :size="13" />添加请求头</Button
            >
          </div>
        </details>
        </div>
      </fieldset>
    </form>
    </div>

      <footer v-if="zelos.authenticated" class="model-footer">
        <div
          v-if="error || testResult"
          class="model-feedback"
          aria-live="polite"
        >
          <p v-if="error" class="model-feedback-error" role="alert">
            <Icon name="CircleAlert" :size="14" />{{ error }}
          </p>
          <p v-else-if="testResult" class="model-feedback-success">
            <Icon name="Check" :size="14" />{{ testResult }}
          </p>
        </div>
        <div class="model-footer-main">
          <div class="save-state" role="status">
            <span v-if="saved && !dirty"
              ><Icon name="Check" :size="13" />已保存</span
            >
            <span v-else-if="dirty"
              ><i class="unsaved-dot" />有未保存的更改<button
                v-if="zelos.modelConfig.configured"
                type="button"
                class="reset-model"
                :disabled="busy || testing || discovering"
                @click="resetForm()"
              >
                还原
              </button></span
            >
            <span v-else><Icon v-if="zelos.modelConfig.configured" name="Check" :size="13" />{{
              zelos.modelConfig.configured
                ? "配置已同步到账号"
                : "填写连接信息后保存"
            }}</span>
            <small v-if="dirty || testing">{{
              dirty
                ? "保存后即可测试连接"
                : testing
                  ? "正在等待模型服务响应…"
                  : "测试会发送一条简短请求，按服务商规则计费"
            }}</small>
          </div>
          <div class="model-actions">
            <Button
              type="button"
              variant="outline"
              :disabled="
                busy ||
                testing ||
                discovering ||
                dirty ||
                !zelos.modelConfig.configured
              "
              :title="
                dirty
                  ? '请先保存更改'
                  : '使用已保存的配置发送测试请求，可能产生少量费用'
              "
              @click="testConnection"
            >
              <Icon
                :name="testing ? 'LoaderCircle' : 'Plug'"
                :size="14"
                :class="{ 'model-spinner': testing }"
              />{{ testing ? "测试中…" : "测试连接" }}
            </Button>
            <Button
              type="submit"
              :form="formId"
              :disabled="
                busy ||
                testing ||
                discovering ||
                (!dirty && zelos.modelConfig.configured)
              "
            >
              <Icon
                :name="busy ? 'LoaderCircle' : 'Check'"
                :size="14"
                :class="{ 'model-spinner': busy }"
              />{{ busy ? "保存中…" : "保存配置" }}
            </Button>
          </div>
        </div>
      </footer>
    <div v-else class="model-login">
      <Icon name="Lock" :size="24" />
      <p>登录后配置你的模型服务</p>
      <Button @click="zelos.requestLogin()">登录账号</Button>
    </div>
  </section>
</template>

<style scoped>
.model-settings {
  min-width: 0;
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  container-type: inline-size;
  --model-inset-left: 16px;
  --model-inset-right: 20px;
  --model-scrollbar: 10px;
}
:global(.settings-content[data-settings-section="models"]) { padding:0; overflow:hidden; scrollbar-gutter:auto; }
.model-scroll { flex:1; min-height:0; overflow-y:auto; overscroll-behavior-y:contain; scrollbar-gutter:stable; padding:16px calc(var(--model-inset-right) - var(--model-scrollbar)) 18px var(--model-inset-left); }
.model-scroll::-webkit-scrollbar { width:var(--model-scrollbar); }
.model-tabs { display:flex; flex-shrink:0; gap:22px; border-bottom:1px solid var(--wb-line); margin:0 var(--model-inset-right) 0 var(--model-inset-left); }
.model-tabs button { position:relative; padding:10px 0 12px; color:var(--wb-tertiary); font-size:12px; white-space:nowrap; }
.model-tabs button[aria-selected=true] { color:var(--wb-text); font-weight:600; }
.model-tabs button[aria-selected=true]::after { content:''; position:absolute; height:2px; bottom:-1px; left:0; right:0; background:var(--wb-text); border-radius:2px; }
.model-tabs button:hover { color:var(--wb-text); }
.model-tabs button:focus-visible { outline:2px solid var(--wb-secondary); outline-offset:3px; border-radius:3px; }
.model-connections { display:grid; grid-template-columns:minmax(0,320px) minmax(0,160px); gap:10px; margin-bottom:16px; }
.model-connections :deep(.model-accounts),.model-connections :deep(.llama-models) { margin:0; border-radius:10px; }
.model-connections :deep(.heading) { padding:10px 12px; gap:8px; align-items:center; }
.model-connections :deep(button[aria-expanded=false] > span > small) { display:none; }
.model-connections :deep(.account-heading b),.model-connections :deep(.heading b) { font-size:12px; }
.model-connections :deep(.account-heading small),.model-connections :deep(.heading small) { font-size:10px; line-height:1.5; }
.model-panel { display:grid; gap:12px; min-width:0; }
.model-panel-description { margin:0 0 2px; color:var(--wb-tertiary); font-size:11px; line-height:1.7; }
.connection-panel { gap:0; border:1px solid var(--wb-line); border-radius:12px; background:var(--wb-canvas); }
.connection-panel > .model-section { border:0; border-radius:0; padding:16px; background:transparent; }
.connection-panel > .model-section + .model-section { border-top:1px solid var(--wb-line); }
.native-model-summary { display:flex; align-items:flex-start; gap:8px; padding:16px; color:var(--wb-secondary); font-size:12px; }
.native-model-summary strong { display:block; margin-top:5px; font-weight:500; overflow-wrap:anywhere; color:var(--wb-text); }
.model-panel :deep(details.model-section) { border-radius:10px; }
.model-panel :deep(details.model-section > summary) { min-height:58px; padding:12px 14px; gap:10px; }
@container (max-width:420px) { .model-tabs { gap:20px; } .model-connections { grid-template-columns:minmax(0,320px); gap:8px; } .connection-panel > .model-section { padding:12px; } }
/* The picker is portalled; keep its styles independent of .model-settings. */
.model-catalog-copy {
  flex: 1;
  min-width: 0;
}
.model-catalog-copy h3 { display:flex; flex-wrap:wrap; align-items:center; column-gap:6px; }
.model-catalog-label { display:inline-flex; align-items:center; white-space:nowrap; }
.model-count {
  color: var(--wb-tertiary);
  font-size: 10px;
  font-weight: 400;
  white-space: nowrap;
}
.model-id-field {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  border: 1px solid var(--z-border-strong);
  border-radius: 9px;
  background: var(--wb-canvas);
  padding: 6px;
}
.model-id-field:focus-within {
  border-color: var(--z-border-strong);
  outline: none;
  box-shadow: 0 0 0 3px var(--z-focus-ring);
  outline-offset: 1px;
}
.model-id-tags {
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  max-height: 105px;
  overflow-y: auto;
  padding: 0;
}
.model-id-tag {
  display: inline-flex;
  min-width: 0;
  max-width: 100%;
  align-items: center;
  gap: 6px;
  padding: 3px 5px 3px 7px;
  border-radius: 5px;
  background: var(--wb-panel);
  color: var(--wb-secondary);
  font-size: 11px;
}
.model-id-tag > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.model-id-tag small {
  font-size: 9px;
  color: var(--wb-tertiary);
  flex-shrink: 0;
}
.model-id-tag button {
  display: grid;
  place-items: center;
  width: 17px;
  height: 17px;
  flex-shrink: 0;
  border-radius: 3px;
  color: var(--wb-tertiary);
}
.model-id-tag button:hover:not(:disabled) {
  background: var(--wb-hover);
  color: var(--wb-text);
}
.model-id-entry {
  display: flex;
  flex: 1 1 60px;
  min-width: 0;
  align-items: center;
  gap: 5px;
}
.model-id-entry textarea {
  flex: 1;
  min-width: 0;
  resize: none;
  height: 30px;
  border: 0;
  outline: 0;
  padding: 6px 5px;
  font: inherit;
  font-size: 12px;
  line-height: 18px;
  color: var(--wb-text);
  background: transparent;
}
.model-id-entry textarea::placeholder {
  color: var(--wb-tertiary);
}
.discover-models {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  height: 28px;
  margin-top: 1px;
  padding: 0 9px;
  border-radius: 5px;
  background: var(--wb-panel);
  color: var(--wb-secondary);
  font-size: 11px;
  white-space: nowrap;
}
.discover-models:hover:not(:disabled),
.discover-models[aria-expanded="true"] {
  color: var(--wb-text);
  background: var(--wb-hover);
}
.add-model-ids {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: 5px;
  color: var(--wb-secondary);
}
.add-model-ids:hover {
  background: var(--wb-hover);
  color: var(--wb-text);
}
:global(.model-catalog-popover[data-slot="popover-content"]) {
  width: var(--reka-popover-trigger-width);
  min-width: min(300px, calc(100vw - 24px));
  max-height: min(400px, var(--reka-popover-content-available-height, 400px));
  padding: 0;
  gap: 0;
  overflow: hidden;
}
.model-popup-heading {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
  padding: 10px 12px 8px;
}
.model-popup-heading strong {
  font-size: 12px;
  font-weight: 550;
}
.model-popup-heading > span {
  margin-left: auto;
  font-size: 10px;
  color: var(--wb-tertiary);
}
.model-popup-heading > button {
  display: grid;
  place-items: center;
  width: 23px;
  height: 23px;
  border-radius: 5px;
  color: var(--wb-tertiary);
}
.model-popup-heading > button:hover {
  background: var(--wb-hover);
  color: var(--wb-text);
}
.model-search {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  padding: 0 9px;
  margin: 0 10px 6px;
  gap: 7px;
  color: var(--wb-tertiary);
  border: 1px solid var(--z-border-strong);
  border-radius: 6px;
  background: var(--wb-canvas);
}
.model-search input {
  border: 0;
  border-radius: 0;
  outline: 0;
  padding: 0;
  height: 30px;
  width: 100%;
  min-width: 0;
  color: var(--wb-text);
  font-size: 12px;
  background: transparent;
}
.model-search input::placeholder {
  color: var(--wb-tertiary);
}
.model-search:focus-within {
  border-color: var(--z-border-strong);
}
.model-catalog-scroll {
  min-height: 0;
  max-height: 240px;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 2px 5px 5px;
}
.model-catalog-row {
  display: flex;
  align-items: center;
  min-height: 37px;
  padding: 6px 7px;
  gap: 8px;
  border-radius: 6px;
}
.model-catalog-row:hover {
  background: var(--wb-hover);
}
.model-catalog-row label {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 9px;
  min-width: 0;
  cursor: pointer;
  font-size: 12px;
  color: var(--wb-secondary);
}
.model-catalog-row.enabled label {
  color: var(--wb-text);
}
.model-catalog-row label span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.model-catalog-row input[type="checkbox"] {
  appearance: auto;
  width: 14px;
  height: 14px;
  padding: 0;
  margin: 0;
  flex-shrink: 0;
  accent-color: var(--wb-text);
  cursor: pointer;
}
.model-catalog-row input:disabled {
  cursor: default;
  opacity: 0.5;
}
.default-model-badge {
  border-radius: 4px;
  background: var(--wb-panel);
  color: var(--wb-secondary);
  padding: 2px 6px;
  font-size: 10px;
  white-space: nowrap;
}
.set-default-model {
  font-size: 10px;
  color: var(--wb-tertiary);
  padding: 3px 5px;
  border-radius: 4px;
  white-space: nowrap;
}
.set-default-model:hover {
  color: var(--wb-text);
  background: var(--wb-panel);
}
:is(.model-catalog-popover, .model-id-field) button:focus-visible {
  outline: none;
  box-shadow: 0 0 0 3px var(--z-focus-ring);
  outline-offset: 1px;
}
.model-catalog-empty {
  padding: 18px 10px;
  margin: 0;
  text-align: center;
  color: var(--wb-tertiary);
  font-size: 11px;
  line-height: 1.8;
}
.model-popup-footer {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  border-top: 1px solid var(--wb-line);
  color: var(--wb-tertiary);
  font-size: 11px;
}
.model-popup-footer button {
  color: var(--wb-secondary);
}
.model-popup-footer button:hover:not(:disabled) {
  color: var(--wb-text);
}
.model-popup-footer button:disabled {
  opacity: 0.5;
}
.model-popup-notice,
.model-popup-error {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0;
  padding: 10px 12px;
  color: var(--wb-secondary);
  font-size: 11px;
  line-height: 1.7;
}
.model-popup-error {
  color: var(--z-danger);
}
.model-page-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
  flex-shrink: 0;
  padding: 0 var(--model-inset-right) 0 var(--model-inset-left);
}
.model-heading-copy {
  min-width: 0;
}
.model-page-heading h2 {
  margin: 0;
  font-size: 19px;
  line-height: 1.5;
  font-weight: 650;
  letter-spacing: -0.4px;
}
.model-page-heading p {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--wb-tertiary);
}
.model-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 8px;
  border: 1px solid var(--z-border-strong);
  border-radius: 7px;
  background: var(--wb-canvas);
  color: var(--wb-secondary);
  font-size: 11px;
  white-space: nowrap;
}
.model-status.connected {
  color: var(--z-success);
  background: var(--z-success-soft);
  border-color: transparent;
}
.model-status.pending {
  color: var(--wb-text);
}
.model-status.failed {
  color: var(--z-danger);
  background: var(--z-danger-soft);
  border-color: transparent;
}
.model-form {
  margin: 0;
}
.model-fields {
  display: grid;
  gap: 10px;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.model-section {
  border: 1px solid var(--z-border-strong);
  border-radius: 12px;
  background: var(--wb-canvas);
  padding: 14px;
  min-width: 0;
}
.model-section-heading {
  display: flex;
  align-items: center;
  gap: 9px;
  margin-bottom: 13px;
}
.model-panel :deep(.model-section-icon) {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  border-radius: 7px;
  background: var(--wb-panel);
  color: var(--wb-secondary);
}
.model-section-heading h3 {
  margin: 0;
  color: var(--wb-text);
  font-size: 13px;
  font-weight: 550;
}
.model-section-heading p {
  margin: 3px 0 0;
  font-size: 11px;
  line-height: 1.5;
  color: var(--wb-tertiary);
}
.connection-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 11px 12px;
}
.service-connection-grid { grid-template-columns:minmax(0,1fr) minmax(0,1.6fr); }
@container(max-width:420px) { .service-connection-grid { grid-template-columns:1fr; } }
.model-settings .field-label {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  margin: 0;
  font-size: 12px;
  font-weight: 400;
  color: var(--wb-secondary);
}
.full-width {
  grid-column: 1 / -1;
}
.field-caption {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.field-caption small {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 10px;
  color: var(--wb-tertiary);
}
.model-settings :deep(input:where(:not([type="checkbox"]):not([type="radio"]):not([type="range"]))) {
  width: 100%;
  height: 34px;
  min-width: 0;
  padding: 0 10px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  border: 1px solid var(--z-border-strong);
  border-radius: 8px;
  color: var(--wb-text);
  background: var(--wb-canvas);
  box-shadow: none;
}
.model-settings :deep(input::placeholder) {
  color: var(--wb-tertiary);
}
.model-settings :deep(input:focus-visible) {
  border-color: var(--z-border-strong);
  outline: none;
  box-shadow: 0 0 0 3px var(--z-focus-ring);
  outline-offset: 1px;
}
.model-settings :deep(.settings-select) {
  width: 100%;
  min-width: 0;
  height: 34px;
  min-height: 34px;
  padding: 0 10px;
  font-size: 12px;
  border-radius: 8px;
}
.input-hint {
  font-size: 10px;
  font-weight: 400;
  line-height: 1.6;
  color: var(--wb-tertiary);
}
.model-key-input {
  position: relative;
}
.model-settings .model-key-input :deep(input) {
  padding-left: 33px;
  padding-right: 36px;
}
.model-key-icon {
  position: absolute;
  top: 10px;
  left: 10px;
  color: var(--wb-tertiary);
  pointer-events: none;
}
.model-key-toggle {
  position: absolute;
  right: 3px;
  top: 3px;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: 6px;
  color: var(--wb-tertiary);
}
.model-key-toggle:hover:not(:disabled) {
  background: var(--wb-hover);
  color: var(--wb-text);
}
.model-key-toggle:disabled {
  opacity: 0.4;
}
.field-hint {
  margin: 9px 0 0;
  color: var(--wb-tertiary);
  font-size: 11px;
  line-height: 1.6;
}
.key-hint {
  display: flex;
  align-items: flex-start;
  gap: 6px;
}
.key-hint :deep(svg) {
  flex-shrink: 0;
  margin-top: 2px;
}
.endpoint-notice {
  padding: 8px 10px;
  border-radius: 7px;
  background: var(--wb-panel);
  color: var(--wb-secondary);
}
.context-hint {
  display: flex;
  flex-wrap: wrap;
  gap: 3px 10px;
}
.context-hint button {
  color: var(--wb-secondary);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.capability-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--wb-line);
}
.capability-icon {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  flex-shrink: 0;
  border-radius: 8px;
  background: var(--wb-panel);
  color: var(--wb-tertiary);
}
.capability-copy {
  flex: 1;
  min-width: 0;
}
.capability-row label {
  font-size: 12px;
  color: var(--wb-text);
  cursor: pointer;
}
.capability-row p {
  margin-top: 3px;
  color: var(--wb-tertiary);
  font-size: 11px;
  line-height: 1.6;
}
.model-thinking-section { padding:16px; }
.model-panel :deep(.model-disclosure) {
  padding: 0;
}
.model-panel :deep(.model-disclosure > summary) {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 12px 14px;
  border-radius: 11px;
  cursor: pointer;
  color: var(--wb-secondary);
  list-style: none;
  transition: background 140ms ease;
}
.model-panel :deep(.model-disclosure > summary:hover) {
  background: var(--wb-hover);
}
.model-panel :deep(.model-disclosure > summary:focus-visible) {
  outline: 2px solid var(--wb-primary);
  outline-offset: -3px;
}
.model-panel :deep(.model-disclosure > summary::-webkit-details-marker) {
  display: none;
}
.model-panel :deep(.disclosure-copy) {
  display: grid;
  gap: 3px;
  flex: 1;
  min-width: 0;
}
.model-panel :deep(.disclosure-copy strong) {
  font-size: 12px;
  line-height: 1.5;
  font-weight: 550;
  color: var(--wb-text);
}
.model-panel :deep(.disclosure-copy small) {
  font-size: 11px;
  line-height: 1.6;
  color: var(--wb-tertiary);
  overflow-wrap: anywhere;
}
.model-panel :deep(.disclosure-arrow) {
  flex-shrink: 0;
  transition: transform 160ms ease;
}
.model-panel :deep(.model-disclosure[open] > summary .disclosure-arrow) {
  transform: rotate(180deg);
}
.model-panel :deep(.disclosure-reset) { display:grid; place-items:center; flex:none; width:26px; height:26px; border-radius:6px; color:var(--wb-tertiary); }
.model-panel :deep(.disclosure-reset:hover) { background:var(--wb-panel); color:var(--wb-text); }
.model-panel :deep(.disclosure-reset:focus-visible) { outline:2px solid var(--wb-primary); outline-offset:1px; }
.model-panel :deep(.model-disclosure:not([open]) > summary > .disclosure-reset) { display:none; }
.capabilities-body,
.headers-body {
  padding: 0 14px 14px;
}
.headers-body {
  display: grid;
  gap: 10px;
}
.headers-body .field-hint {
  margin-top: 0;
}
.header-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr) 28px;
  gap: 8px;
  align-items: center;
}
.remove-header {
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--wb-tertiary);
}
.add-header {
  justify-self: start;
  height: 29px;
  font-size: 11px;
}
.model-feedback p {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin: 0 0 10px;
  border-radius: 7px;
  padding: 8px 10px;
  font-size: 11px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.model-feedback :deep(svg) {
  flex-shrink: 0;
  margin-top: 2px;
}
.model-feedback-error {
  background: var(--z-danger-soft);
  color: var(--z-danger);
}
.model-feedback-success {
  background: var(--z-success-soft);
  color: var(--z-success);
}
.model-footer {
  flex-shrink: 0;
  padding: 12px var(--model-inset-right) 14px var(--model-inset-left);
  background: var(--wb-panel);
  border-top: 1px solid var(--wb-line);
}
.model-footer-main {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}
.save-state {
  display: grid;
  gap: 4px;
  min-width: 0;
  font-size: 11px;
  color: var(--wb-secondary);
}
.save-state > span {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  line-height: 1.5;
}
.save-state > span > svg { flex-shrink:0; color:var(--wb-tertiary); }
.save-state small {
  font-size: 10px;
  line-height: 1.5;
  color: var(--wb-tertiary);
}
.unsaved-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--z-caution);
}
.reset-model {
  margin-left: 3px;
  padding: 0 3px;
  color: var(--wb-secondary);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.reset-model:hover:not(:disabled) {
  color: var(--wb-text);
}
.model-actions {
  display: flex;
  gap: 7px;
  flex-shrink: 0;
}
.model-actions > button {
  height: 32px;
  padding: 0 11px;
  font-size: 12px;
  border-radius: 8px;
}
.model-login {
  display: grid;
  justify-items: center;
  gap: 14px;
  padding: 42px 20px;
  border: 1px solid var(--z-border-strong);
  border-radius: 12px;
  background: var(--wb-canvas);
  color: var(--wb-secondary);
  font-size: 13px;
  margin: 0 var(--model-inset-right) 20px var(--model-inset-left);
}
.model-spinner {
  animation: model-spin 1s linear infinite;
}
@keyframes model-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (max-width:760px) { .model-settings { --model-inset-left:12px; --model-inset-right:12px; } }
@media (max-width:540px) { .model-settings { --model-inset-left:10px; --model-inset-right:10px; } }
@container (max-width: 420px) {
  .connection-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .model-footer-main {
    flex-wrap: wrap;
  }
  .model-actions {
    width: 100%;
  }
  .model-actions > button {
    flex: 1;
  }
  .model-page-heading {
    align-items: flex-start;
  }
  .header-row {
    grid-template-columns: minmax(0, 1fr) 28px;
  }
  .header-row > :first-child {
    grid-column: 1 / -1;
  }
}
@media (prefers-reduced-motion: reduce) {
  .model-panel :deep(.disclosure-arrow),
  .model-panel :deep(.model-disclosure > summary) {
    transition: none;
  }
  .model-spinner {
    animation: none;
  }
}
</style>
