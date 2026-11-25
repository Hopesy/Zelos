<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import { useZelos } from "@/stores/zelos";
import { api, patch, post, remove } from "@/lib/api";
import { Switch } from "./ui/switch";
import MemorySuggestions from "./MemorySuggestions.vue";
type Memory = {
  id: string;
  content: string;
  project_id: string | null;
  enabled: boolean;
  updated: string;
};
const zelos = useZelos(),
  memories = ref<Memory[]>([]),
  loading = ref(false),
  busy = ref(false),
  error = ref(""),
  editor = ref(false),
  deletion = ref<Memory | null>(null),
  selected = ref(""),
  query = ref("");
const form = reactive({ content: "", projectId: "", enabled: true });
let generation = 0;
const visible = computed(() =>
  memories.value.filter((m) =>
    m.content.toLowerCase().includes(query.value.toLowerCase()),
  ),
);
const projectName = (id: string | null) =>
  id ? zelos.projects.find((p) => p.id === id)?.title || "分组" : "所有任务";
async function load() {
  const version = ++generation;
  memories.value = [];
  editor.value = false;
  deletion.value = null;
  error.value = "";
  busy.value = false;
  query.value = "";
  loading.value = false;
  if (!zelos.authenticated) return;
  loading.value = true;
  try {
    const value = await api<Memory[]>("/memories");
    if (version === generation) memories.value = value;
  } catch (e) {
    if (version === generation) error.value = (e as Error).message;
  } finally {
    if (version === generation) loading.value = false;
  }
}
function edit(memory?: Memory) {
  selected.value = memory?.id || "";
  Object.assign(form, {
    content: memory?.content || "",
    projectId: memory?.project_id || "",
    enabled: memory?.enabled ?? true,
  });
  error.value = "";
  editor.value = true;
}
async function save() {
  if (busy.value || !zelos.requireLogin()) return;
  const version = generation;
  busy.value = true;
  error.value = "";
  try {
    const payload = {
      ...form,
      content: form.content.trim(),
      projectId: form.projectId || null,
    };
    const value = await (selected.value
      ? patch<Memory>("/memories/" + selected.value, payload)
      : post<Memory>("/memories", payload));
    if (version !== generation) return;
    memories.value = [
      value,
      ...memories.value.filter((m) => m.id !== value.id),
    ];
    editor.value = false;
    zelos.notify("记忆已保存，将用于后续发送的任务消息");
  } catch (e) {
    if (version === generation) error.value = (e as Error).message;
  } finally {
    if (version === generation) busy.value = false;
  }
}
async function erase() {
  if (!deletion.value || busy.value) return;
  const version = generation,
    id = deletion.value.id;
  busy.value = true;
  error.value = "";
  try {
    await remove("/memories/" + id);
    if (version !== generation) return;
    memories.value = memories.value.filter((m) => m.id !== id);
    deletion.value = null;
    zelos.notify("记忆已删除");
  } catch (e) {
    if (version === generation) error.value = (e as Error).message;
  } finally {
    if (version === generation) busy.value = false;
  }
}
watch(() => zelos.user?.id, load, { immediate: true });
onBeforeUnmount(() => {
  generation++;
});
</script>
<template>
  <div class="memory-settings-page">
    <header class="memory-heading"><h3>记忆</h3><p>保存工作背景和偏好，让后续对话更贴合你。</p></header>
    <div class="memory-preferences">
      <div class="memory-preference-row">
        <span class="memory-preference-icon"><Icon name="Lightbulb" :size="19" /></span>
        <div class="memory-preference-copy"><b>使用已保存的记忆</b><p>关闭后不再加入后续消息，已有对话与运行中任务不受影响。</p></div>
        <Switch
          v-model="zelos.settings.memory"
          :disabled="!zelos.authenticated"
          aria-label="使用已保存的记忆"
        />
      </div>
      <div class="memory-preference-row">
        <span class="memory-preference-icon"><Icon name="Sparkles" :size="19" /></span>
        <div class="memory-preference-copy"><b>生成记忆建议</b><p>从对话中整理建议，附带原话，由你确认后保存。</p></div>
        <Switch v-model="zelos.settings.memorySuggestions" :disabled="!zelos.authenticated" aria-label="生成记忆建议" />
      </div>
      <p class="memory-scope-note"><Icon name="Info" :size="13" />每条记忆可用于所有任务，也可限定在指定任务分组。</p>
    </div>
    <template v-if="zelos.authenticated">
    <MemorySuggestions @saved="load" />
    <div class="memory-section-heading"><h4>已保存的记忆</h4><span>{{ memories.length }} / 50</span></div>
    <div class="memory-toolbar">
      <SearchBox v-model="query" placeholder="搜索记忆" /><Button :disabled="loading || memories.length >= 50" @click="edit()"
        ><Icon name="Plus" :size="15" />添加记忆</Button
      >
    </div>
    <p v-if="error && !editor && !deletion" class="form-error" role="alert">
      {{ error }}<button class="tool-text" @click="load">重试</button>
    </p>
    <p v-if="loading" class="muted" role="status">正在加载记忆…</p>
    <div v-else-if="visible.length" class="memory-list">
      <article v-for="memory in visible" :key="memory.id" class="memory-card">
        <div class="memory-meta">
          <span
            ><Icon
              :name="memory.project_id ? 'Folder' : 'Lightbulb'"
              :size="14"
            />{{ projectName(memory.project_id) }}</span
          ><span :class="memory.enabled ? 'brand' : 'muted'">{{
            memory.enabled ? "已启用" : "已停用"
          }}</span
          ><button
            class="icon-button"
            aria-label="编辑记忆"
            @click="edit(memory)"
          >
            <Icon name="Pencil" :size="14" /></button
          ><button
            class="icon-button"
            aria-label="删除记忆"
            @click="
              deletion = memory;
              error = '';
            "
          >
            <Icon name="Trash2" :size="14" />
          </button>
        </div>
        <p>{{ memory.content }}</p>
      </article>
    </div>
    <div v-else-if="!error" class="memory-empty" role="status">
      <span class="memory-empty-icon"><Icon :name="query ? 'Search' : 'Lightbulb'" :size="25" /></span>
      <div><b>{{ query ? '没有匹配的记忆' : '还没有保存记忆' }}</b><p>{{ query ? '试试其他关键词，或清除搜索。' : '从一条常用偏好开始，例如：报告先列结论，预算统一使用人民币。' }}</p></div>
      <button v-if="query" type="button" @click="query = ''">清除搜索</button>
    </div>
  </template>
  <Button v-else class="memory-login" @click="zelos.requestLogin()">登录后管理记忆</Button>
  </div>
  <Modal
    v-model:open="editor"
    :title="selected ? '编辑记忆' : '添加记忆'"
    description="保存后可随时修改、停用或删除。每条最多 500 字。"
  >
    <form class="memory-form" @submit.prevent="save">
      <label class="field-label"
        >记忆内容<Textarea
          v-model="form.content"
          maxlength="500"
          required
          placeholder="输入希望 Zelos 在后续任务中记住的背景和偏好"
          class="memory-input" /></label
      ><small class="muted">{{ form.content.length }} / 500</small
      ><label class="field-label"
        >适用范围<AppSelect
          v-model="form.projectId"
          class="form-select"
          aria-label="记忆适用范围"
          :options="[
            { value: '', label: '所有任务' },
            ...zelos.projects.map((project) => ({
              value: project.id,
              label: String(project.title).trim(),
            })),
          ]"
        /></label
      ><label class="memory-toggle"
        ><input v-model="form.enabled" type="checkbox" />启用这条记忆</label
      >
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <div class="modal-actions">
        <Button type="button" variant="outline" @click="editor = false"
          >取消</Button
        ><Button type="submit" :disabled="busy || !form.content.trim()">{{
          busy ? "保存中…" : "保存记忆"
        }}</Button>
      </div>
    </form>
  </Modal>
  <Modal
    :open="!!deletion"
    title="删除记忆"
    description="这条记忆将不再加入后续任务消息。已存在的对话内容会保留。"
    @update:open="!$event && (deletion = null)"
    ><p class="memory-delete-preview">{{ deletion?.content }}</p>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <div class="modal-actions">
      <Button variant="outline" @click="deletion = null">取消</Button
      ><Button :disabled="busy" @click="erase">删除记忆</Button>
    </div></Modal
  >
</template>
<style scoped>
.memory-settings-page { container-type: inline-size; }
.memory-heading { margin-bottom: 14px; }.memory-heading h3 { margin: 0; font-size: 17px; font-weight: 600; }.memory-heading p { margin: 4px 0 0; font-size: 12px; color: var(--wb-tertiary); }
.memory-preferences { border: 1px solid var(--wb-line); border-radius: 12px; overflow: hidden; background: var(--wb-surface); }
.memory-preference-row { display: flex; align-items: center; gap: 11px; padding: 14px; }.memory-preference-row + .memory-preference-row { border-top: 1px solid var(--wb-line); }
.memory-preference-icon { display: grid; place-items: center; width: 34px; height: 34px; flex-shrink: 0; border-radius: 9px; border: 1px solid var(--wb-line); color: var(--wb-secondary); background: var(--wb-panel); }
.memory-preference-copy { flex: 1; min-width: 0; }.memory-preference-copy b { font-size: 13px; font-weight: 550; }.memory-preference-copy p { margin: 4px 0 0; font-size: 11px; line-height: 1.6; color: var(--wb-tertiary); }
.memory-preference-row :deep([role="switch"]) { flex-shrink: 0; }
.memory-scope-note { display: flex; align-items: flex-start; gap: 6px; padding: 9px 14px; margin: 0; border-top: 1px solid var(--wb-line); background: var(--wb-panel); color: var(--wb-tertiary); font-size: 11px; line-height: 1.6; }.memory-scope-note svg { flex-shrink: 0; margin-top: 2px; }
.memory-section-heading { display: flex; align-items: center; justify-content: space-between; margin-top: 20px; }.memory-section-heading h4 { margin: 0; font-size: 13px; font-weight: 550; }.memory-section-heading > span { font-size: 11px; color: var(--wb-tertiary); font-variant-numeric: tabular-nums; }
.memory-toolbar { gap: 8px; margin: 9px 0 12px; }.memory-toolbar :deep(.search-box) { height: 32px; min-width: 0; }.memory-toolbar :deep([data-slot="button"]) { height: 32px; font-size: 12px; flex-shrink: 0; }
.memory-card { padding: 11px 14px; border: 1px solid var(--wb-line); background: var(--wb-surface); border-radius: 10px; }.memory-meta { gap: 8px; font-size: 11px; }.memory-meta .brand { padding: 1px 6px; border-radius: 4px; background: var(--z-success-soft); color: var(--z-success); border: 1px solid color-mix(in srgb, var(--z-success) 24%, transparent); font-weight: 500; }.memory-card p { margin-top: 7px; font-size: 12px; line-height: 1.7; }.memory-meta .icon-button { width: 28px; height: 28px; }
.memory-empty { display: flex; align-items: center; gap: 14px; padding: 22px 18px; border: 1px solid var(--wb-line); border-radius: 12px; background: var(--wb-surface); }.memory-empty-icon { display: grid; place-items: center; width: 44px; height: 44px; flex-shrink: 0; border-radius: 11px; border: 1px solid var(--wb-line); background: var(--wb-panel); color: var(--wb-tertiary); }.memory-empty > div { flex: 1; min-width: 0; }.memory-empty b { font-size: 13px; font-weight: 550; color: var(--wb-text); }.memory-empty p { margin: 5px 0 0; font-size: 11px; line-height: 1.7; color: var(--wb-tertiary); }.memory-empty button { font-size: 11px; color: var(--wb-secondary); white-space: nowrap; text-decoration: underline; }
.memory-toggle input { accent-color: var(--wb-primary); }
.memory-delete-preview { padding: 10px 12px; border-radius: 8px; border: 1px solid var(--wb-line); background: var(--wb-panel); font-size: 12px; line-height: 1.65; }
.memory-login { margin-top: 14px; }
.memory-settings-page :deep(.suggestion-list) { margin: 18px 0; }.memory-settings-page :deep(.suggestion-list h3) { font-size: 13px; }.memory-settings-page :deep(.suggestion-card) { padding: 13px; margin-top: 10px; }
@container(max-width: 380px) { .memory-preference-row { gap: 9px; padding: 12px; }.memory-empty { flex-wrap: wrap; padding: 18px 14px; }.memory-empty button { margin-left: 58px; } }
</style>
