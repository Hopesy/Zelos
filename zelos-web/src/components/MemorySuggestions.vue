<script setup lang="ts">
import { ref, watch, onUnmounted } from "vue";
import { api, post } from "@/lib/api";
import { useZelos } from "@/stores/zelos";
const props = defineProps<{ taskId?: string; refreshKey?: string }>(),
  emit = defineEmits<{ saved: [] }>(),
  zelos = useZelos();
const items = ref<any[]>([]),
  error = ref(""),
  busy = ref("");
let generation = 0,
  loading = false;
async function load() {
  if (!zelos.authenticated || loading) return;
  loading = true;
  const version = generation;
  try {
    const data = await api<any[]>(
      "/memory-suggestions" + (props.taskId ? "?taskId=" + props.taskId : ""),
    );
    if (version !== generation) return;
    items.value = data.map((item) => {
      const old = items.value.find((i) => i.id === item.id);
      return {
        ...item,
        draft: old?.draft ?? item.content,
        scope: old?.scope ?? item.project_id ?? "",
      };
    });
    error.value = "";
  } catch (e) {
    if (version === generation) error.value = (e as Error).message;
  } finally {
    loading = false;
  }
}
async function act(item: any, command: string) {
  if (busy.value) return;
  busy.value = item.id;
  error.value = "";
  const version = generation;
  try {
    await post(
      `/memory-suggestions/${item.id}/${command}`,
      command === "accept"
        ? { content: item.draft, projectId: item.scope || null }
        : {},
    );
    if (version !== generation) return;
    items.value = items.value.filter((i) => i.id !== item.id);
    if (command === "accept") {
      zelos.notify("记忆已保存，将用于后续任务");
      emit("saved");
    }
  } catch (e) {
    if (version === generation) error.value = (e as Error).message;
  } finally {
    if (version === generation) busy.value = "";
  }
}
watch(
  () => [props.taskId, zelos.user?.id],
  () => {
    generation++;
    items.value = [];
    error.value = "";
    busy.value = "";
    void load();
  },
  { immediate: true },
);
watch(
  () => props.refreshKey,
  () => void load(),
);
const timer = setInterval(() => {
  if (props.taskId) void load();
}, 5000);
onUnmounted(() => {
  generation++;
  clearInterval(timer);
});
</script>
<template>
  <section v-if="items.length || error" class="suggestion-list">
    <h3>待确认的记忆建议</h3>
    <p class="settings-hint">根据你的原话整理，确认保存后才会用于后续任务。</p>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <article v-for="item in items" :key="item.id" class="suggestion-card">
      <p v-if="item.reason" class="settings-hint">{{ item.reason }}</p>
      <blockquote>你的原话：{{ item.evidence }}</blockquote>
      <label
        >记忆内容<Textarea
          v-model="item.draft"
          maxlength="500"
          aria-label="建议记忆内容"
      /></label>
      <label
        >适用范围<select
          v-model="item.scope"
          class="form-select"
          aria-label="建议记忆范围"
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
      >
      <div class="modal-actions">
        <Button variant="ghost" :disabled="!!busy" @click="act(item, 'dismiss')"
          >忽略建议</Button
        ><Button
          :disabled="!!busy || !item.draft.trim()"
          @click="act(item, 'accept')"
          >确认保存记忆</Button
        >
      </div>
    </article>
  </section>
</template>
<style scoped>
.suggestion-list {
  margin: 24px 0;
}
.suggestion-list h3 {
  font-size: 15px;
  font-weight: 600;
}
.suggestion-card {
  border: 1px solid var(--wb-line);
  border-radius: 12px;
  padding: 18px;
  margin-top: 12px;
}
.suggestion-card blockquote {
  border-left: 3px solid var(--wb-accent);
  padding-left: 12px;
  color: var(--wb-secondary);
  font-size: 12px;
  margin: 12px 0;
}
.suggestion-card label {
  display: grid;
  gap: 8px;
  font-size: 12px;
  margin: 12px 0;
}
.suggestion-card textarea {
  min-height: 80px;
}
</style>
