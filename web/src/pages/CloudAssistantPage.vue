<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useZelos } from "@/stores/zelos";
import { api, post, formatDate, statusLabel } from "@/lib/api";
import type { ExecutionState } from "@/lib/agent-types";
import ConversationPage from "./ConversationPage.vue";
import AgentQuestion from "@/components/AgentQuestion.vue";
import AssistantWorkPanel from '@/components/AssistantWorkPanel.vue';
import AssistantComputer from '@/components/AssistantComputer.vue';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

type Assistant = {
  id: string;
  main_task_id: string;
  state: "active" | "paused" | "disabled";
  version: number;
  task_status?: string;
  task_updated?: string;
};
type Work = {
  id: string;
  title: string;
  status: string;
  error?: string;
  created: string;
  updated: string;
  question?: ExecutionState["question"];
  stop_requested_at?: string;
};
type Activity = {
  items: Work[];
  pending: Work[];
  activeCount: number;
  wakeups: { id: string; reason: string; due_at: string }[];
  next: string | null;
};
const zelos = useZelos(),
  assistant = ref<Assistant | null>(null),
  activity = ref<Activity>({
    items: [],
    pending: [],
    activeCount: 0,
    wakeups: [],
    next: null,
  });
const loading = ref(false),
  busy = ref(false),
  error = ref(""),
  activityOpen = ref(false),
  loadingMore = ref(false);
const paused = computed(() => assistant.value?.state !== "active");
const workRevision=ref(0);
const requests = computed(() =>
  activity.value.pending.filter((item) => item.question),
);
let generation = 0,
  timer: ReturnType<typeof setTimeout> | undefined;
let source:EventSource|undefined;
let refreshTimer:ReturnType<typeof setTimeout>|undefined;
function connectEvents(current:number){
  source?.close();source=new EventSource('/api/assistant/events');
  const changed=()=>{if(current!==generation)return;workRevision.value++;clearTimeout(refreshTimer);refreshTimer=setTimeout(()=>void refresh(),120);};
  source.addEventListener('activity',changed);source.addEventListener('refresh',changed);
}

async function refresh(initialize = false) {
  if (!zelos.authenticated) return;
  const current = generation;
  if (initialize) loading.value = true;
  try {
    const metadata = initialize
      ? await post<Assistant>("/assistant/initialize")
      : await api<Assistant>("/assistant");
    const recent = await api<Activity>("/assistant/activity");
    if (current !== generation) return;
    assistant.value = metadata;
    if(initialize&&metadata)connectEvents(current);
    const known = new Set(recent.items.map((item) => item.id));
    activity.value = {
      ...recent,
      items: [
        ...recent.items,
        ...activity.value.items.filter(
          (item) =>
            !known.has(item.id) &&
            item.created < (recent.items.at(-1)?.created || ""),
        ),
      ],
      next:
        activity.value.items.length > 20 ? activity.value.next : recent.next,
    };
    error.value = "";
  } catch (e) {
    if (current === generation) error.value = (e as Error).message;
  } finally {
    if (current === generation) {
      loading.value = false;
      clearTimeout(timer);
      timer = setTimeout(() => void refresh(), source?.readyState===EventSource.OPEN?15000:2500);
    }
  }
}
async function control(
  action: "pause" | "resume" | "disable" | "stop_task" | "cancel_wakeup",
  id?: string,
) {
  if (busy.value) return;
  const current = generation;
  busy.value = true;
  try {
    await post("/assistant/actions", {
      action,
      id,
      version: assistant.value?.version,
    });
    if (current === generation) await refresh();
  } catch (e) {
    if (current === generation) zelos.fail(e);
  } finally {
    if (current === generation) busy.value = false;
  }
}
async function more() {
  if (!activity.value.next || loadingMore.value) return;
  const current = generation;
  loadingMore.value = true;
  try {
    const page = await api<Activity>(
      "/assistant/activity?before=" + encodeURIComponent(activity.value.next),
    );
    if (current !== generation) return;
    const known = new Set(activity.value.items.map((item) => item.id));
    activity.value.items.push(
      ...page.items.filter((item) => !known.has(item.id)),
    );
    activity.value.next = page.next;
  } catch (e) {
    if (current === generation) zelos.fail(e);
  } finally {
    if (current === generation) loadingMore.value = false;
  }
}
watch(
  () => [zelos.accountEpoch, zelos.authenticated],
  () => {
    generation++;
    source?.close();source=undefined;clearTimeout(refreshTimer);
    clearTimeout(timer);
    assistant.value = null;
    activity.value = {
      items: [],
      pending: [],
      activeCount: 0,
      wakeups: [],
      next: null,
    };
    loading.value = false;
    busy.value = false;
    loadingMore.value = false;
    error.value = "";
    activityOpen.value = false;
    if (zelos.authenticated) void refresh(true);
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  generation++;
  source?.close();clearTimeout(refreshTimer);
  clearTimeout(timer);
});
</script>

<template>
  <main class="cloud-assistant-page">
    <div v-if="!assistant" class="assistant-loading">
      <Icon name="Cloud" :size="32" />
      <h1>云端助手</h1>
      <p>
        {{
          error || (loading ? "正在打开我们的对话…" : "登录后继续与助手的对话")
        }}
      </p>
      <Button
        v-if="!loading"
        variant="outline"
        @click="zelos.authenticated ? refresh(true) : zelos.requestLogin()"
        >{{ zelos.authenticated ? "重试" : "登录" }}</Button
      >
    </div>
    <ConversationPage
      v-else
      :key="assistant.main_task_id"
      :task-id="assistant.main_task_id"
      assistant
      :assistant-paused="paused"
      :revision="assistant.task_updated"
    >
      <template #assistant-actions>
        <AssistantComputer/>
        <AssistantWorkPanel :key="assistant.id" :revision="workRevision" :paused="paused"/>
        <Popover v-model:open="activityOpen">
          <PopoverTrigger as-child
            ><button
              type="button"
              class="assistant-activity-trigger"
              :class="{ attention: requests.length }"
              aria-label="查看助手活动"
            >
              <Icon
                :name="requests.length ? 'MessageCircleQuestion' : 'Activity'"
                :size="16"
              /><span>{{
                requests.length ? `${requests.length} 项待处理` : "活动"
              }}</span
              ><small v-if="activity.activeCount">{{
                activity.activeCount
              }}</small>
            </button></PopoverTrigger
          >
          <PopoverContent align="end" class="assistant-activity-popover">
            <div class="assistant-activity-heading">
              <strong>助手活动</strong
              ><span>{{
                activity.activeCount
                  ? `${activity.activeCount} 项进行中`
                  : "进度与历史"
              }}</span>
            </div>
            <div class="assistant-activity-scroll">
              <section
                v-if="activity.wakeups.length"
                class="assistant-wakeups"
                aria-label="已安排的跟进"
              >
                <div
                  v-for="wake in activity.wakeups"
                  :key="wake.id"
                  class="assistant-activity-row"
                >
                  <Icon name="CalendarClock" :size="16" /><span
                    ><strong>{{ wake.reason }}</strong
                    ><small>{{ formatDate(wake.due_at) }}</small></span
                  ><button
                    :disabled="busy"
                    :aria-label="`取消跟进：${wake.reason}`"
                    title="取消跟进"
                    @click="control('cancel_wakeup', wake.id)"
                  >
                    <Icon name="X" :size="14" />
                  </button>
                </div>
              </section>
              <div
                v-for="work in activity.items"
                :key="work.id"
                class="assistant-activity-row"
              >
                <Icon
                  :name="
                    work.question
                      ? 'MessageCircleQuestion'
                      : work.status === 'running'
                        ? 'LoaderCircle'
                        : work.status === 'completed' ? 'CircleCheck'
                        : work.status === 'failed' ? 'CircleX'
                        : ['cancelled', 'interrupted'].includes(work.status) ? 'CirclePause'
                        : work.status === 'queued' ? 'Clock'
                        : work.status === 'blocked' ? 'CircleAlert'
                        : 'CirclePause'
                  "
                  :size="16"
                  :class="{
                    'animate-spin': work.status === 'running' && !work.question,
                  }"
                />
                <RouterLink
                  :to="'/task/' + work.id"
                  @click="activityOpen = false"
                  ><strong>{{ work.title }}</strong
                  ><small
                    >{{
                      work.stop_requested_at && work.status === 'running' ? '正在停止' : work.question ? "等待你的处理" : statusLabel(work.status)
                    }}
                    · {{ formatDate(work.created) }}</small
                  ></RouterLink
                >
                <button
                  v-if="['queued', 'running', 'waiting'].includes(work.status)"
                  :disabled="busy || !!work.stop_requested_at"
                  :aria-label="`停止任务：${work.title}`"
                  title="停止这项任务"
                  @click="control('stop_task', work.id)"
                >
                  <Icon name="Square" :size="12" />
                </button>
              </div>
              <p
                v-if="!activity.items.length && !activity.wakeups.length"
                class="assistant-activity-empty"
              >
                安排的工作和跟进会显示在这里。
              </p>
              <button
                v-if="activity.next"
                class="assistant-more"
                :disabled="loadingMore"
                @click="more"
              >
                {{ loadingMore ? "正在加载…" : "更早的活动" }}
              </button>
            </div>
            <div class="assistant-activity-footer">
              <span>{{
                paused ? "已暂停接收后台事件" : "停止当前回答不会停止后台工作"
              }}</span
              ><button
                :disabled="busy"
                @click="control(paused ? 'resume' : 'pause')"
              >
                <Icon :name="paused ? 'Play' : 'Pause'" :size="13" />{{
                  paused ? "恢复助手" : "暂停全部"
                }}
              </button>
            </div>
          </PopoverContent>
        </Popover>
      </template>
      <template #assistant-requests>
        <p v-if="error" class="assistant-connection-error" role="status">
          <Icon name="WifiOff" :size="14" />{{ error
          }}<button @click="refresh()">重试</button>
        </p>
        <div v-if="paused" class="assistant-paused" role="status">
          <Icon name="Pause" :size="18" /><span
            ><strong>{{
              assistant.state === "disabled" ? "助手授权已撤销" : "助手已暂停"
            }}</strong
            ><small
              >恢复后可继续对话；已停止的任务由你选择是否继续。</small
            ></span
          ><Button
            size="sm"
            variant="outline"
            :disabled="busy"
            @click="control('resume')"
            >恢复助手</Button
          >
        </div>
        <section
          v-for="work in requests"
          :key="work.id"
          class="assistant-pending-work"
          :aria-label="work.title"
        >
          <RouterLink :to="'/task/' + work.id"
            ><Icon name="Workflow" :size="14" /><span>{{ work.title }}</span
            ><Icon name="ArrowUpRight" :size="13"
          /></RouterLink>
          <AgentQuestion
            v-if="work.question"
            :task-id="work.id"
            :question="work.question"
            :read-only="paused"
            @answered="refresh()"
          />
        </section>
      </template>
    </ConversationPage>
  </main>
</template>

<style scoped>
.cloud-assistant-page {
  height: 100%;
  min-height: 0;
  overflow: hidden;
}
.assistant-loading {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
  color: var(--wb-secondary);
}
.assistant-loading h1 {
  font-size: 23px;
  font-weight: 550;
  color: var(--wb-text);
}
.assistant-loading p {
  font-size: 13px;
  max-width: 420px;
  text-align: center;
}
.assistant-activity-trigger {
  display: flex;
  align-items: center;
  gap: 6px;
  border-radius: 7px;
  padding: 6px 8px;
  color: var(--wb-secondary);
  font-size: 12px;
  white-space: nowrap;
}
.assistant-activity-trigger:hover {
  background: var(--wb-hover);
}
.assistant-activity-trigger small {
  font-size: 10px;
  border-radius: 5px;
  padding: 1px 5px;
  background: var(--wb-selected);
}
.assistant-activity-trigger.attention {
  color: var(--wb-brand);
}
.assistant-activity-popover {
  width: min(370px, calc(100vw - 32px));
  padding: 0;
  overflow: hidden;
}
.assistant-activity-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 15px 16px 12px;
  border-bottom: 1px solid var(--wb-line);
}
.assistant-activity-heading strong {
  font-size: 13px;
  font-weight: 550;
}
.assistant-activity-heading > span {
  font-size: 11px;
  color: var(--wb-tertiary);
}
.assistant-activity-scroll {
  max-height: min(460px, 60dvh);
  overflow: auto;
  overscroll-behavior: contain;
  padding: 4px 8px;
}
.assistant-activity-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 8px;
  border-radius: 7px;
}
.assistant-activity-row:hover {
  background: var(--wb-hover);
}
.assistant-activity-row > svg {
  flex-shrink: 0;
  color: var(--wb-tertiary);
}
.assistant-activity-row > a,
.assistant-activity-row > span {
  flex: 1;
  min-width: 0;
}
.assistant-activity-row strong {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 500;
}
.assistant-activity-row small {
  display: block;
  margin-top: 4px;
  font-size: 10px;
  color: var(--wb-tertiary);
}
.assistant-activity-row > button {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: 5px;
  color: var(--wb-tertiary);
}
.assistant-activity-row > button:hover {
  color: var(--wb-text);
  background: var(--wb-selected);
}
.assistant-wakeups {
  border-bottom: 1px solid var(--wb-line);
}
.assistant-activity-empty {
  padding: 32px 12px;
  text-align: center;
  font-size: 12px;
  color: var(--wb-tertiary);
}
.assistant-more {
  width: 100%;
  padding: 12px;
  font-size: 11px;
  color: var(--wb-secondary);
}
.assistant-activity-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 16px;
  border-top: 1px solid var(--wb-line);
}
.assistant-activity-footer > span {
  font-size: 10px;
  color: var(--wb-tertiary);
}
.assistant-activity-footer button {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  white-space: nowrap;
}
.assistant-paused {
  display: flex;
  align-items: center;
  gap: 12px;
  border: 1px solid var(--wb-line);
  border-radius: 12px;
  padding: 16px;
  margin: 16px 0;
}
.assistant-paused > span {
  flex: 1;
  min-width: 0;
}
.assistant-paused strong {
  display: block;
  font-size: 13px;
  font-weight: 550;
}
.assistant-paused small {
  display: block;
  font-size: 11px;
  color: var(--wb-tertiary);
  margin-top: 5px;
  line-height: 1.7;
}
.assistant-pending-work {
  margin-top: 18px;
}
.assistant-pending-work > a {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  color: var(--wb-secondary);
}
.assistant-pending-work > a span {
  max-width: 450px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.assistant-connection-error {
  display: flex;
  gap: 8px;
  align-items: center;
  font-size: 11px;
  color: var(--wb-tertiary);
  padding: 12px 0;
}
.assistant-connection-error button {
  text-decoration: underline;
}
button:focus-visible {
  outline: 2px solid var(--wb-brand);
  outline-offset: 2px;
}
button:disabled {
  opacity: 0.5;
  cursor: wait;
}
</style>
<style>
/* The popover is teleported; its root does not inherit this page's scope. */
.assistant-activity-popover[data-slot="popover-content"] {
  width: min(370px, calc(100vw - 32px));
  padding: 0;
  gap: 0;
  overflow: hidden;
}
</style>
