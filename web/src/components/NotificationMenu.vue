<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from "vue";
import { useRouter } from "vue-router";
import { useZelos } from "@/stores/zelos";
import { api, post, statusLabel, formatDate } from "@/lib/api";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
const zelos = useZelos(),
  router = useRouter();
type Notice = {
  id: string;
  title: string;
  status: string;
  task_id?: string;
  job_id?: string;
  schedule_id?: string;
  read_at?: string;
  created: string;
};
const open = ref(false),
  unreadOnly = ref(false),
  items = ref<Notice[]>([]),
  unread = ref(0),
  hasMore = ref(false),
  loading = ref(false),
  busy = ref(false),
  error = ref("");
let generation = 0;
async function load(more = false) {
  if (!zelos.authenticated || loading.value) return;
  const version = generation;
  loading.value = true;
  try {
    const value = await api<{
      items: Notice[];
      unread: number;
      hasMore: boolean;
    }>(
      `/notifications?unread=${unreadOnly.value}&offset=${more ? items.value.length : 0}`,
    );
    if (version !== generation) return;
    items.value = more ? [...items.value, ...value.items] : value.items;
    unread.value = value.unread;
    hasMore.value = value.hasMore;
    error.value = "";
  } catch (e) {
    if (version === generation) error.value = (e as Error).message;
  } finally {
    if (version === generation) loading.value = false;
  }
}
async function read(item?: Notice) {
  if (busy.value) return;
  const version = generation;
  busy.value = true;
  try {
    await post(
      item ? `/notifications/${item.id}/read` : "/notifications/read-all",
    );
    if (version !== generation) return;
    if (item) {
      open.value = false;
      await router.push(
        item.task_id
          ? `/task/${item.task_id}`
          : item.schedule_id
            ? `/schedules?highlight=${item.schedule_id}`
            : item.job_id ? `/tools?job=${item.job_id}` : "/cloud",
      );
    }
    await load();
  } catch (e) {
    if (version === generation) error.value = (e as Error).message;
  } finally {
    if (version === generation) busy.value = false;
  }
}
watch(
  () => zelos.user?.id,
  () => {
    generation++;
    items.value = [];
    unread.value = 0;
    loading.value = false;
    busy.value = false;
    error.value = "";
    open.value = false;
    void load();
  },
  { immediate: true },
);
watch([open, unreadOnly], () => {
  if (open.value) {
    generation++;
    loading.value = false;
    busy.value = false;
    void load();
  }
});
const timer = setInterval(() => {
  if (!open.value) void load();
}, 15000);
onBeforeUnmount(() => {
  generation++;
  clearInterval(timer);
});
</script>
<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child
      ><button
        class="icon-button notice-trigger"
        aria-label="通知"
        :title="unread ? `${unread} 条未读通知` : '通知'"
      >
        <Icon name="Bell" /><span v-if="unread" class="notice-badge">{{
          unread > 99 ? "99+" : unread
        }}</span>
      </button></PopoverTrigger
    >
    <PopoverContent
      side="bottom"
      align="start"
      :side-offset="8"
      :collision-padding="12"
      class="wb-popover notification-menu"
    >
      <div class="notice-heading">
        <h2>
          通知 <small v-if="unread">{{ unread }} 条未读</small>
        </h2>
        <button v-if="unread" :disabled="busy" @click="read()">全部已读</button>
      </div>
      <div class="notice-tabs">
        <button :class="{ active: !unreadOnly }" @click="unreadOnly = false">
          全部</button
        ><button :class="{ active: unreadOnly }" @click="unreadOnly = true">
          未读
        </button>
      </div>
      <div class="notice-list">
        <button
          v-for="item in items"
          :key="item.id"
          class="notification-task notice-row"
          :class="{ unread: !item.read_at }"
          :disabled="busy"
          @click="read(item)"
        >
          <Icon
            :name="item.status === 'completed' ? 'Check' : 'CircleAlert'"
            :size="15"
          /><span
            ><b>{{ item.title }}</b
            ><small
              >{{ formatDate(item.created) }} ·
              {{ statusLabel(item.status) }}</small
            ></span
          ><i v-if="!item.read_at" aria-label="未读" />
        </button>
        <p v-if="error" class="form-error" role="alert">
          {{ error }} <button @click="load()">重试</button>
        </p>
        <p v-if="loading" class="muted" role="status">正在加载…</p>
        <div
          v-if="!items.length && !loading && !error"
          class="notification-empty"
        >
          <Icon name="Bell" :size="28" /><b>{{
            zelos.authenticated ? "暂无新通知" : "登录后查看通知"
          }}</b>
          <p>任务和后台作业的完成、失败消息会显示在这里</p>
        </div>
        <Button
          v-if="hasMore"
          variant="outline"
          :disabled="loading"
          @click="load(true)"
          >加载更多</Button
        >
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
  display: flex;
  align-items: baseline;
  gap: 8px;
  white-space: nowrap;
}
.notice-heading small {
  font-size: 11px;
  color: var(--wb-tertiary);
  font-weight: 400;
}
.notice-heading button,
.notice-tabs button {
  width: auto;
  flex-shrink: 0;
  font-size: 12px;
  padding: 6px;
}
.notice-tabs {
  display: flex;
  gap: 10px;
  margin: 10px 0;
  border-bottom: 1px solid var(--wb-line);
}
.notice-tabs .active {
  color: var(--wb-accent, #00b798);
  border-bottom: 2px solid currentColor;
}
.notice-list {
  max-height: 380px;
  overflow-y: auto;
}
.notice-row {
  width: 100%;
  text-align: left;
}
.notice-row span {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 5px;
}
.notice-row b {
  font-size: 12px;
  font-weight: 500;
  white-space: normal;
  overflow-wrap: anywhere;
}
.notice-row small {
  font-size: 10px;
  color: var(--wb-tertiary);
}
.notice-row i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--wb-accent, #00b798);
}
.notice-row.unread {
  background: var(--wb-panel);
}
</style>
