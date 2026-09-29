<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount, nextTick } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useMediaQuery } from "@vueuse/core";
import { useZelos, type Task, type StoredFile } from "@/stores/zelos";
import { api, post, remove, statusLabel } from "@/lib/api";
import { workspaceState } from "@/lib/workspaces";
import { useConversationScroll } from "@/lib/conversation-scroll";
import Composer from "@/components/Composer.vue";
import ComposerFooter from "@/components/composer/ComposerFooter.vue";
import MarkdownText from "@/components/MarkdownText.vue";
import ArtifactPanel from "@/components/artifacts/ArtifactPanel.vue";
import ArtifactCards from "@/components/artifacts/ArtifactCards.vue";
import ArtifactShareDialog from "@/components/artifacts/ArtifactShareDialog.vue";
import { useArtifacts } from "@/stores/artifacts";
import { latestArtifacts } from "@/lib/artifact-state";
import TaskJobs from "@/components/TaskJobs.vue";
import MemorySuggestions from "@/components/MemorySuggestions.vue";
import AgentRunDetails from "@/components/AgentRunDetails.vue";
import ToolExecutionRow from "@/components/ToolExecutionRow.vue";
import { agentTools } from "@/lib/agent-tools";
import WorkspacePreview from "@/components/WorkspacePreview.vue";
import ConversationBranches from "@/components/ConversationBranches.vue";
import ConversationMessage from "@/components/ConversationMessage.vue";
import AgentQuestion from "@/components/AgentQuestion.vue";
import AgentReceiptReview from "@/components/AgentReceiptReview.vue";
import AgentInputQueue from "@/components/AgentInputQueue.vue";
import AgentContextPanel from '@/components/AgentContextPanel.vue';
import { conversationTimeline, messageFrames } from '@/lib/message-frames';
import type { ExecutionState, DocumentReviewView } from "@/lib/agent-types";
type TaskEvent = { id: string; type: string; data: any };
type Detail = Task & {
  messages: { id: string; role: string; content: string; created?: string }[];
  events: TaskEvent[];
  files: StoredFile[];
};
const route = useRoute(),
  router = useRouter(),
  zelos = useZelos();
const task = ref<Detail | null>(null),
  error = ref(""),
  pending = ref(false),
  liveText = ref(""),
  reconnecting = ref(false);
const replayingMessage = ref("");
const contextBusy = ref(false);
const currentWorkspace = computed(() => zelos.workspaces.find(value => value.id === task.value?.workspace_id) || task.value?.workspace);
const workspaceLabel = computed(() => currentWorkspace.value?.name || (task.value?.workspace_id ? '工作空间不可用' : '历史任务空间'));
const inactiveWorkspace = computed(() => {
  const space = currentWorkspace.value;
  return space && (space.archived_at || space.deleted_at) ? space : null;
});
const scroll = ref<HTMLElement | null>(null),
  deleteOpen = ref(false);
const scrollContent = ref<HTMLElement | null>(null);
const scrolling = useConversationScroll(scroll, scrollContent);
const showJump = scrolling.showJump;
const artifacts = useArtifacts(),
  artifactPanel = ref<InstanceType<typeof ArtifactPanel> | null>(null),
  shareFile = ref<StoredFile | null>(null),
  composer = ref<InstanceType<typeof Composer> | null>(null),
  pendingAttachments = ref<StoredFile[]>([]);
const artifactState = computed(() =>
  artifacts.session(String(route.params.id)),
);
const narrowArtifactLayout = useMediaQuery("(max-width: 900px)");
const artifactOverlay = computed(
  () =>
    artifactState.value.open &&
    (artifactState.value.fullscreen || narrowArtifactLayout.value),
);
const deliveredFiles = computed(() =>
  latestArtifacts(artifactState.value.files),
);
function jobFiles(files: StoredFile[]) {
  if (!task.value) return;
  const newFiles = files.filter(
    (file) => !task.value!.files.some((f) => f.id === file.id),
  );
  for (const file of files) {
    if (!task.value.files.some((f) => f.id === file.id))
      task.value.files.push(file);
    artifacts.event(task.value.id, {
      id: "job-file:" + file.id,
      type: "artifact",
      data: file,
    });
  }
  if (newFiles.length)
    artifacts.event(task.value.id, {
      id: "job-present:" + newFiles.map((f) => f.id).join(","),
      type: "artifact_present",
      data: {
        fileIds: newFiles.map((f) => f.id),
        runId: "job:" + newFiles[0]!.id,
      },
    });
}
function attach(file: StoredFile) {
  if (task.value?.readOnly) return;
  if (!zelos.files.some((f) => f.id === file.id)) zelos.files.unshift(file);
  if (composer.value) composer.value.attach(file.id);
  else if (!pendingAttachments.value.some((f) => f.id === file.id))
    pendingAttachments.value.push(file);
  zelos.notify("已添加到对话框");
}
watch(
  () => route.params.id,
  () => {
    pendingAttachments.value = [];
  },
);
watch(composer, (value) => {
  if (value) {
    pendingAttachments.value.forEach((f) => value.attach(f.id));
    pendingAttachments.value = [];
  }
});
const pageUrl = () => window.location.href;
const steering = ref(""),
  steeringBusy = ref(false),
  resumeOpen = ref(false);
let steeringKey = crypto.randomUUID(),
  resumeKey = crypto.randomUUID();
let source: EventSource | undefined,
  generation = 0;
let lastEventId = 0n;
const running = computed(
  () => !!task.value && ["queued", "running"].includes(task.value.status),
);
const inputStatus = computed(() => {
  const entries = new Map<string, { messageId?: string; status: string }>();
  for (const event of task.value?.events || []) {
    const key = event.data?.key;
    if (event.type === 'agent_input') entries.set(key, { messageId: event.data.messageId, status: '等待投递确认' });
    if (event.type === 'input_updated' && entries.has(key)) entries.get(key)!.status = '已修改，等待投递确认';
    if (event.type === 'input_delivered' && entries.has(key)) entries.get(key)!.status = '已交付';
    if (event.type === 'input_cancelled' && entries.has(key)) entries.get(key)!.status = '已撤回，不会继续投递';
  }
  const result = new Map<string,string>();
  for (const [key, value] of entries) { result.set(key, value.status); if (value.messageId) result.set(value.messageId, value.status); }
  return result;
});
const selectedRun = ref("");
const timeline = computed(() => conversationTimeline(task.value?.messages || [], task.value?.events || [], tools.value));
const hasCurrentFrames = computed(() => [...messageFrames(task.value?.events || []).values()].some(frame => frame.runId === task.value?.agent_state?.runId));
const runs = computed(() => {
  const history = new Map<string, ExecutionState>();
  for (const event of task.value?.events || [])
    if (event.type === "execution" && event.data.runId)
      history.set(event.data.runId, event.data);
  if (task.value?.agent_state?.runId)
    history.set(task.value.agent_state.runId, task.value.agent_state);
  return [...history.values()];
});
const displayedState = computed(() =>
  selectedRun.value
    ? runs.value.find((r) => r.runId === selectedRun.value) ||
      task.value?.agent_state
    : task.value?.agent_state,
);
const displayedRunning = computed(
  () =>
    running.value &&
    (!selectedRun.value ||
      selectedRun.value === task.value?.agent_state?.runId),
);
const skillResources = computed(() =>
  task.value?.events.find(event => event.type === "skills_ready" && event.data.runId === displayedState.value?.runId)?.data.skills || [],
);
const documentReviews = computed(() => {
  const reviews = new Map<string, DocumentReviewView>();
  for (const event of task.value?.events || []) {
    if (event.type !== 'artifact_review' || event.data.runId !== displayedState.value?.runId) continue;
    const current = event.data as DocumentReviewView, previous = reviews.get(current.source);
    if (!current.totalPages && !current.viewports?.length && current.passed !== false) continue;
    if (previous && current.totalPages && previous.sha256 === current.sha256 && current.passed && previous.passed) {
      const pages = new Map(previous.renderedPages?.map((page, i) => [page, previous.files?.[i]]));
      current.renderedPages?.forEach((page, i) => pages.set(page, current.files?.[i]));
      reviews.set(current.source, { ...current, renderedPages: [...pages.keys()], files: [...pages.values()].filter((file): file is { id: string; name: string } => !!file) });
    } else reviews.set(current.source, { ...current });
  }
  return [...reviews.values()];
});
function openReviewFile(id: string) {
  const file = task.value?.files.find(file => file.id === id);
  if (task.value && file) artifacts.open(task.value.id, file);
}
const tools = computed(() => agentTools(task.value?.events || [], task.value?.agent_state ? [task.value.agent_state] : []));
function closeStream() {
  source?.close();
  source = undefined;
}
async function load() {
  const current = ++generation;
  scrolling.reset();
  closeStream();
  task.value = null;
  contextBusy.value = false;
  selectedRun.value = "";
  shareFile.value = null;
  error.value = "";
  liveText.value = "";
  if (!zelos.authenticated) {
    if (zelos.ready) error.value = "请登录后查看任务";
    return;
  }
  try {
    const detail = await api<Detail>(`/tasks/${String(route.params.id)}`);
    if (current !== generation) return;
    task.value = detail;
    artifacts.hydrate(
      detail.id,
      detail.files,
      detail.events,
      detail.agent_state?.runId,
    );
    lastEventId = BigInt(detail.events.at(-1)?.id || "0");
    zelos.upsertTask(detail);
    // Completed assistant messages already have their authoritative text persisted.
    const lastAssistant = detail.events.reduce(
      (index, e, i) => (e.type === "assistant" ? i : index),
      -1,
    );
    const lastQueue = detail.events.reduce(
      (index, e, i) =>
        (e.type === "state" && e.data.status === "queued") ||
        e.type === "response_reset"
          ? i
          : index,
      -1,
    );
    liveText.value = detail.events
      .slice(Math.max(lastAssistant, lastQueue) + 1)
      .filter((e) => e.type === "delta")
      .map((e) => e.data.text)
      .join("");
    if (running.value) connect(detail.events.at(-1)?.id || "0", current);
    await nextTick();
    scrolling.jumpToBottom();
  } catch (e) {
    if (current === generation) error.value = (e as Error).message;
  }
}
async function refreshInputs() {
  // Running conversations receive queue changes over SSE. For stopped tasks,
  // refresh in place so a queue edit cannot unmount the composer and erase a draft.
  if (!task.value || running.value) return;
  const id = task.value.id, current = generation;
  try {
    const detail = await api<Detail>(`/tasks/${id}`);
    if (current !== generation || task.value?.id !== id || running.value) return;
    if (BigInt(detail.events.at(-1)?.id || '0') < lastEventId) return;
    task.value.messages = detail.messages;
    task.value.events = detail.events;
    task.value.agent_state = detail.agent_state;
  } catch (e) {
    if (current === generation) error.value = (e as Error).message;
  }
}
function connect(after: string, current = generation) {
  closeStream();
  source = new EventSource(
    `/api/tasks/${task.value!.id}/events?after=${after}`,
  );
  source.onopen = () => {
    reconnecting.value = false;
  };
  source.onerror = () => {
    reconnecting.value = true;
  };
  source.addEventListener("task", async (event: MessageEvent) => {
    if (!task.value || current !== generation) return;
    const value: TaskEvent = JSON.parse(event.data);
    if (BigInt(value.id) <= lastEventId) return;
    lastEventId = BigInt(value.id);
    if (value.type !== "delta") task.value.events.push(value);
    artifacts.event(task.value.id, value);
    if (value.type === "execution") task.value.agent_state = value.data;
    if (value.type === "response_reset") liveText.value = "";
    if (value.type === "delta") liveText.value += value.data.text;
    if (['agent_input','input_updated'].includes(value.type) && value.data.messageId) {
      const message = task.value.messages.find(item => item.id === value.data.messageId || item.id === value.data.key);
      if (message) { message.id = value.data.messageId; message.content = value.data.prompt; }
      else task.value.messages.push({ id: value.data.messageId, role: 'user', content: value.data.prompt, created: new Date().toISOString() });
    }
    if (value.type === "assistant") {
      task.value.messages.push({
        id: value.data.messageId || `event-${value.id}`,
        role: "assistant",
        content: value.data.text,
        created: new Date().toISOString(),
      });
      liveText.value = "";
    }
    if (value.type === "artifact") {
      if (!task.value.files.some((f) => f.id === value.data.id))
        task.value.files.push(value.data);
      if (!zelos.files.some((f) => f.id === value.data.id))
        zelos.files.unshift(value.data);
    }
    if (value.type === "state") {
      task.value.status = value.data.status;
      task.value.error = value.data.error;
      zelos.upsertTask(task.value);
      if (!running.value) {
        closeStream();
        reconnecting.value = false;
        // Replace transient steering/legacy event IDs with durable message IDs.
        const completedId = task.value.id;
        void api<Detail>(`/tasks/${completedId}`)
          .then((detail) => {
            if (current === generation && task.value?.id === completedId)
              task.value.messages = detail.messages;
          })
          .catch(() => {});
      }
    }
    await nextTick();
    scrolling.follow();
  });
}
async function send(
  prompt: string,
  fileIds: string[] = [],
  done: (success: boolean) => void = () => {},
  options?: { permissionMode: import("@/stores/zelos").PermissionMode },
) {
  if (!task.value || pending.value) {
    done(false);
    return;
  }
  pending.value = true;
  let accepted = false;
  try {
    await post(`/tasks/${task.value.id}/messages`, {
      prompt,
      fileIds,
      ...options,
    });
    accepted = true;
    await load();
  } catch (e) {
    zelos.fail(e);
  } finally {
    pending.value = false;
    done(accepted);
  }
}
async function cancel() {
  if (!task.value) return;
  try {
    await post(`/tasks/${task.value.id}/cancel`);
    await load();
  } catch (e) {
    zelos.fail(e);
  }
}
async function steer() {
  if (!task.value || !steering.value.trim() || steeringBusy.value) return;
  const id = task.value.id, current = generation;
  steeringBusy.value = true;
  try {
    await post(`/tasks/${task.value.id}/steer`, {
      prompt: steering.value,
      mode: "steer",
      idempotencyKey: steeringKey,
    });
    if (current !== generation || task.value?.id !== id) return;
    const messageId = task.value.events.find(event => event.type === 'agent_input' && event.data.key === steeringKey)?.data.messageId || steeringKey;
    if (!task.value.messages.some(message => message.id === messageId)) task.value.messages.push({
      id: messageId,
      role: "user",
      content: steering.value,
      created: new Date().toISOString(),
    });
    steering.value = "";
    steeringKey = crypto.randomUUID();
    zelos.notify("补充要求已发送，等待处理");
  } catch (e) {
    zelos.fail(e);
  } finally {
    steeringBusy.value = false;
  }
}
async function resume() {
  if (!task.value || pending.value) return;
  pending.value = true;
  try {
    await post(`/tasks/${task.value.id}/resume`, { idempotencyKey: resumeKey });
    resumeKey = crypto.randomUUID();
    resumeOpen.value = false;
    await load();
  } catch (e) {
    zelos.fail(e);
  } finally {
    pending.value = false;
  }
}
async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    zelos.notify("已复制");
  } catch {
    zelos.notify("复制失败，请手动选择文本");
  }
}
async function replayMessage(
  value: {
    messageId: string;
    action: "edit" | "regenerate";
    prompt?: string;
    idempotencyKey: string;
  },
  done: (error?: string) => void,
) {
  if (!task.value || pending.value || running.value || task.value.readOnly)
    return;
  const sourceId = task.value.id;
  const current = generation;
  pending.value = true;
  replayingMessage.value = value.messageId;
  try {
    const branch = await post<Task>(
      `/tasks/${sourceId}/conversation/messages/${value.messageId}/replay`,
      value,
    );
    zelos.upsertTask(branch);
    done();
    zelos.notify(
      value.action === "edit"
        ? "已保存修改并开始回答，原对话已保留"
        : "已开始重新生成，原对话已保留",
    );
    if (current === generation) await router.push(`/task/${branch.id}`);
  } catch (e) {
    done((e as Error).message);
  } finally {
    pending.value = false;
    replayingMessage.value = "";
  }
}
async function deleteTask() {
  if (!task.value) return;
  try {
    await remove(`/tasks/${task.value.id}`);
    zelos.tasks = zelos.tasks.filter((t) => t.id !== task.value!.id);
    await router.push("/");
  } catch (e) {
    zelos.fail(e);
  }
}
watch(
  [() => route.params.id, () => zelos.authenticated, () => zelos.ready],
  load,
  { immediate: true },
);
onBeforeUnmount(() => {
  generation++;
  closeStream();
});
</script>
<template>
  <div
    class="conversation-workbench"
    :class="{ 'has-artifacts': artifactState.open }"
  >
    <section
      class="conversation-page"
      :inert="artifactOverlay"
      :aria-hidden="artifactOverlay"
    >
      <header class="page-topbar">
        <Icon name="MessageCirclePlus" /><b>{{ task?.title || "任务对话" }}</b
        ><span v-if="task" class="task-status" :data-status="task.status">{{
          statusLabel(task.status)
        }}</span>
        <span v-if="task" class="task-workspace-label" :title="`${workspaceLabel} · ${currentWorkspace?.execution_target === 'desktop' ? '本机目录' : '云端工作空间'}`"><Icon :name="currentWorkspace?.execution_target === 'desktop' ? 'Monitor' : 'Cloud'" :size="13" /><span>{{ workspaceLabel }}</span><small v-if="currentWorkspace?.execution_target === 'desktop' && currentWorkspace.online === false">离线</small></span>
        <div class="flex-1" />
        <button
          class="icon-button"
          title="成果面板 Ctrl+Shift+B"
          aria-label="打开成果面板"
          @click="artifactPanel?.overview('overview')"
        >
          <Icon name="PanelRight" :size="18" />
        </button>
        <ConversationBranches
          v-if="task"
          :task-id="task.id"
          :read-only="task.readOnly"
          :running="running || contextBusy"
        />
        <button
          class="icon-button"
          aria-label="复制任务链接"
          @click="copy(pageUrl())"
        >
          <Icon name="Share2" />
        </button>
        <button
          v-if="task && !running"
          class="icon-button"
          aria-label="删除任务"
          :disabled="task?.readOnly || contextBusy"
          @click="deleteOpen = true"
        >
          <Icon name="Trash2" />
        </button>
      </header>
      <div ref="scroll" class="conversation-scroll" tabindex="0" aria-label="对话内容" @scroll.passive="scrolling.onScroll" @wheel.passive="scrolling.onWheel" @keydown="scrolling.onKeydown">
        <div ref="scrollContent" class="conversation-content">
          <div v-if="error" class="inline-error" role="alert">
            {{ error
            }}<Button
              variant="outline"
              @click="zelos.authenticated ? load() : zelos.requestLogin()"
              >{{ zelos.authenticated ? "重试" : "登录" }}</Button
            >
          </div>
          <p v-else-if="!task" class="muted">正在加载任务…</p>
          <template v-if="task">
            <template
              v-for="{message,frame,persisted,tool} in timeline"
              :key="message.id"
            >
              <ToolExecutionRow
                v-if="tool"
                class="legacy-tool-call"
                :tool="tool"
                :running="running && tool.runId === task.agent_state?.runId"
              />
              <ConversationMessage
                v-else
                :tools="tools"
                :message="message"
                :frame="frame"
                :running="running && frame?.runId === task.agent_state?.runId"
                :input-status="inputStatus.get(message.id)"
                :disabled="!persisted || running || contextBusy || pending || task.readOnly || (!!inputStatus.get(message.id) && inputStatus.get(message.id) !== '已交付')"
                :disabled-reason="
                  task.readOnly
                    ? '共享对话只允许查看和复制'
                    : contextBusy
                      ? '请等待上下文压缩完成或取消后操作'
                    : inputStatus.get(message.id)?.includes('撤回')
                      ? '这条补充要求已撤回，可以在输入框中重新提交'
                    : inputStatus.get(message.id)?.includes('等待')
                      ? '请在补充要求队列中编辑或撤回'
                    : !persisted
                      ? '执行过程中的消息不支持重新生成'
                    : running
                      ? '等待当前回答完成或停止后操作'
                      : '正在提交，请稍候'
                "
                :busy="replayingMessage === message.id"
                @replay="replayMessage"
              />
            </template>
            <div
              v-if="liveText && !hasCurrentFrames"
              :class="['assistant-message', { 'is-streaming': running }]"
              :aria-busy="running"
            >
              <div class="message-author">
                <BrandMark :size="23" />Zelos<span class="muted">{{
                  running ? "正在回复" : "部分回复"
                }}</span>
              </div>
              <MarkdownText :text="liveText" :streaming="running" />
            </div>
            <AgentRunDetails
              :key="task.id"
              :state="displayedState"
              :running="displayedRunning"
              :queued="task.status === 'queued' && displayedRunning"
              :skill-resources="skillResources"
              :document-reviews="documentReviews"
              @open-file="openReviewFile"
              :runs="runs"
              :selected-run="selectedRun"
              @select-run="selectedRun = $event"
            />
            <WorkspacePreview
              v-if="task.events.some((e) => e.type === 'workspace_preview')"
              :task-id="task.id"
              :read-only="task.readOnly"
              :revision="
                task.events.filter((e) => e.type === 'workspace_preview').length
              "
            />
            <AgentQuestion
              v-if="task.status === 'waiting' && task.agent_state?.question"
              :task-id="task.id"
              :question="task.agent_state.question"
              :read-only="task.readOnly || !!inactiveWorkspace || contextBusy"
              @answered="load"
            />
            <AgentReceiptReview
              :key="'receipts-' + task.id"
              :task-id="task.id"
              :running="running"
              :read-only="task.readOnly"
              :refresh-key="task.events.filter(e => e.type === 'tool_receipt').at(-1)?.id"
              @reviewed="load"
            />
            <AgentInputQueue :key="'inputs-' + task.id" :task-id="task.id" :read-only="task.readOnly" :refresh-key="task.events.filter(e => ['agent_input','input_updated','input_cancelled','input_delivered','agent_queue','state'].includes(e.type)).at(-1)?.id" @changed="refreshInputs" />
            <ArtifactCards
              :files="deliveredFiles"
              :changes="artifactState.changes.length"
              @open="artifacts.open(task.id, $event)"
              @share="shareFile = $event"
              @overview="artifactPanel?.overview('overview')"
              @changes="artifactPanel?.overview('changes')"
            />
            <TaskJobs
              :key="task.id + (zelos.user?.id || '')"
              :task-id="task.id"
              @files="jobFiles"
            />
            <MemorySuggestions
              v-if="!task.readOnly"
              :key="'memory-' + task.id"
              :task-id="task.id"
              :refresh-key="task.status"
            />
            <div v-if="task.error" class="inline-error" role="alert">
              {{ task.error
              }}<Button
                v-if="!running && !task.readOnly && !inactiveWorkspace && !contextBusy"
                variant="outline"
                @click="resumeOpen = true"
                >继续执行</Button
              >
            </div>
            <p v-if="inactiveWorkspace" class="inline-error">工作空间「{{ inactiveWorkspace.name }}」{{ workspaceState(inactiveWorkspace) }}，恢复后才能继续执行。<Button variant="outline" @click="router.push('/workspaces')">管理工作空间</Button></p>
            <p v-if="reconnecting && running" class="muted">
              连接恢复中，任务仍在服务端继续执行…
            </p>
          </template>
        </div>
      </div>
      <div class="conversation-scroll-actions">
        <Transition name="jump-bottom">
          <button v-if="showJump" class="jump-to-bottom" type="button" aria-label="滚动到底部" @click="scrolling.jumpToBottom">
            <Icon name="ArrowUp" :size="15" class="jump-arrow" />回到底部
          </button>
        </Transition>
      </div>
      <div
        v-if="task && !task.readOnly && task.status !== 'waiting'"
        class="bottom-composer"
      >
        <div v-if="running" class="composer compact embedded">
          <form class="agent-steering" @submit.prevent="steer">
            <textarea
              v-model="steering"
              aria-label="补充执行要求"
              placeholder="任务还在进行，可以补充要求…"
              maxlength="8000"
              rows="2"
              :disabled="steeringBusy"
            />
            <div>
              <div class="flex-1" />
              <AgentContextPanel :task-id="task.id" :context="task.agent_state?.context" :operation="task.agent_state?.contextOperation" :refresh-key="task.events.filter(e=>['agent_compaction','context_compaction','state'].includes(e.type)).at(-1)?.id" @busy="contextBusy=$event" @changed="refreshInputs" />
              <span class="running-model" :title="zelos.settings.model"><BrandMark :size="15" />{{ zelos.settings.model }}</span>
              <button type="button" class="steering-stop" @click="cancel">
                <Icon name="Square" :size="11" />停止</button
              ><Button
                type="submit"
                size="sm"
                :disabled="
                  !steering.trim() || steeringBusy || task.status === 'queued'
                "
                ><Icon name="ArrowUp" :size="14" />补充要求</Button
              >
            </div>
          </form>
          <ComposerFooter
            :workspace-id="task.workspace_id || ''"
            :workspace="currentWorkspace"
            :permission-mode="task.permission_mode || 'default'"
            locked
            disabled
          />
        </div>
        <Composer
          :task-id="task.id"
          v-else
          ref="composer"
          compact
          embedded
          :project-id="task.project_id"
          :workspace-id="task.workspace_id"
          :workspace="currentWorkspace"
          :permission-mode="task.permission_mode"
          :disabled="running || contextBusy || pending || !!inactiveWorkspace"
          placeholder="继续提问或补充要求…"
          @submit="send"
        >
          <template #before-model>
            <AgentContextPanel :task-id="task.id" :context="task.agent_state?.context" :operation="task.agent_state?.contextOperation" :refresh-key="task.events.filter(e=>['agent_compaction','context_compaction','state'].includes(e.type)).at(-1)?.id" @busy="contextBusy=$event" @changed="refreshInputs" />
          </template>
        </Composer>
        <p class="ai-disclaimer">内容由 AI 生成，请仔细甄别</p>
      </div>
      <div v-else-if="task" class="conversation-readonly-meta">
        <AgentContextPanel :task-id="task.id" :context="task.agent_state?.context" :operation="task.agent_state?.contextOperation" :read-only="task.readOnly" @busy="contextBusy=$event" @changed="refreshInputs" />
        <span class="running-model"><BrandMark :size="15" />{{ zelos.settings.model }}</span>
      </div>
    </section>
    <ArtifactPanel
      v-if="task"
      :key="task.id"
      ref="artifactPanel"
      :task-id="task.id"
      :read-only="task.readOnly"
      @share="shareFile = $event"
      @attach="attach"
    />
  </div>
  <ArtifactShareDialog :file="shareFile" @close="shareFile = null" />
  <Modal
    v-model:open="resumeOpen"
    title="从已有进度继续"
    description="保留会话、计划和成果，先检查已执行步骤再继续。本次使用当前预算并计入模型用量；已提交的后台作业不会自动重新生成。"
    ><div class="modal-actions">
      <Button variant="outline" @click="resumeOpen = false">取消</Button
      ><Button :disabled="pending || contextBusy" @click="resume">继续执行</Button>
    </div></Modal
  >
  <Modal
    v-model:open="deleteOpen"
    title="删除任务"
    description="删除这条对话和执行记录，已生成的文件会保留在成果中。"
    ><div class="modal-actions">
      <Button variant="outline" @click="deleteOpen = false">取消</Button
      ><Button @click="deleteTask">删除</Button>
    </div></Modal
  >
</template>
<style scoped>
.conversation-scroll-actions { position: relative; flex-shrink: 0; height: 0; z-index: 5; display: flex; justify-content: center; }
.jump-to-bottom { position: absolute; bottom: 10px; display: inline-flex; align-items: center; gap: 6px; padding: 7px 12px; border: 1px solid var(--wb-line); border-radius: 99px; background: var(--wb-surface); color: var(--wb-secondary); box-shadow: 0 3px 14px #0000000b; font-size: 11px; transition: color .15s, box-shadow .15s; }
.jump-to-bottom:hover { color: var(--wb-text); box-shadow: 0 4px 18px #00000014; }
.jump-to-bottom:focus-visible { outline: 2px solid var(--wb-brand); outline-offset: 3px; }
.jump-arrow { transform: rotate(180deg); }
.jump-bottom-enter-active,.jump-bottom-leave-active { transition: opacity .16s, transform .16s; }
.jump-bottom-enter-from,.jump-bottom-leave-to { opacity: 0; transform: translateY(5px); }
.running-model { display: inline-flex; align-items: center; gap: 5px; max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--wb-secondary); font-size: 11px; }
.conversation-readonly-meta { display: flex; justify-content: flex-end; align-items: center; gap: 10px; padding: 8px 24px 14px; }
@media(prefers-reduced-motion:reduce) { .jump-bottom-enter-active,.jump-bottom-leave-active { transition: none; } }
.task-workspace-label { display: inline-flex; align-items: center; gap: 5px; min-width: 0; flex-shrink: 1; max-width: 180px; color: var(--wb-tertiary); font-size: 11px; }
.task-workspace-label > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.task-workspace-label > svg, .task-workspace-label > small { flex-shrink: 0; }
.task-workspace-label > small { color: var(--destructive); font-size: 10px; }
@media (max-width: 700px) { .task-workspace-label { max-width: 100px; } }
.conversation-scroll {
  min-height: 0;
  padding-bottom: 20px;
}
.bottom-composer {
  position: relative;
  left: auto;
  bottom: auto;
  transform: none;
  align-self: center;
  flex-shrink: 0;
  margin: 8px 0 10px;
}
.agent-steering {
  border: 1px solid var(--wb-line);
  border-radius: 16px;
  background: var(--popover);
  padding: 12px 14px;
  box-shadow: 0 2px 12px #00000004;
}
.agent-steering textarea {
  resize: none;
  background: transparent;
  border: 0;
  outline: 0;
  width: 100%;
  font-size: 13px;
  line-height: 1.7;
  color: var(--wb-text);
}
.agent-steering > div {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 6px;
}
.steering-stop {
  display: flex;
  gap: 6px;
  align-items: center;
  font-size: 12px;
  color: var(--wb-secondary);
  padding: 6px;
}
.assistant-message {
  animation: message-in 0.28s ease-out;
}
.assistant-message.is-streaming::after {
  content: "";
  display: inline-block;
  width: 5px;
  height: 14px;
  margin-left: 3px;
  background: var(--wb-brand);
  border-radius: 2px;
  animation: reply-caret 1.2s ease-in-out infinite;
}
@keyframes message-in {
  from {
    opacity: 0;
    transform: translateY(5px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
@keyframes reply-caret {
  50% {
    opacity: 0.25;
  }
}
@media (prefers-reduced-motion: reduce) {
  .assistant-message,
  .assistant-message:after {
    animation: none !important;
  }
}
</style>
