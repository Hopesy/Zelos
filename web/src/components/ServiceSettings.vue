<script setup lang="ts">
import { ref, watch } from "vue";
import { api, post, patch, remove } from "@/lib/api";
import { useZelos } from "@/stores/zelos";
const zelos = useZelos(),
  items = ref<any[]>([]),
  busy = ref(false),
  error = ref(""),
  editing = ref(false),
  id = ref("");
const kinds: Record<string, string> = {
  search: "联网搜索 · Tavily",
  image: "图片生成 · OpenAI 协议",
  speech: "语音合成 · OpenAI 协议",
  transcription: "语音转写 · OpenAI 协议",
  video: "视频生成 · OpenAI 协议",
};
const empty = () => ({
  name: "",
  kind: "search",
  baseUrl: "https://api.tavily.com",
  apiKey: "",
  model: "",
  enabled: true,
  options: {},
});
const form = ref(empty());
let version = 0;
async function load() {
  const token = ++version;
  items.value = [];
  if (!zelos.authenticated) return;
  try {
    const data = await api<any[]>("/services");
    if (token === version) items.value = data;
  } catch (e) {
    if (token === version) error.value = (e as Error).message;
  }
}
watch(
  () => zelos.user?.id,
  () => {
    editing.value = false;
    form.value = empty();
    void load();
  },
  { immediate: true },
);
function edit(item?: any) {
  id.value = item?.id || "";
  form.value = item
    ? {
        name: item.name,
        kind: item.kind,
        baseUrl: item.base_url,
        apiKey: "",
        model: item.model,
        enabled: item.enabled,
        options: item.options,
      }
    : empty();
  editing.value = true;
  error.value = "";
}
async function save() {
  busy.value = true;
  const token = version;
  try {
    const data = id.value
      ? await patch("/services/" + id.value, form.value)
      : await post("/services", form.value);
    if (token !== version) return;
    items.value = [...items.value.filter((x) => x.id !== data.id), data];
    editing.value = false;
    form.value.apiKey = "";
    zelos.notify("服务配置已加密保存");
  } catch (e) {
    if (token === version) error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
async function disconnect(item: any) {
  busy.value = true;
  try {
    await remove("/services/" + item.id);
    items.value = items.value.filter((x) => x.id !== item.id);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <div class="extension-settings">
    <div class="extension-heading">
      <div>
        <h3>扩展服务</h3>
        <p class="settings-hint">联网搜索已内置，可选配 Tavily；图片、语音和视频生成需配置服务。</p>
      </div>
      <Button :disabled="!zelos.authenticated || busy" @click="edit()"
        ><Icon name="Plus" />添加服务</Button
      >
    </div>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <div v-for="item in items" :key="item.id" class="extension-row">
      <div>
        <b>{{ item.name }}</b
        ><small
          >{{ kinds[item.kind] }} · {{ item.enabled ? "已启用" : "已停用"
          }}{{ item.has_secret ? " · 密钥已保存" : "" }}</small
        ><small class="truncate">{{ item.base_url }}</small>
      </div>
      <Button variant="outline" @click="edit(item)">编辑</Button
      ><Button variant="ghost" :disabled="busy" @click="disconnect(item)"
        >移除</Button
      >
    </div>
    <div v-if="!items.length && !editing" class="extension-empty">
      <Icon name="Shapes" :size="28" />
      <p>还没有扩展服务</p>
      <small>默认联网搜索、网页阅读、OCR 和 PDF 无需填写供应商密钥。</small>
    </div>
    <p class="settings-hint">
      密钥加密存储，不返回浏览器。媒体调用按供应商规则计费；填写该供应商支持的模型
      ID。
    </p>
    <RouterLink to="/tools" class="brand" @click="zelos.settingsOpen = false"
      >打开工具工作台 →</RouterLink
    >
    <Modal v-model:open="editing" :title="id ? '编辑扩展服务' : '添加扩展服务'"
      ><form class="extension-form" @submit.prevent="save">
        <label
          >名称<Input
            v-model="form.name"
            required
            maxlength="80"
            placeholder="例如：我的图像服务" /></label
        ><label
          >服务类型<AppSelect
            v-model="form.kind"
            :options="[
              ...Object.entries(kinds).map(([value, label]) => ({
                value: value,
                label: String(label).trim(),
              })),
            ]"
          /></label
        ><label
          >API 地址<Input
            v-model="form.baseUrl"
            type="url"
            required
            placeholder="https://api.example.com/v1" /></label
        ><label
          >API Key<Input
            v-model="form.apiKey"
            type="password"
            autocomplete="new-password"
            :placeholder="id ? '留空保留已有密钥' : '服务访问密钥'" /></label
        ><label
          v-if="
            ['image', 'speech', 'transcription', 'video'].includes(form.kind)
          "
          >模型 ID<Input
            v-model="form.model"
            required
            placeholder="填写供应商支持的模型 ID" /></label
        ><label class="extension-check"
          ><Switch v-model="form.enabled" />启用服务</label
        >
        <p v-if="error" class="form-error">{{ error }}</p>
        <div class="modal-actions">
          <Button type="button" variant="outline" @click="editing = false"
            >取消</Button
          ><Button :disabled="busy" type="submit">{{
            busy ? "保存中…" : "保存配置"
          }}</Button>
        </div>
      </form></Modal
    >
  </div>
</template>
