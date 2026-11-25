<script setup lang="ts">
import { computed, ref, watch, onUnmounted, nextTick } from "vue";
import { api, formatDate } from "@/lib/api";
import { useZelos } from "@/stores/zelos";
import {
  localDate,
  usageDateQuery,
  usageModelKey,
  usageProviderLabel,
  type UsagePeriod,
} from "@/lib/usage-filters";
import AppSelect from "./AppSelect.vue";
import UsageTrend, { type TrendPoint } from "./UsageTrend.vue";

type Model = { model: string; provider: string };
type Summary = {
  calls: number;
  input_tokens: string;
  output_tokens: string;
  cache_tokens: string;
  cache_read_tokens: string;
  cache_write_tokens: string;
  cache_unknown_tokens: string;
  known_input_tokens: string;
  legacy_cache_calls: number;
  estimated_cost_usd: string|null;
  unpriced_calls: number;
  warming_calls: number;
  trend: TrendPoint[];
  bucket: string;
  models: Model[];
  breakdown: (Model & {
    calls: number;
    total_tokens: string;
    input_tokens: string;
    output_tokens: string;
    cache_tokens: string;
    estimated_cost_usd: string|null;
    unpriced_calls: number;
  })[];
};
type UsageEntry = Model & {
  id: string;
  input_tokens: string;
  output_tokens: string;
  cache_tokens: string;
  cache_read_tokens: string | null;
  cache_write_tokens: string | null;
  estimated_cost_usd: string|null;
  price_source: string|null;
  purpose: string|null;
  created: string;
};
const zelos = useZelos();
const scrollElement = ref<HTMLElement>(), recordsElement = ref<HTMLElement>();
const pageSize = 10;
const period = ref<UsagePeriod>("month"),
  selectedModel = ref("all");
const view = ref("records"),
  refreshInterval = ref("30"),
  updatedAt = ref("");
const views = [
  { value: "records", label: "调用明细", icon: "List" },
  { value: "models", label: "模型统计", icon: "Bot" },
];
const refreshOptions = [
  { value: "0", label: "手动刷新" },
  { value: "5", label: "每 5 秒刷新" },
  { value: "15", label: "每 15 秒刷新" },
  { value: "30", label: "每 30 秒刷新" },
];
const today = new Date(),
  from = ref(localDate(new Date(today.getFullYear(), today.getMonth(), 1))),
  to = ref(localDate(today));
const usage = ref<Summary>(),
  models = ref<Model[]>([]),
  records = ref<UsageEntry[]>([]);
const page = ref(0),
  hasMore = ref(false),
  busy = ref(false),
  error = ref("");
const periods = [
  { value: "today", label: "今天" },
  { value: "7d", label: "近 7 天" },
  { value: "30d", label: "近 30 天" },
  { value: "month", label: "本月" },
  { value: "all", label: "全部时间" },
  { value: "custom", label: "自定义日期" },
] as const;
const modelOptions = computed(() => [
  { value: "all", label: "全部模型" },
  ...models.value.map((model) => ({
    value: usageModelKey(model),
    label: model.model
      ? `${model.model} · ${usageProviderLabel(model.provider)}`
      : "未记录模型",
  })),
]);
const total = computed(
  () =>
    Number(usage.value?.input_tokens || 0) +
    Number(usage.value?.output_tokens || 0) +
    Number(usage.value?.cache_tokens || 0),
);
const number = (value: unknown) => Number(value || 0).toLocaleString("zh-CN");
const money = (value:string|null|undefined) => value == null ? '未知' : new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:6}).format(Number(value));
const totalFor = (entry: UsageEntry) =>
  Number(entry.input_tokens) +
  Number(entry.output_tokens) +
  Number(entry.cache_tokens);
const cards = computed(() => [
  {
    name: "输入 Token",
    icon: "ArrowUp",
    value: usage.value?.input_tokens,
    detail: "发送给模型的内容",
  },
  {
    name: "输出 Token",
    icon: "ArrowDown",
    value: usage.value?.output_tokens,
    detail: "模型生成的内容",
  },
  {
    name: "缓存读取",
    icon: "Database",
    value: usage.value?.cache_read_tokens,
    detail: "复用已有缓存",
  },
  {
    name: "缓存写入",
    icon: "FolderPlus",
    value: usage.value?.cache_write_tokens,
    detail: "创建新的缓存",
  },
]);
const cacheRate = computed(() => {
  if (!usage.value || usage.value.calls === usage.value.legacy_cache_calls)
    return null;
  const denominator =
    Number(usage.value.known_input_tokens) +
    Number(usage.value.cache_read_tokens) +
    Number(usage.value.cache_write_tokens);
  return denominator
    ? (Number(usage.value.cache_read_tokens) / denominator) * 100
    : 0;
});
const refreshDisplay = computed(() =>
  updatedAt.value ? `更新于 ${updatedAt.value}` : "",
);
let generation = 0,
  controller: AbortController | undefined;
let refreshTimer: ReturnType<typeof setInterval> | undefined;
watch(
  refreshInterval,
  (value) => {
    clearInterval(refreshTimer);
    if (Number(value))
      refreshTimer = setInterval(
        () => {
          if (!busy.value && document.visibilityState === "visible")
            void load(true);
        },
        Number(value) * 1000,
      );
  },
  { immediate: true },
);
onUnmounted(() => {
  generation++;
  controller?.abort();
  clearInterval(refreshTimer);
});
async function load(quiet = false) {
  const version = ++generation;
  controller?.abort();
  controller = new AbortController();
  if (!quiet) {
    if (scrollElement.value) scrollElement.value.scrollTop = 0;
    usage.value = undefined;
    records.value = [];
    hasMore.value = false;
  }
  error.value = "";
  busy.value = false;
  if (!zelos.authenticated) return;
  try {
    const dates = usageDateQuery(period.value, from.value, to.value),
      query = new URLSearchParams(dates);
    query.set("timezone", Intl.DateTimeFormat().resolvedOptions().timeZone);
    if (selectedModel.value !== "all") {
      const [model, provider] = JSON.parse(selectedModel.value);
      query.set("model", model);
      query.set("provider", provider);
    }
    const usageRecords = new URLSearchParams(query);
    usageRecords.set("offset", String(page.value * pageSize));
    busy.value = true;
    const options = { signal: controller.signal };
    const [summary, entries] = await Promise.all([
      api<Summary>("/usage?" + query, options),
      api<{ items: UsageEntry[]; hasMore: boolean }>(
        "/usage/records?" + usageRecords,
        options,
      ),
    ]);
    if (version !== generation) return;
    usage.value = summary;
    models.value = summary.models;
    records.value = entries.items;
    hasMore.value = entries.hasMore;
    updatedAt.value = new Date().toLocaleTimeString("zh-CN", { hour12: false });
  } catch (e) {
    if (version === generation) error.value = (e as Error).message;
  } finally {
    if (version === generation) busy.value = false;
  }
}
watch(
  () => [
    zelos.user?.id,
    period.value,
    selectedModel.value,
    from.value,
    to.value,
  ],
  (next, previous) => {
    if (next[0] !== previous?.[0]) {
      models.value = [];
      selectedModel.value = "all";
    }
    page.value = 0;
    void load();
  },
  { immediate: true },
);
async function reset() {
  const now = new Date();
  selectedModel.value = "all";
  period.value = "month";
  from.value = localDate(new Date(now.getFullYear(), now.getMonth(), 1));
  to.value = localDate(now);
  page.value = 0;
  const before = generation;
  await nextTick();
  if (before === generation) void load();
}
async function changePage(delta: number) {
  page.value += delta;
  const selectedPage = page.value;
  await load(true);
  await nextTick();
  if (page.value !== selectedPage || view.value !== 'records') return;
  const scroll = scrollElement.value, records = recordsElement.value;
  if (scroll && records) scroll.scrollTop += records.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
}
</script>
<template>
  <section class="usage-page">
    <header class="usage-heading">
      <div class="usage-title">
        <span class="usage-title-icon"
          ><Icon name="ChartNoAxesCombined" :size="21"
        /></span>
        <div>
          <h3>用量与记录</h3>
          <p>查看模型用量与调用记录</p>
        </div>
      </div>
      <div class="usage-refresh">
        <AppSelect
          v-model="refreshInterval"
          aria-label="自动刷新间隔"
          :options="refreshOptions"
        /><Button
          variant="outline"
          :disabled="busy || !zelos.authenticated"
          @click="load(true)"
          ><Icon
            name="RefreshCw"
            :size="14"
            :class="{ 'usage-spin': busy }"
          />刷新</Button
        >
      </div>
    </header>
    <div class="usage-filters" role="group" aria-label="用量筛选">
      <div class="usage-filter">
        <Icon name="Bot" :size="14" class="usage-filter-icon" />
        <AppSelect
          id="usage-model"
          v-model="selectedModel"
          aria-label="筛选模型"
          :options="modelOptions"
          :disabled="!zelos.authenticated"
        />
      </div>
      <div class="usage-filter usage-period-filter">
        <Icon name="Calendar" :size="14" class="usage-filter-icon" />
        <AppSelect
          id="usage-period"
          v-model="period"
          aria-label="日期范围"
          :options="periods"
          :disabled="!zelos.authenticated"
        />
      </div>
      <button
        class="usage-reset"
        title="恢复全部模型和本月"
        aria-label="重置筛选"
        @click="reset"
      >
        <Icon name="ListFilter" :size="14" />
      </button>
      <small class="usage-updated" title="日期与时间按本机时区显示">{{
        refreshDisplay
      }}</small>
      <div v-if="period === 'custom'" class="usage-dates">
        <label
          ><span class="sr-only">开始日期</span
          ><Input
            v-model="from"
            type="date"
            aria-label="开始日期"
            :max="to || undefined" /></label
        ><span>至</span
        ><label
          ><span class="sr-only">结束日期</span
          ><Input
            v-model="to"
            type="date"
            aria-label="结束日期"
            :min="from || undefined"
        /></label>
      </div>
    </div>
    <div ref="scrollElement" class="usage-scroll">
    <p v-if="error" class="usage-error" role="alert">
      <Icon name="CircleAlert" :size="16" />{{ error
      }}<button @click="load()">重试</button>
    </p>
    <div v-if="!zelos.authenticated" class="usage-empty">
      <Icon name="ChartNoAxesCombined" :size="28" /><b>登录后查看用量</b
      ><span>模型用量会随账号保存。</span>
    </div>
    <template v-else>
      <section class="usage-overview" :aria-busy="busy">
        <div class="usage-total-row">
          <div class="usage-total">
            <span class="usage-total-icon"
              ><Icon name="ChartNoAxesCombined" :size="22"
            /></span>
            <div>
              <span>累计使用 Token</span
              ><strong>{{ !usage ? "—" : number(total) }}</strong>
            </div>
          </div>
          <div class="usage-call-count">
            <Icon name="MessagesSquare" :size="15" /><span>模型调用</span
            ><b>{{ !usage ? "—" : number(usage.calls) }}</b>
          </div>
        </div>
        <div class="usage-stats">
          <article v-for="card in cards" :key="card.name" :title="card.detail">
            <div>
              <span>{{ card.name }}</span
              ><Icon :name="card.icon" :size="17" />
            </div>
            <strong>{{
              !usage ||
              (card.name.startsWith("缓存") &&
                usage.calls > 0 &&
                usage.legacy_cache_calls === usage.calls)
                ? "—"
                : number(card.value)
            }}</strong>
          </article>
        </div>
        <div class="usage-cache-rate">
          <span
            ><Icon name="Database" :size="13" />缓存命中率
            <b>{{
              cacheRate === null ? "—" : cacheRate.toFixed(1) + "%"
            }}</b></span
          >
          <div class="usage-rate-track">
            <i :style="{ width: (cacheRate || 0) + '%' }" />
          </div>
          <small>{{
            usage?.legacy_cache_calls
              ? "按已记录读写明细的调用计算"
              : "缓存读取 / 输入与缓存总量"
          }}</small>
        </div>
        <p v-if="usage?.legacy_cache_calls" class="usage-cache-note">
          历史缓存 {{ number(usage.cache_unknown_tokens) }} Token
          未区分读取与写入，已计入总量。
        </p>
      </section>
      <p class="usage-explanation">
        <Icon
          name="Info"
          :size="13"
        />用量包含对话、上下文整理和缓存预热。费用按调用时单价计算，实际扣费以服务商账单为准。
      </p>
      <div class="usage-cost"><span>参考费用 <b>{{ money(usage?.estimated_cost_usd) }}</b></span><small v-if="usage?.unpriced_calls">{{ usage.unpriced_calls }} 次调用价格未知</small><small v-if="usage?.warming_calls">含 {{ usage.warming_calls }} 次缓存预热</small></div>
      <UsageTrend
        :points="usage?.trend || []"
        :bucket="usage?.bucket || 'day'"
        :busy="busy"
      />
      <div class="usage-view-switch" role="group" aria-label="统计视图">
        <button
          v-for="item in views"
          :key="item.value"
          :aria-pressed="view === item.value"
          @click="view = item.value"
        >
          <Icon :name="item.icon" :size="15" />{{ item.label }}
        </button>
        <span class="usage-view-summary">{{ view === 'records' ? `${number(usage?.calls)} 条记录` : `${usage?.breakdown.length || 0} 项 · 按 Token 排序` }}</span>
      </div>
      <section v-if="view === 'models'" class="usage-breakdown">
        <h4 class="sr-only">模型用量分布</h4>
        <div
          v-for="model in usage?.breakdown"
          :key="usageModelKey(model)"
          class="usage-model-row"
        >
          <span class="usage-model-icon"><Icon name="Bot" :size="15" /></span>
          <div class="usage-model-copy">
            <div>
              <b :title="model.model || '未记录模型'">{{
                model.model || "未记录模型"
              }}</b
              ><small>{{ number(model.calls) }} 次调用</small>
            </div>
            <small class="usage-model-provider">{{
              usageProviderLabel(model.provider)
            }}</small>
            <div class="usage-model-track">
              <span
                :style="{
                  width:
                    (total
                      ? Math.max(1, (Number(model.total_tokens) / total) * 100)
                      : 0) + '%',
                }"
              />
            </div>
          </div>
          <div class="usage-model-total">
            <b>{{ number(model.total_tokens) }}</b
            ><small
              >{{
                total
                  ? ((Number(model.total_tokens) / total) * 100).toFixed(1)
                  : 0
              }}%</small
            >
          </div>
        </div>
        <div v-if="!usage?.breakdown.length" class="usage-empty">
          <Icon name="Bot" :size="25" /><span>{{
            busy ? "正在加载模型统计…" : "当前筛选下暂无模型用量"
          }}</span>
        </div>
        <div v-else class="usage-table-wrap usage-model-table">
          <table class="usage-table">
            <thead>
              <tr>
                <th>模型</th>
                <th>调用</th>
                <th>输入</th>
                <th>输出</th>
                <th>缓存</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="model in usage.breakdown" :key="usageModelKey(model)">
                <td>
                  <b>{{ model.model || "未记录模型" }}</b
                  ><small class="usage-entry-date">{{
                    usageProviderLabel(model.provider)
                  }}</small>
                </td>
                <td>{{ number(model.calls) }}</td>
                <td>{{ number(model.input_tokens) }}</td>
                <td>{{ number(model.output_tokens) }}</td>
                <td>{{ number(model.cache_tokens) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <section v-else ref="recordsElement" class="usage-records">
        <h4 class="sr-only">模型调用明细</h4>
        <div v-if="busy && !records.length" class="usage-loading" role="status">
          <Icon
            name="LoaderCircle"
            :size="20"
            class="usage-spin"
          />正在加载用量…
        </div>
        <div v-else-if="!records.length" class="usage-empty">
          <Icon name="ChartNoAxesCombined" :size="28" /><b>{{
            error ? "用量暂时无法加载" : "当前筛选下暂无用量"
          }}</b
          ><span>{{
            error ? "请重试，或稍后再查看。" : "试试其他模型或日期范围。"
          }}</span>
        </div>
        <div v-else class="usage-table-wrap">
          <table class="usage-table usage-call-table">
            <thead>
              <tr>
                <th>模型</th>
                <th>时间</th>
                <th>输入</th>
                <th>输出</th>
                <th>缓存</th>
                <th>总 Token</th>
                <th>参考费用</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="entry in records" :key="entry.id">
                <td>
                  <div class="usage-entry-title">
                    <Icon name="Bot" :size="15" /><b
                      :title="entry.model || '未记录模型'"
                      >{{ entry.model || "未记录模型" }}</b
                    >
                  </div>
                  <small class="usage-entry-provider">{{
                    usageProviderLabel(entry.provider)
                  }}</small>
                </td>
                <td class="usage-time-cell">
                  <time
                    :datetime="entry.created"
                    :title="formatDate(entry.created)"
                    >{{ new Date(entry.created).toLocaleDateString("zh-CN")
                    }}<small>{{
                      new Date(entry.created).toLocaleTimeString("zh-CN", {
                        hour12: false,
                      })
                    }}</small></time
                  >
                </td>
                <td>{{ number(entry.input_tokens) }}</td>
                <td>{{ number(entry.output_tokens) }}</td>
                <td
                  :title="
                    entry.cache_read_tokens === null
                      ? '历史记录未区分缓存读写'
                      : `读取 ${number(entry.cache_read_tokens)} · 写入 ${number(entry.cache_write_tokens)}`
                  "
                >
                  {{ number(entry.cache_tokens)
                  }}<small
                    v-if="entry.cache_read_tokens !== null"
                    class="usage-cache-cell"
                    >读 {{ number(entry.cache_read_tokens) }}<br />写
                    {{ number(entry.cache_write_tokens) }}</small
                  >
                </td>
                <td>
                  <b>{{ number(totalFor(entry)) }}</b>
                </td>
                <td :title="entry.price_source === 'custom' ? '按自定义单价计算' : entry.price_source === 'catalog' ? '按模型目录价格计算' : '缺少调用时单价'"><b>{{ money(entry.estimated_cost_usd) }}</b><small v-if="entry.purpose === 'cache_warm'" class="usage-cache-cell">缓存预热</small></td>
              </tr>
            </tbody>
          </table>
        </div>
        <p
          v-if="usage?.models.some((model) => !model.model)"
          class="usage-history-note"
        >
          较早的用量未保存模型信息，统一显示为“未记录模型”。
        </p>
      </section>
    </template>
    </div>
    <footer v-if="zelos.authenticated && view === 'records' && (page || hasMore)" class="usage-pagination">
      <span>共 {{ number(usage?.calls) }} 条 · 第 {{ page + 1 }} / {{ Math.max(1, Math.ceil((usage?.calls || 0) / pageSize)) }} 页</span>
      <button type="button" aria-label="上一页用量" :disabled="busy || !page" @click="changePage(-1)"><Icon name="ChevronLeft" :size="15"/></button>
      <button type="button" aria-label="下一页用量" :disabled="busy || !hasMore" @click="changePage(1)"><Icon name="ChevronRight" :size="15"/></button>
    </footer>
  </section>
</template>
<style scoped>
.usage-cost { display:flex; align-items:center; flex-wrap:wrap; gap:6px 12px; font-size:12px; color:var(--wb-secondary); margin:0 0 14px; }.usage-cost b { display:inline-flex; padding:2px 7px; margin-left:6px; border-radius:5px; border:1px solid var(--wb-line); background:var(--wb-panel); color:var(--wb-text); font-variant-numeric:tabular-nums; }.usage-cost small { color:var(--wb-tertiary); font-size:11px; }
.usage-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  min-width: 0;
  color: var(--wb-text);
  --usage-inset-left: 16px;
  --usage-inset-right: 20px;
  --usage-scrollbar: 10px;
}
:global(.settings-content[data-settings-section="plan"]) { padding:0; overflow:hidden; scrollbar-gutter:auto; }
.usage-scroll { flex:1; min-width:0; min-height:0; overflow-y:auto; overflow-x:hidden; overscroll-behavior-y:contain; scrollbar-gutter:stable; padding:0 calc(var(--usage-inset-right) - var(--usage-scrollbar)) 18px var(--usage-inset-left); }
.usage-scroll::-webkit-scrollbar { width:var(--usage-scrollbar); }
.usage-heading,.usage-filters { flex-shrink:0; padding:0 var(--usage-inset-right) 0 var(--usage-inset-left); }
.usage-heading,
.usage-title,
.usage-section-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.usage-heading {
  margin-bottom: 10px;
}
.usage-title {
  justify-content: flex-start;
}
.usage-title-icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border: 1px solid var(--wb-line);
  border-radius: 10px;
  background: var(--wb-surface);
}
.usage-title h3 {
  font-size: 17px;
  font-weight: 600;
  margin: 0;
}
.usage-title p {
  font-size: 11px;
  color: var(--wb-tertiary);
  margin: 2px 0 0;
}
.usage-heading > button {
  font-size: 12px;
  gap: 6px;
}
.usage-refresh {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.usage-refresh :deep([role="combobox"]) {
  width: 118px;
  height: 30px;
  font-size: 11px;
}
.usage-refresh > button {
  font-size: 11px;
  height: 30px;
  padding: 0 9px;
  gap: 6px;
}
.usage-overview {
  border: 1px solid var(--wb-line);
  border-radius: 12px;
  background: var(--wb-surface);
  padding: 12px 14px;
}
.usage-total-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 10px;
}
.usage-total {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.usage-total-icon {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  background: var(--wb-panel);
  border: 1px solid var(--wb-line);
  border-radius: 10px;
  flex-shrink: 0;
}
.usage-total > div > span {
  font-size: 11px;
  color: var(--wb-secondary);
}
.usage-total strong {
  display: block;
  font-size: 25px;
  line-height: 1.25;
  font-weight: 650;
  letter-spacing: -0.7px;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.usage-call-count {
  display: grid;
  grid-template-columns: auto auto;
  align-items: center;
  gap: 2px 6px;
  font-size: 11px;
  color: var(--wb-tertiary);
  padding-left: 18px;
  border-left: 1px solid var(--wb-line);
  flex-shrink: 0;
}
.usage-call-count b {
  grid-column: 1/-1;
  font-size: 18px;
  font-weight: 550;
  color: var(--wb-text);
}
.usage-cache-rate {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 10px;
  margin-top: 10px;
}
.usage-cache-rate > span {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: var(--wb-secondary);
}
.usage-cache-rate b {
  font-weight: 600;
  color: var(--wb-text);
}
.usage-rate-track {
  flex: 1;
  min-width: 40px;
  height: 5px;
  background: var(--wb-line);
  border-radius: 3px;
  overflow: hidden;
}
.usage-rate-track i {
  display: block;
  height: 100%;
  background: var(--wb-primary);
  border-radius: 3px;
}
.usage-cache-rate small,
.usage-cache-note {
  font-size: 10px;
  color: var(--wb-tertiary);
}
.usage-cache-note {
  margin: 4px 0 0;
  line-height: 1.6;
}
.usage-view-switch {
  display: flex;
  align-items: center;
  gap: 4px;
  border-bottom: 1px solid var(--wb-line);
  margin-bottom: 9px;
}
.usage-view-switch button {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 7px 10px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: none;
  color: var(--wb-tertiary);
  font-size: 12px;
  cursor: pointer;
}
.usage-view-switch button[aria-pressed="true"] {
  color: var(--wb-text);
  border-bottom-color: var(--wb-primary);
  font-weight: 600;
}
.usage-model-provider,
.usage-entry-provider {
  display: block;
  font-size: 10px;
  color: var(--wb-tertiary);
  margin: 3px 0 6px;
}
.usage-model-table {
  margin-top: 12px;
}
.usage-cache-cell {
  display: block;
  font-size: 9px;
  line-height: 1.5;
  white-space: nowrap;
  color: var(--wb-tertiary);
  margin-top: 3px;
}
.usage-filters {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 10px;
}
.usage-filter {
  position: relative;
  flex: 0 1 238px;
  min-width: 0;
}
.usage-period-filter {
  flex: 0 0 130px;
}
.usage-filter-icon {
  position: absolute;
  left: 10px;
  top: 50%;
  transform: translateY(-50%);
  z-index: 1;
  pointer-events: none;
  color: var(--wb-tertiary);
}
.usage-filter :deep([role="combobox"]) {
  width: 100%;
  height: 30px;
  min-width: 0;
  padding-left: 31px;
  font-size: 11px;
  background: var(--wb-surface);
}
.usage-filter :deep([data-slot="select-value"]) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.usage-reset {
  display: grid;
  place-items: center;
  flex: 0 0 30px;
  height: 30px;
  border-radius: 7px;
  color: var(--wb-secondary);
}
.usage-reset:hover {
  background: var(--wb-hover);
}
.usage-updated {
  margin-left: auto;
  white-space: nowrap;
  font-size: 10px;
  color: var(--wb-tertiary);
}
.usage-dates {
  flex-basis: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
}
.usage-dates label {
  flex: 0 1 148px;
  min-width: 0;
}
.usage-dates input {
  width: 100%;
  height: 30px;
  min-width: 0;
  font-size: 11px;
}
.usage-dates > span {
  color: var(--wb-tertiary);
  font-size: 11px;
}
.usage-stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0;
  padding-top: 10px;
  border-top: 1px solid var(--wb-line);
}
.usage-stats article {
  padding: 0 12px;
  border: 0;
  border-radius: 0;
  background: var(--wb-surface);
  min-width: 0;
}
.usage-stats article > div {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 11px;
  color: var(--wb-secondary);
}
.usage-stats article > div svg {
  color: var(--wb-tertiary);
}
.usage-stats strong {
  display: block;
  margin: 4px 0 0;
  font-size: 18px;
  line-height: 1.4;
  font-weight: 600;
  letter-spacing: -0.3px;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.usage-stats article:first-child { padding-left: 0; }
.usage-stats article:last-child { padding-right: 0; }
.usage-stats article + article { border-left: 1px solid var(--wb-line); }
.usage-view-summary { margin-left: auto; font-size: 11px; color: var(--wb-tertiary); white-space: nowrap; }
.usage-explanation {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 7px 0 10px;
  font-size: 10px;
  line-height: 1.7;
  color: var(--wb-tertiary);
}
.usage-explanation svg {
  flex-shrink: 0;
  margin-top: 3px;
}
.usage-section-title {
  margin-bottom: 15px;
}
.usage-section-title h4 {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
  font-weight: 600;
  margin: 0;
}
.usage-section-title > span {
  font-size: 11px;
  color: var(--wb-tertiary);
}
.usage-breakdown {
  padding: 12px;
  border: 1px solid var(--wb-line);
  border-radius: 12px;
  background: var(--wb-surface);
  margin-bottom: 12px;
}
.usage-model-row {
  display: flex;
  gap: 10px;
  align-items: center;
  margin-top: 10px;
}
.usage-model-icon {
  display: grid;
  place-items: center;
  width: 31px;
  height: 31px;
  flex-shrink: 0;
  border: 1px solid var(--wb-line);
  border-radius: 9px;
  background: var(--wb-panel);
  color: var(--wb-secondary);
}
.usage-model-copy {
  flex: 1;
  min-width: 0;
}
.usage-model-copy > div:first-child {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  align-items: baseline;
}
.usage-model-copy b {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 500;
}
.usage-model-copy small {
  font-size: 10px;
  color: var(--wb-tertiary);
  white-space: nowrap;
}
.usage-model-track {
  height: 4px;
  margin-top: 5px;
  background: var(--wb-line);
  overflow: hidden;
  border-radius: 4px;
}
.usage-model-track span {
  display: block;
  background: var(--wb-text);
  height: 100%;
  border-radius: 4px;
}
.usage-model-total {
  min-width: 70px;
  display: grid;
  gap: 3px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.usage-model-total b {
  font-size: 12px;
  font-weight: 500;
}
.usage-model-total small {
  font-size: 10px;
  color: var(--wb-tertiary);
}
.usage-table-wrap {
  min-width: 0;
  max-width: 100%;
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior-x: contain;
  border: 1px solid var(--wb-line);
  border-radius: 11px;
  background: var(--wb-surface);
}
.usage-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.usage-table th {
  background: var(--wb-panel);
  padding: 7px 9px;
  font-size: 11px;
  color: var(--wb-tertiary);
  font-weight: 400;
  text-align: right;
  white-space: nowrap;
}
.usage-table th:first-child {
  padding-left: 14px;
  text-align: left;
}
.usage-table td {
  padding: 8px 9px;
  text-align: right;
  border-top: 1px solid var(--wb-line);
  vertical-align: middle;
  white-space: nowrap;
}
.usage-table td:first-child {
  padding-left: 14px;
  width: 40%;
  white-space: normal;
  text-align: left;
}
.usage-table td b {
  font-weight: 500;
}
.usage-entry-title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  margin-bottom: 2px;
}
.usage-entry-title svg {
  flex-shrink: 0;
  color: var(--wb-secondary);
}
.usage-entry-title b {
  max-width: 175px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
}
.usage-entry-date {
  display: block;
  color: var(--wb-tertiary);
  font-size: 10px;
  margin-top: 4px;
}
.usage-call-table td {
  padding-top: 7px;
  padding-bottom: 7px;
}
.usage-call-table td:first-child {
  width: auto;
}
.usage-call-table th:nth-child(2),
.usage-call-table .usage-time-cell {
  text-align: left;
}
.usage-time-cell small {
  display: block;
  margin-top: 3px;
  color: var(--wb-tertiary);
  font-size: 10px;
}
.usage-call-table .usage-entry-provider {
  margin-bottom: 0;
}
.usage-history-note {
  margin: 12px 0;
  font-size: 11px;
  line-height: 1.7;
  color: var(--wb-tertiary);
}
.usage-pagination {
  display: flex;
  flex-shrink: 0;
  justify-content: flex-end;
  align-items: center;
  gap: 7px;
  padding: 10px var(--usage-inset-right) 10px var(--usage-inset-left);
  border-top: 1px solid var(--wb-line);
  background: var(--wb-panel);
}
.usage-pagination > span {
  margin-right: 6px;
  font-size: 11px;
  color: var(--wb-tertiary);
}
.usage-pagination button {
  display: grid;
  flex-shrink: 0;
  place-items: center;
  width: 28px;
  height: 28px;
  border: 1px solid var(--wb-line);
  border-radius: 7px;
  background: var(--wb-surface);
}
.usage-pagination button:disabled {
  opacity: 0.35;
  cursor: default;
}
.usage-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 22px 14px;
  color: var(--wb-tertiary);
  text-align: center;
}
.usage-empty b {
  font-size: 13px;
  font-weight: 500;
  color: var(--wb-secondary);
}
.usage-empty span {
  font-size: 12px;
}
.usage-loading {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 8px;
  padding: 26px;
  font-size: 12px;
  color: var(--wb-tertiary);
}
.usage-error {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 12px;
  border: 1px solid var(--wb-line);
  border-radius: 9px;
  margin-bottom: 14px;
  color: var(--z-danger);
  font-size: 12px;
}
.usage-error button {
  margin-left: auto;
  text-decoration: underline;
}
.usage-spin {
  animation: usage-spin 1s linear infinite;
}
@keyframes usage-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (max-width: 600px) {
  .usage-page { --usage-inset-left:10px; --usage-inset-right:10px; }
  .usage-heading {
    align-items: flex-start;
    flex-wrap: wrap;
  }
  .usage-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .usage-total strong {
    font-size: 26px;
  }
  .usage-filter {
    flex: 1 1 150px;
  }
  .usage-period-filter {
    flex: 0 1 120px;
  }
  .usage-stats { row-gap: 12px; }
  .usage-stats article { padding: 0 10px; }
  .usage-stats article:nth-child(odd) { border-left: 0; padding-left: 0; }
  .usage-stats strong { font-size: 18px; }
  .usage-table {
    min-width: 520px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .usage-spin {
    animation: none;
  }
}
</style>
