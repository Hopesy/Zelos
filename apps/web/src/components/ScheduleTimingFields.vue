<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from "vue";
import { post } from "@/lib/api";
const frequency = defineModel<string>("frequency", { required: true }),
  time = defineModel<string>("time", { required: true }),
  date = defineModel<string>("date", { required: true }),
  timezone = defineModel<string>("timezone", { required: true }),
  weekdays = defineModel<number[]>("weekdays", { required: true }),
  monthDay = defineModel<number>("monthDay", { required: true });
const days = [
  { value: 1, label: "一" },
  { value: 2, label: "二" },
  { value: 3, label: "三" },
  { value: 4, label: "四" },
  { value: 5, label: "五" },
  { value: 6, label: "六" },
  { value: 0, label: "日" },
];
const next = ref<string[]>([]),
  error = ref(""),
  loading = ref(false);
let version = 0,
  timer: ReturnType<typeof setTimeout>;
watch(
  [frequency, time, date, timezone, weekdays, monthDay],
  () => {
    const current = ++version;
    clearTimeout(timer);
    next.value = [];
    error.value = "";
    loading.value = true;
    timer = setTimeout(async () => {
      try {
        const result = await post("/schedules/preview", {
          frequency: frequency.value,
          time: time.value,
          date: date.value,
          timezone: timezone.value,
          weekdays: frequency.value === "每周" ? weekdays.value : undefined,
          monthDay:
            frequency.value === "每月" ? Number(monthDay.value) : undefined,
        });
        if (current === version) next.value = result.occurrences;
      } catch (e) {
        if (current === version) error.value = (e as Error).message;
      } finally {
        if (current === version) loading.value = false;
      }
    }, 250);
  },
  { immediate: true, deep: true },
);
function format(value: string) {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: timezone.value,
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(value));
}
onBeforeUnmount(() => {
  version++;
  clearTimeout(timer);
});
</script>
<template>
  <div class="schedule-timing-fields">
    <div class="schedule-form-row">
      <label
        >执行频率<AppSelect
          v-model="frequency"
          aria-label="执行频率"
          :options="[
            { value: '每天', label: '每天' },
            { value: '工作日', label: '工作日' },
            { value: '每周', label: '每周' },
            { value: '每月', label: '每月' },
            { value: '单次', label: '单次' },
          ]"
        /></label
      >
      <label
        >执行时间<Input v-model="time" type="time" aria-label="执行时间"
      /></label>
      <label v-if="frequency === '单次'"
        >日期<Input v-model="date" type="date" aria-label="执行日期"
      /></label>
      <label v-if="frequency === '每月'"
        >每月日期<Input
          v-model.number="monthDay"
          type="number"
          min="1"
          max="31"
          aria-label="每月日期"
      /></label>
    </div>
    <fieldset v-if="frequency === '每周'" class="schedule-weekdays">
      <legend>选择执行日</legend>
      <label v-for="day in days" :key="day.value"
        ><input
          v-model="weekdays"
          type="checkbox"
          :value="day.value"
          :aria-label="'周' + day.label"
        /><span>周{{ day.label }}</span></label
      >
    </fieldset>
    <label class="field-label"
      >时区<Input
        v-model="timezone"
        placeholder="Asia/Shanghai"
        aria-label="执行时区"
    /></label>
    <p class="muted text-xs">
      {{
        frequency === "工作日"
          ? "工作日指周一至周五，不自动扣除节假日。"
          : frequency === "每月"
            ? "当月没有指定日期时跳过该月。"
            : ""
      }}按所选时区执行；服务需保持运行。
    </p>
    <div class="schedule-preview" aria-live="polite">
      <b>接下来的执行时间 · {{ timezone }}</b>
      <p v-if="loading">正在计算…</p>
      <p v-else-if="error" class="form-error">{{ error }}</p>
      <ol v-else>
        <li v-for="value in next" :key="value">{{ format(value) }}</li>
      </ol>
    </div>
  </div>
</template>
<style scoped>
.schedule-form-row label {
  white-space: nowrap;
}
.schedule-weekdays {
  border: 0;
  margin: 12px 0;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.schedule-weekdays legend {
  font-size: 12px;
  margin-bottom: 8px;
}
.schedule-weekdays label {
  display: flex;
  align-items: center;
  gap: 5px;
  border: 1px solid var(--z-border-strong);
  background: var(--wb-surface);
  color: var(--wb-secondary);
  padding: 5px 10px;
  border-radius: 7px;
  font-size: 12px;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}
.schedule-weekdays label:hover {
  background: var(--wb-hover);
  color: var(--wb-text);
}
.schedule-weekdays label:has(input:checked) {
  background: var(--wb-primary);
  border-color: var(--wb-primary);
  color: var(--wb-canvas);
  font-weight: 500;
}
.schedule-weekdays input {
  accent-color: var(--wb-primary);
}
.schedule-preview {
  margin: 12px 0;
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px solid var(--wb-line);
  background: var(--wb-panel);
  font-size: 12px;
}
.schedule-preview b {
  font-weight: 550;
}
.schedule-preview ol {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 8px;
  margin: 9px 0 0;
  padding: 0;
  list-style: none;
  color: var(--wb-secondary);
  font-variant-numeric: tabular-nums;
}
.schedule-preview li {
  padding: 2px 8px;
  border-radius: 5px;
  border: 1px solid var(--wb-line);
  background: var(--wb-surface);
  font-size: 11.5px;
}
</style>
