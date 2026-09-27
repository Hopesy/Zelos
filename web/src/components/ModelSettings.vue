<script setup lang="ts">
import { ref, reactive, watch, computed, onBeforeUnmount } from "vue";
import { useZelos } from "@/stores/zelos";
import { api, post } from "@/lib/api";
const zelos = useZelos(),
  busy = ref(false),
  error = ref(""),
  saved = ref(false);
const testing = ref(false),
  testResult = ref("");
const headers = ref<{ name: string; value: string }[]>([]);
let generation = 0;
const form = reactive({
  provider: "openai-completions",
  model: "",
  baseUrl: "https://api.openai.com/v1",
  apiKey: "",
  options: {
    contextWindow: 64000,
    maxOutputTokens: 4096,
    reasoning: false,
    vision: false,
    thinkingLevel: "off",
  },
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
});
watch(
  headers,
  () => {
    testResult.value = "";
    saved.value = false;
  },
  { deep: true },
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
  { immediate: true },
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
  <div class="settings-card model-settings">
    <div class="model-settings-heading">
      <div>
        <h3>模型服务</h3>
        <p>使用你的 API Key 运行任务</p>
      </div>
      <span :class="zelos.modelConfig.configured ? 'brand' : 'muted'">{{
        zelos.modelConfig.configured ? "已配置" : "未配置"
      }}</span>
    </div>
    <form v-if="zelos.authenticated" @submit.prevent="save">
      <fieldset :disabled="busy || testing" class="model-fields">
        <label class="field-label"
          >接口协议<select
            v-model="form.provider"
            class="form-select"
            aria-label="接口协议"
            @change="chooseProvider"
          >
            <option value="openai-completions">
              OpenAI 兼容（Chat Completions）
            </option>
            <option value="anthropic-messages">Anthropic Messages</option>
            <option value="openai-responses">OpenAI 兼容（Responses）</option>
          </select></label
        >
        <label class="field-label"
          >API 地址<Input
            v-model="form.baseUrl"
            type="url"
            required
            placeholder="https://api.example.com/v1"
        /></label>
        <label class="field-label"
          >模型 ID<Input
            v-model="form.model"
            required
            placeholder="供应商提供的模型标识"
        /></label>
        <label class="field-label"
          >API Key<Input
            v-model="form.apiKey"
            type="password"
            autocomplete="new-password"
            :placeholder="
              zelos.modelConfig.hasApiKey
                ? '已保存；留空保持不变'
                : '输入 API Key'
            "
        /></label>
        <p class="muted text-xs">
          密钥加密保存在服务端。更换服务地址后，请重新填写密钥。
        </p>
        <p v-if="form.provider === 'openai-responses'" class="muted text-xs">
          API 地址填写服务根路径（例如 https://api.example.com/v1），系统会调用
          /responses，支持流式输出和工具调用。
        </p>
        <details class="model-advanced">
          <summary>
            自定义请求头<span v-if="headers.length">
              · {{ headers.length }} 项</span
            >
          </summary>
          <p class="muted text-xs">
            填写网关要求的鉴权或兼容请求头，连接测试和任务调用使用同一配置。值加密保存；已保存的值留空保留，更换服务地址后需重新填写。
          </p>
          <div
            v-for="(header, index) in headers"
            :key="index"
            class="header-row"
          >
            <label class="field-label"
              >请求头名称<Input
                v-model="header.name"
                :aria-label="`请求头名称 ${index + 1}`"
                placeholder="X-API-Key"
                autocomplete="off"
            /></label>
            <label class="field-label"
              >请求头值<Input
                v-model="header.value"
                :aria-label="`请求头值 ${index + 1}`"
                type="password"
                autocomplete="new-password"
                :placeholder="
                  zelos.modelConfig.headerNames?.includes(
                    header.name.toLowerCase(),
                  )
                    ? '已保存；留空保持不变'
                    : '填写网关要求的值'
                "
            /></label>
            <Button
              type="button"
              variant="ghost"
              :aria-label="`删除请求头 ${index + 1}`"
              @click="headers.splice(index, 1)"
              >移除</Button
            >
          </div>
          <Button
            type="button"
            variant="outline"
            :disabled="headers.length >= 16"
            @click="headers.push({ name: '', value: '' })"
            >添加请求头</Button
          >
        </details>
        <details class="model-advanced">
          <summary>模型能力与上下文</summary>
          <p class="muted text-xs">
            按服务商提供的模型能力填写，用于控制输出和自动整理上下文。
          </p>
          <label class="field-label"
            >上下文窗口（token）<Input
              v-model.number="form.options.contextWindow"
              type="number"
              min="8192"
              max="2000000"
              required /></label
          ><label class="field-label"
            >单次输出上限（token）<Input
              v-model.number="form.options.maxOutputTokens"
              type="number"
              min="256"
              max="65536"
              required /></label
          ><label class="field-label"
            >推理能力<select
              v-model="form.options.reasoning"
              class="form-select"
            >
              <option :value="false">标准模型</option>
              <option :value="true">支持推理的模型</option>
            </select></label
          ><label v-if="form.options.reasoning" class="field-label"
            >推理强度<select
              v-model="form.options.thinkingLevel"
              class="form-select"
            >
              <option
                v-for="level in ['off', 'minimal', 'low', 'medium', 'high']"
                :key="level"
                :value="level"
              >
                {{ level }}
              </option>
            </select></label
          >
        </details>
        <label class="field-label"
          >图片理解<select v-model="form.options.vision" class="form-select">
            <option :value="false">仅文本（可使用 OCR）</option>
            <option :value="true">支持视觉：直接理解图片</option>
          </select></label
        >
        <p v-if="form.options.vision" class="muted text-xs">
          每条消息最多 5 张 PNG/JPEG/WebP，发送前按最长边 1568
          像素缩放。请确认该模型支持图片输入。
        </p>
      </fieldset>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <p v-if="saved" class="brand text-sm" role="status">
        已保存，可返回主页面发送任务。
      </p>
      <p v-if="testResult" class="brand text-sm" role="status">
        {{ testResult }}
      </p>
      <p class="muted text-xs">
        连接测试使用已保存的配置，发起一次最多
        {{ form.provider === "openai-responses" ? 1024 : 64 }} 个输出 token
        的请求，可能产生少量模型费用。{{
          form.provider === "openai-responses"
            ? "Responses 测试最多等待 90 秒，输出额度包含模型推理。"
            : ""
        }}
      </p>
      <p v-if="dirty && zelos.modelConfig.configured" class="muted text-xs">
        配置已修改，请保存后测试。
      </p>
      <div class="modal-actions">
        <Button
          type="button"
          variant="outline"
          :disabled="busy || testing || dirty || !zelos.modelConfig.configured"
          @click="testConnection"
          >{{ testing ? "测试中…" : "测试连接" }}</Button
        >
        <Button type="submit" :disabled="busy || testing">{{
          busy ? "保存中…" : "保存配置"
        }}</Button>
      </div>
    </form>
    <Button v-else @click="zelos.requestLogin()">登录后配置</Button>
  </div>
</template>
<style scoped>
.model-advanced {
  display: grid;
  gap: 12px;
}
.model-advanced summary {
  cursor: pointer;
  font-size: 12px;
  padding: 8px 0;
  color: var(--wb-secondary);
}
.model-advanced[open] > *:not(summary) {
  margin: 12px 0;
}
.header-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
  gap: 8px;
  align-items: end;
}
@media (max-width: 540px) {
  .header-row {
    grid-template-columns: minmax(0, 1fr);
  }
  .header-row > button {
    justify-self: end;
  }
}
</style>
