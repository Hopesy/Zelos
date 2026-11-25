<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from "vue";
import { useRouter } from "vue-router";
import { useZelos } from "@/stores/zelos";
import { useNotifications } from "@/stores/notifications";
import {
  noticePath,
  noticeLabel,
  noticeIcon,
  needsAction,
  type Notice,
} from "@/lib/notification-delivery";
import { formatDate } from "@/lib/api";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
const props = withDefaults(
  defineProps<{
    side?: "bottom" | "right" | "top" | "left";
    align?: "start" | "center" | "end";
    compact?: boolean;
  }>(),
  { side: "bottom", align: "start", compact: false },
);
const zelos = useZelos(),
  notices = useNotifications(),
  router = useRouter();
const noticeLabelText = computed(() =>
  notices.pending.length
    ? `${notices.pending.length} 项待处理`
    : notices.unread
      ? `${notices.unread} 条未读通知`
      : "通知",
);
const filter = ref<"all" | "pending" | "unread">("all"),
  busy = ref(false),
  actionError = ref(""),
  now = ref(Date.now());
const rows = computed(() =>
  (filter.value === "pending"
    ? notices.pending
    : notices.items.filter((n) => filter.value !== "unread" || !n.read_at)
  )
    .slice()
    .sort(
      (a, b) =>
        Number(needsAction(b)) - Number(needsAction(a)) ||
        b.created.localeCompare(a.created),
    ),
);
function age(value: string) {
  const minutes = Math.max(
    0,
    Math.floor((now.value - new Date(value).getTime()) / 60000),
  );
  return minutes < 1
    ? "刚刚"
    : minutes < 60
      ? `${minutes} 分钟前`
      : minutes < 1440
        ? `${Math.floor(minutes / 60)} 小时前`
        : new Date(value).toLocaleDateString("zh-CN", {
            month: "numeric",
            day: "numeric",
          });
}
async function read(item?: Notice) {
  if (busy.value) return;
  const owner = zelos.user?.id;
  busy.value = true;
  actionError.value = "";
  try {
    await notices.read(item ? [item.id] : undefined);
    if (owner !== zelos.user?.id) return;
    if (item) {
      notices.menuOpen = false;
      await router.push(
        noticePath(notices.items.find((n) => n.id === item.id) || item),
      );
    }
  } catch (e) {
    if (owner === zelos.user?.id) actionError.value = (e as Error).message;
  } finally {
    if (owner === zelos.user?.id) busy.value = false;
  }
}
watch(
  () => notices.menuOpen,
  (open) => {
    if (open) {
      filter.value = notices.pending.length ? "pending" : "all";
      actionError.value = "";
      void notices.refresh();
    }
  },
);
watch(
  () => zelos.user?.id,
  () => {
    busy.value = false;
    actionError.value = "";
    filter.value = "all";
  },
);
const timer = setInterval(() => (now.value = Date.now()), 60000);
onBeforeUnmount(() => clearInterval(timer));
</script>
<template>
  <Popover v-model:open="notices.menuOpen">
    <PopoverTrigger as-child>
      <button
        class="icon-button notice-trigger"
        :class="{ 'rail-item': props.compact }"
        aria-label="通知"
        :title="props.compact ? undefined : noticeLabelText"
        :data-tooltip="props.compact ? noticeLabelText : undefined"
      >
        <Icon name="Bell" :size="props.compact ? 18 : 16" />
        <span v-if="notices.unread" class="notice-badge">{{
          notices.unread > 99 ? "99+" : notices.unread
        }}</span>
        <span
          v-else-if="notices.pending.length"
          class="notice-pending-dot"
          aria-label="有待处理事项"
        />
      </button>
    </PopoverTrigger>
    <PopoverContent
      :side="props.side"
      :align="props.align"
      :side-offset="props.compact ? 10 : 8"
      :collision-padding="12"
      class="wb-popover notification-menu"
    >
      <div class="notice-heading">
        <h2>通知</h2>
        <button v-if="notices.unread" :disabled="busy" @click="read()">
          全部已读
        </button>
      </div>
      <div class="notice-tabs">
        <button :class="{ active: filter === 'all' }" @click="filter = 'all'">
          全部
        </button>
        <button
          :class="{ active: filter === 'pending' }"
          @click="filter = 'pending'"
        >
          待处理<span v-if="notices.pending.length">{{
            notices.pending.length
          }}</span>
        </button>
        <button
          :class="{ active: filter === 'unread' }"
          @click="filter = 'unread'"
        >
          未读
        </button>
      </div>
      <div class="notice-list" :aria-busy="notices.loading">
        <button
          v-for="item in rows"
          :key="item.id"
          class="notice-row"
          :class="{ unread: !item.read_at, pending: needsAction(item) }"
          :disabled="busy"
          @click="read(item)"
        >
          <span class="notice-type"
            ><Icon :name="noticeIcon(item)" :size="16"
          /></span>
          <span class="notice-copy"
            ><span class="notice-meta"
              ><em>{{ noticeLabel(item) }}</em
              ><time
                :datetime="item.created"
                :title="formatDate(item.created)"
                >{{ age(item.created) }}</time
              ></span
            ><b>{{ item.title }}</b
            ><span
              v-if="item.summary && needsAction(item)"
              class="notice-summary"
              >{{ item.summary }}</span
            ><small
              >{{
                needsAction(item)
                  ? item.kind === "failure"
                    ? "查看原因"
                    : "前往处理"
                  : "查看记录"
              }}<Icon name="ChevronRight" :size="11" /></small
          ></span>
          <i v-if="!item.read_at" aria-label="未读" />
        </button>
        <p v-if="actionError || notices.error" class="form-error" role="status">
          {{ actionError || notices.error }}
          <button @click="notices.refresh()">重试</button>
        </p>
        <p v-if="notices.loading && !rows.length" class="muted" role="status">
          正在加载…
        </p>
        <div
          v-if="!rows.length && !notices.loading && !notices.error"
          class="notification-empty"
        >
          <Icon
            :name="filter === 'pending' ? 'CircleCheck' : 'Bell'"
            :size="26"
          /><b>{{
            !zelos.authenticated
              ? "登录后查看通知"
              : filter === "pending"
                ? "没有待处理事项"
                : filter === "unread"
                  ? "没有未读通知"
                  : "暂无通知"
          }}</b>
          <p>
            {{
              filter === "pending"
                ? "需要授权、答复或检查的任务会显示在这里"
                : "普通结果安静收纳，需要你处理时才提醒"
            }}
          </p>
        </div>
        <button
          v-if="notices.next && filter !== 'pending'"
          class="notice-more"
          :disabled="notices.moreLoading"
          @click="notices.loadMore()"
        >
          {{ notices.moreLoading ? "正在加载…" : "加载更多" }}
        </button>
      </div>
    </PopoverContent>
  </Popover>
</template>
<style scoped>
.notice-trigger {
  position: relative;
}
.notice-badge {
  position: absolute;
  top: -3px;
  right: -6px;
  min-width: 15px;
  padding: 1px 3px;
  border-radius: 9px;
  background: var(--wb-primary);
  color: var(--wb-on-primary);
  font-size: 9px;
}
.notice-pending-dot {
  position: absolute;
  top: 1px;
  right: 0;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--z-caution);
}
.notice-trigger.rail-item .notice-badge {
  top: 1px;
  right: 0;
}
.notice-trigger.rail-item .notice-pending-dot {
  top: 6px;
  right: 6px;
}
.notice-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.notice-heading h2 {
  margin: 0;
  padding: 4px;
  border: 0;
}
.notice-heading button,
.notice-tabs button {
  width: auto;
  flex-shrink: 0;
  font-size: 12px;
  padding: 6px;
  color: var(--wb-secondary);
}
.notice-tabs {
  display: flex;
  gap: 12px;
  margin: 8px 0;
  border-bottom: 1px solid var(--wb-line);
}
.notice-tabs button {
  display: flex;
  align-items: center;
  gap: 5px;
  border-bottom: 2px solid transparent;
}
.notice-tabs .active {
  color: var(--wb-text);
  border-bottom-color: currentColor;
}
.notice-tabs span {
  font-size: 10px;
  min-width: 16px;
  border-radius: 5px;
  background: var(--wb-panel);
  padding: 1px 4px;
}
.notice-list {
  max-height: min(420px, 60vh);
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}
.notice-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
  padding: 12px 9px;
  text-align: left;
  border-radius: 9px;
  margin-bottom: 3px;
}
.notice-row:hover {
  background: var(--wb-panel);
}
.notice-row.unread {
  background: color-mix(in srgb, var(--wb-panel) 65%, transparent);
}
.notice-type {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  border: 1px solid var(--wb-line);
  border-radius: 8px;
  color: var(--wb-secondary);
}
.notice-copy {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 5px;
}
.notice-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.notice-meta em {
  font-size: 10px;
  font-style: normal;
  color: var(--wb-secondary);
}
.notice-meta time {
  font-size: 10px;
  color: var(--wb-tertiary);
}
.notice-row b {
  font-size: 12px;
  font-weight: 500;
  white-space: normal;
  overflow-wrap: anywhere;
  line-height: 1.55;
}
.notice-summary {
  font-size: 11px;
  color: var(--wb-secondary);
  line-height: 1.5;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.notice-row small {
  display: flex;
  align-items: center;
  font-size: 10px;
  color: var(--wb-tertiary);
}
.notice-row i {
  flex-shrink: 0;
  width: 5px;
  height: 5px;
  margin-top: 7px;
  border-radius: 50%;
  background: var(--wb-brand);
}
.notice-row.pending .notice-type {
  color: var(--wb-text);
}
.notice-more {
  width: 100%;
  padding: 10px;
  font-size: 12px;
  color: var(--wb-secondary);
}
</style>
