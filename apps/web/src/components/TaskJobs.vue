<script setup lang="ts">
import { ref, watch, onUnmounted } from "vue";
import { useZelos } from "@/stores/zelos";
import { api } from "@/lib/api";
import JobCard from "./JobCard.vue";
const props = defineProps<{ taskId: string }>(),
  emit = defineEmits<{ files: [files: any[]] }>(),
  zelos = useZelos();
const jobs = ref<any[]>([]),
  error = ref("");
let generation = 0,
  loading = false;
async function load() {
  if (!zelos.authenticated || loading) return;
  const version = generation;
  loading = true;
  try {
    const value = await api<any[]>(`/tasks/${props.taskId}/jobs`);
    if (version !== generation) return;
    jobs.value = value;
    error.value = "";
    emit(
      "files",
      value.flatMap((j) => j.result?.files || []),
    );
  } catch (e) {
    if (version === generation) {
      error.value = (e as Error).message;
      jobs.value = [];
    }
  } finally {
    loading = false;
  }
}
watch(
  () => [props.taskId, zelos.user?.id],
  () => {
    generation++;
    jobs.value = [];
    error.value = "";
    void load();
  },
  { immediate: true },
);
const timer = setInterval(() => void load(), 2500);
onUnmounted(() => {
  generation++;
  clearInterval(timer);
});
</script>
<template>
  <section v-if="jobs.length || error" class="task-background-jobs">
    <h3>后台生成与成果</h3>
    <p class="muted">关闭页面后继续执行，成果保留在这条对话。</p>
    <p v-if="error" class="form-error">{{ error }}</p>
    <JobCard
      v-for="job in jobs"
      :key="job.id"
      :job="job"
      expanded
      @changed="load"
    />
  </section>
</template>
<style scoped>
.task-background-jobs {
  margin: 24px 0;
}
.task-background-jobs h3 {
  font-size: 15px;
  font-weight: 600;
}
.task-background-jobs > .muted {
  font-size: 12px;
  margin: 8px 0 14px;
}
.job-card {
  margin-bottom: 12px;
}
</style>
