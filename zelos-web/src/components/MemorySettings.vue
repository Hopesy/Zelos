<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import { useZelos } from "@/stores/zelos";
import { api, patch, post, remove } from "@/lib/api";
import SettingRow from "./SettingRow.vue";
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
  id ? zelos.projects.find((p) => p.id === id)?.title || "项目" : "所有任务";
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
  <h3>长期记忆</h3>
  <p class="settings-hint">
    保存常用背景、术语和工作偏好。自动整理的建议会附上你的原话，确认后才会成为长期记忆。
  </p>
  <div class="settings-card">
    <SettingRow
      title="使用已保存的记忆"
      description="可按项目限定范围；关闭后不再向后续任务消息加入记忆。正在运行的任务与已有对话不受此开关影响。"
    >
      <label class="memory-toggle"
        ><Switch
          v-model="zelos.settings.memory"
          :disabled="!zelos.authenticated"
          aria-label="使用已保存的记忆"
        />{{ zelos.settings.memory ? "开启" : "关闭" }}</label
      >
    </SettingRow>
  </div>
  <template v-if="zelos.authenticated">
    <SettingRow
      title="生成记忆建议"
      description="根据任务中明确的工作偏好和项目背景提出建议，不会自动保存。"
      ><Switch
        v-model="zelos.settings.memorySuggestions"
        aria-label="生成记忆建议"
    /></SettingRow>
    <MemorySuggestions @saved="load" />
    <div class="memory-toolbar">
      <SearchBox v-model="query" placeholder="搜索记忆" /><span class="muted"
        >{{ memories.length }} / 50</span
      ><Button :disabled="loading || memories.length >= 50" @click="edit()"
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
    <EmptyState
      v-else-if="!error"
      icon="Lightbulb"
      :title="query ? '没有匹配的记忆' : '还没有保存记忆'"
      description="例如：项目报告先列结论，预算统一使用人民币。"
    />
  </template>
  <Button v-else @click="zelos.requestLogin()">登录后管理记忆</Button>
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
        >适用范围<select
          v-model="form.projectId"
          class="form-select"
          aria-label="记忆适用范围"
        >
          <option value="">所有任务</option>
          <option
            v-for="project in zelos.projects"
            :key="project.id"
            :value="project.id"
          >
            {{ project.title }}
          </option>
        </select></label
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
