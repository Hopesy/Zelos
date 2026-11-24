<script setup lang="ts">
import { computed, ref } from "vue";
export type TrendPoint = {
  bucket: string;
  input_tokens: string;
  output_tokens: string;
  cache_tokens: string;
  calls: number;
};
const props = defineProps<{
  points: TrendPoint[];
  bucket: string;
  busy: boolean;
}>();
const selected = ref<number | null>(null);
const bucketLabels: Record<string, string> = {
  hour: "按小时",
  day: "按天",
  week: "按周",
  month: "按月",
  year: "按年",
};
const series = [
  { key: "input_tokens", label: "输入", color: "var(--wb-primary)" },
  { key: "output_tokens", label: "输出", color: "var(--z-caution)" },
  { key: "cache_tokens", label: "缓存", color: "var(--wb-tertiary)" },
] as const;
const hidden = ref<string[]>([]);
const visible = computed(() =>
  series.filter((item) => !hidden.value.includes(item.key)),
);
const ceiling = computed(
  () =>
    Math.max(
      1,
      ...props.points.flatMap((point) =>
        visible.value.map((item) => Number(point[item.key])),
      ),
    ) * 1.12,
);
const x = (index: number) =>
  48 +
  (props.points.length > 1 ? (index / (props.points.length - 1)) * 564 : 282);
const y = (value: unknown) => 126 - (Number(value) / ceiling.value) * 104;
const path = (key: (typeof series)[number]["key"]) =>
  props.points
    .map((point, index) => `${index ? "L" : "M"}${x(index)},${y(point[key])}`)
    .join(" ");
const ticks = computed(() =>
  [0, 1, 2, 3, 4].map((index) => ({
    y: 126 - index * 26,
    value: (ceiling.value * index) / 4,
  })),
);
const marks = computed(() =>
  [
    ...new Set([
      0,
      Math.round((props.points.length - 1) / 2),
      props.points.length - 1,
    ]),
  ].filter((i) => i >= 0),
);
const active = computed(() =>
  selected.value === null ? null : props.points[selected.value],
);
const number = (value: unknown) => Number(value || 0).toLocaleString("zh-CN");
const compact = (value: number) =>
  value >= 1e8
    ? (value / 1e8).toFixed(1) + "亿"
    : value >= 1e4
      ? (value / 1e4).toFixed(1) + "万"
      : Math.round(value).toLocaleString("zh-CN");
const label = (point: TrendPoint) =>
  props.bucket === "hour"
    ? point.bucket.slice(11, 16)
    : props.bucket === "year"
      ? point.bucket.slice(0, 4)
      : props.bucket === "month"
        ? point.bucket.slice(0, 7)
        : point.bucket.slice(5, 10);
function toggle(key: string) {
  hidden.value = hidden.value.includes(key)
    ? hidden.value.filter((value) => value !== key)
    : [...hidden.value, key];
}
</script>
<template>
  <section class="usage-trend" :aria-busy="busy">
    <header>
      <h4><Icon name="ChartNoAxesCombined" :size="16" />使用趋势</h4>
      <span>{{ bucketLabels[bucket] || "按天" }}</span>
      <div class="trend-legend">
      <button
        v-for="item in series"
        :key="item.key"
        :aria-pressed="!hidden.includes(item.key)"
        @click="toggle(item.key)"
      >
        <i :style="{ background: item.color }" />{{ item.label }}
      </button>
      </div>
    </header>
    <div v-if="!points.some((point) => point.calls)" class="trend-empty">
      <Icon name="ChartNoAxesCombined" :size="25" /><span>{{
        busy ? "正在加载趋势…" : "该日期范围内暂无用量趋势"
      }}</span>
    </div>
    <template v-else>
      <svg
        class="trend-chart"
        viewBox="0 0 640 158"
        role="group"
        aria-label="模型 Token 使用趋势，按时间查看输入、输出和缓存"
        @mouseleave="selected = null"
      >
        <g v-for="tick in ticks" :key="tick.y" class="trend-grid">
          <line x1="48" x2="612" :y1="tick.y" :y2="tick.y" />
          <text x="39" :y="tick.y + 4" text-anchor="end">
            {{ compact(tick.value) }}
          </text>
        </g>
        <g v-for="item in visible" :key="item.key">
          <path
            :d="path(item.key) + ` L${x(points.length - 1)},126 L${x(0)},126 Z`"
            :fill="item.color"
            fill-opacity="0.05"
          />
          <path
            :d="path(item.key)"
            fill="none"
            :stroke="item.color"
            stroke-width="2"
            stroke-linejoin="round"
            stroke-linecap="round"
            vector-effect="non-scaling-stroke"
          />
          <circle
            v-if="points.length === 1"
            :cx="x(0)"
            :cy="y(points[0]![item.key])"
            r="3"
            :fill="item.color"
          />
        </g>
        <g v-for="index in marks" :key="index" class="trend-axis">
          <text
            :x="x(index)"
            y="150"
            :text-anchor="
              index === 0
                ? 'start'
                : index === points.length - 1
                  ? 'end'
                  : 'middle'
            "
          >
            {{ label(points[index]!) }}
          </text>
        </g>
        <line
          v-if="active && selected !== null"
          :x1="x(selected)"
          :x2="x(selected)"
          y1="16"
          y2="126"
          class="trend-cursor"
        />
        <rect
          v-for="(point, index) in points"
          :key="point.bucket"
          :x="index === 0 ? 48 : (x(index - 1) + x(index)) / 2"
          y="10"
          :width="
            (index === points.length - 1
              ? 612
              : (x(index) + x(index + 1)) / 2) -
            (index === 0 ? 48 : (x(index - 1) + x(index)) / 2)
          "
          height="122"
          fill="transparent"
          tabindex="0"
          role="img"
          :aria-label="`${point.bucket.replace('T', ' ')}，输入 ${number(point.input_tokens)}，输出 ${number(point.output_tokens)}，缓存 ${number(point.cache_tokens)}，${point.calls} 次调用`"
          @mouseenter="selected = index"
          @focus="selected = index"
          @blur="selected = null"
        />
      </svg>
      <div class="trend-detail" aria-live="polite">
        <template v-if="active"
          ><b>{{
            active.bucket
              .replace("T", " ")
              .slice(0, bucket === "hour" ? 16 : 10)
          }}</b
          ><span v-for="item in series" :key="item.key"
            ><i :style="{ background: item.color }" />{{ item.label }}
            {{ number(active[item.key]) }}</span
          ><span>{{ number(active.calls) }} 次调用</span></template
        ><span v-else>悬停或用键盘聚焦图表，查看各时段用量</span>
      </div>
    </template>
  </section>
</template>
<style scoped>
.usage-trend {
  border: 1px solid var(--wb-line);
  border-radius: 12px;
  padding: 11px 13px 7px;
  margin-bottom: 12px;
  background: var(--wb-canvas);
}
header {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
h4 {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
  font-weight: 600;
  margin: 0;
}
header > span {
  font-size: 11px;
  color: var(--wb-tertiary);
}
.trend-legend {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  margin-left: auto;
}
.trend-legend button {
  display: flex;
  align-items: center;
  gap: 6px;
  border: 0;
  background: none;
  font-size: 11px;
  color: var(--wb-secondary);
  cursor: pointer;
  padding: 3px 0;
}
.trend-legend button[aria-pressed="false"] {
  opacity: 0.4;
  text-decoration: line-through;
}
i {
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}
.trend-chart {
  display: block;
  width: 100%;
  overflow: visible;
}
.trend-grid line {
  stroke: var(--wb-line);
  stroke-dasharray: 3 5;
}
.trend-grid text,
.trend-axis text {
  fill: var(--wb-tertiary);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.trend-cursor {
  stroke: var(--wb-tertiary);
  stroke-dasharray: 3 4;
}
rect:focus-visible {
  outline: 1px solid var(--wb-secondary);
  outline-offset: -1px;
}
.trend-detail {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  align-items: center;
  min-height: 22px;
  font-size: 10px;
  color: var(--wb-tertiary);
  padding-top: 2px;
}
.trend-detail span {
  display: flex;
  align-items: center;
  gap: 4px;
}
.trend-detail b {
  color: var(--wb-secondary);
  font-weight: 500;
}
.trend-empty {
  min-height: 126px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  justify-content: center;
  align-items: center;
  color: var(--wb-tertiary);
  font-size: 12px;
}
</style>
