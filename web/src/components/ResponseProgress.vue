<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue';
import { responseDuration, formatResponseDuration, type ResponseTiming } from '@/lib/response-timing';
const props = defineProps<{ timing?: ResponseTiming; running?: boolean; label?: string }>();
const now = ref(Date.now()); let timer: ReturnType<typeof setInterval> | undefined;
const active = computed(() => !!props.running || props.timing?.status === 'waiting');
watch(active, value => { clearInterval(timer); now.value = Date.now(); if (value) timer = setInterval(() => now.value = Date.now(), 1000); }, { immediate: true });
onBeforeUnmount(() => clearInterval(timer));
const duration = computed(() => responseDuration(props.timing, now.value));
</script>
<template>
  <span class="response-progress" :class="{ active }" role="status">
    <span v-if="active" class="progress-dot" aria-hidden="true" />
    <span class="progress-label">{{ active ? label || '正在处理' : timing?.status === 'completed' ? '用时' : timing?.status === 'cancelled' || timing?.status === 'interrupted' ? '已停止' : timing?.status === 'failed' ? '未完成' : '处理过程' }}</span>
    <span v-if="duration != null" class="progress-time">{{ formatResponseDuration(duration) }}</span>
  </span>
</template>
<style scoped>
.response-progress { display: inline-flex; align-items: center; gap: 8px; color: var(--wb-tertiary); font-size: 12px; line-height: 24px; }
.progress-time { font-variant-numeric: tabular-nums; white-space: nowrap; }
.progress-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--wb-secondary); animation: progress-breathe 1.8s ease-in-out infinite; }
.active .progress-label { background: linear-gradient(100deg,var(--wb-tertiary) 30%,var(--wb-text) 48%,var(--wb-tertiary) 66%); background-size: 260% 100%; background-clip: text; -webkit-text-fill-color: transparent; animation: progress-shimmer 2.4s linear infinite; }
@keyframes progress-breathe { 50% { opacity: .35; transform: scale(.75); } }
@keyframes progress-shimmer { from { background-position: 150% 0; } to { background-position: -100% 0; } }
@media (prefers-reduced-motion: reduce) { .progress-dot,.active .progress-label { animation: none; } .active .progress-label { background: none; -webkit-text-fill-color: var(--wb-secondary); } }
</style>
