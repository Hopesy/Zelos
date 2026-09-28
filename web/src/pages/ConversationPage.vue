<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount, nextTick } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useMediaQuery } from "@vueuse/core";
import { useZelos, type Task, type StoredFile } from "@/stores/zelos";
import { api, post, remove, statusLabel } from "@/lib/api";
import Composer from "@/components/Composer.vue";
import MarkdownText from "@/components/MarkdownText.vue";
import ArtifactPanel from "@/components/artifacts/ArtifactPanel.vue";
import ArtifactCards from "@/components/artifacts/ArtifactCards.vue";
import ArtifactShareDialog from "@/components/artifacts/ArtifactShareDialog.vue";
import { useArtifacts } from "@/stores/artifacts";
import { latestArtifacts } from "@/lib/artifact-state";
import TaskJobs from "@/components/TaskJobs.vue";
import MemorySuggestions from "@/components/MemorySuggestions.vue";
import AgentProgress from "@/components/AgentProgress.vue";
import WorkspacePreview from "@/components/WorkspacePreview.vue";
import ConversationBranches from "@/components/ConversationBranches.vue";
import ConversationMessage from "@/components/ConversationMessage.vue";
import AgentQuestion from "@/components/AgentQuestion.vue";
import type { ExecutionState, AgentToolView, DocumentReviewView } from "@/lib/agent-types";
type TaskEvent = { id: string; type: string; data: any };
type Detail = Task & {
  messages: { id: string; role: string; content: string }[];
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
const scroll = ref<HTMLElement | null>(null),
  deleteOpen = ref(false);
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
  steeringMode = ref<"steer" | "followUp">("steer"),
  steeringBusy = ref(false),
  resumeOpen = ref(false);
let steeringKey = crypto.randomUUID(),
  resumeKey = crypto.randomUUID();
const toolLabels: Record<string, string> = {
  read: "读取本机文件", write: "写入本机文件", edit: "编辑本机文件", ls: "列出本机目录", find: "查找本机文件", grep: "搜索本机内容", bash: "运行本机 Bash", powershell: "运行本机 PowerShell", publish_file: "登记本机成果",
  ask_user: "等待补充信息",
  render_artifact: "渲染检查成果",
  inspect_preview: "检查项目预览",
  update_plan: "安排执行步骤",
  finish_task: "检查交付结果",
  suggest_memory: "提出记忆建议",
  search_web: "搜索网络",
  read_webpage: "读取网页",
  create_pdf: "生成 PDF",
  ocr_file: "识别扫描文字",
  run_code: "隔离执行代码",
  browse_url: "浏览公开网页",
  convert_document: "转换文档",
  create_media: "启动媒体生成",
  get_media_job: "查询生成进度",
  read_file: "读取文件",
  view_image: "查看图片",
  workspace_exec: "运行工作空间命令",
  install_dependencies: "安装项目依赖",
  import_repository: "导入公开代码仓库",
  start_preview: "启动项目预览",
  write_file: "生成文件",
  present_files: "展示成果",
  list_files: "查看工作空间",
  search_file: "检索文件内容",
  create_document: "生成 Word 文档",
  create_spreadsheet: "生成 Excel 表格",
  create_presentation: "生成 PowerPoint",
};
let source: EventSource | undefined,
  generation = 0;
let lastEventId = 0n;
const running = computed(
  () => !!task.value && ["queued", "running"].includes(task.value.status),
);
const selectedRun = ref("");
const lastUserIndex = computed(
  () =>
    task.value?.messages.reduce(
      (last, message, index) => (message.role === "user" ? index : last),
      -1,
    ) ?? -1,
);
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
    if (!current.totalPages && current.passed !== false) continue;
    if (previous && previous.sha256 === current.sha256 && current.passed && previous.passed) {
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
const tools = computed(() => {
  const records = new Map<string, AgentToolView>();
  for (const event of task.value?.events || []) {
    const data = event.data;
    if (
      displayedState.value?.runId &&
      data.runId !== displayedState.value.runId
    )
      continue;
    const key = `${data.runId || ""}:${data.id}`;
    if (
      event.type === "tool_start" &&
      !["update_plan", "finish_task"].includes(data.name)
    )
      records.set(key, {
        ...data,
        id: String(event.id),
        label: toolLabels[data.name] || data.name,
        changes: [],
      });
    const record = records.get(key);
    if (!record) continue;
    if (event.type === "tool_end") record.done = data;
    if (event.type === "tool_update") record.progress = data.output;
    if (event.type === "file_change") record.changes!.push(data.change);
  }
  const values = [...records.values()];
  const question = displayedState.value?.question;
  if (
    displayedState.value?.outcome === "waiting" &&
    question?.kind === "permission"
  ) {
    const pendingTool = [...values]
      .reverse()
      .find((record) => record.name === question.tool);
    if (pendingTool) pendingTool.awaitingApproval = true;
  }
  return values;
});
function closeStream() {
  source?.close();
  source = undefined;
}
async function load() {
  const current = ++generation;
  closeStream();
  task.value = null;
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
    if (scroll.value) scroll.value.scrollTop = scroll.value.scrollHeight;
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
    const nearBottom =
      !scroll.value ||
      scroll.value.scrollHeight -
        scroll.value.scrollTop -
        scroll.value.clientHeight <
        140;
    if (value.type !== "delta") task.value.events.push(value);
    artifacts.event(task.value.id, value);
    if (value.type === "execution") task.value.agent_state = value.data;
    if (value.type === "response_reset") liveText.value = "";
    if (value.type === "delta") liveText.value += value.data.text;
    if (value.type === "assistant") {
      task.value.messages.push({
        id: value.data.messageId || `event-${value.id}`,
        role: "assistant",
        content: value.data.text,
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
    if (nearBottom && scroll.value) {
      if (["delta", "assistant", "state"].includes(value.type))
        scroll.value.scrollTop = scroll.value.scrollHeight;
      else if (running.value) {
        const card = scroll.value.querySelector(".agent-activity");
        if (card)
          scroll.value.scrollTop = Math.max(
            scroll.value.scrollTop,
            scroll.value.scrollTop +
              card.getBoundingClientRect().bottom -
              scroll.value.getBoundingClientRect().bottom +
              16,
          );
      }
    }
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
  steeringBusy.value = true;
  try {
    await post(`/tasks/${task.value.id}/steer`, {
      prompt: steering.value,
      mode: steeringMode.value,
      idempotencyKey: steeringKey,
    });
    task.value.messages.push({
      id: steeringKey,
      role: "user",
      content: steering.value,
    });
    steering.value = "";
    steeringKey = crypto.randomUUID();
    zelos.notify(
      steeringMode.value === "steer"
        ? "补充要求已排入当前任务"
        : "已排入后续处理",
    );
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
          :running="running"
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
          :disabled="task?.readOnly"
          @click="deleteOpen = true"
        >
          <Icon name="Trash2" />
        </button>
      </header>
      <div ref="scroll" class="conversation-scroll">
        <div class="conversation-content">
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
              v-for="(message, index) in task.messages"
              :key="message.id"
            >
              <ConversationMessage
                :message="message"
                :disabled="running || pending || task.readOnly"
                :disabled-reason="
                  task.readOnly
                    ? '共享对话只允许查看和复制'
                    : running
                      ? '等待当前回答完成或停止后操作'
                      : '正在提交，请稍候'
                "
                :busy="replayingMessage === message.id"
                @replay="replayMessage"
              />
              <AgentProgress
                v-if="index === lastUserIndex"
                :key="task.id"
                :state="displayedState"
                :running="displayedRunning"
                :queued="task.status === 'queued' && displayedRunning"
                :tools="tools"
                :skill-resources="skillResources"
                :document-reviews="documentReviews"
                @open-file="openReviewFile"
                :runs="runs"
                :selected-run="selectedRun"
                @select-run="selectedRun = $event"
              />
            </template>
            <div
              v-if="liveText"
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
            <AgentProgress
              v-if="lastUserIndex < 0"
              :state="displayedState"
              :running="displayedRunning"
              :queued="task.status === 'queued' && displayedRunning"
              :tools="tools"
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
              :read-only="task.readOnly"
              @answered="load"
            />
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
                v-if="!running && !task.readOnly"
                variant="outline"
                @click="resumeOpen = true"
                >继续执行</Button
              >
            </div>
            <p v-if="reconnecting && running" class="muted">
              连接恢复中，任务仍在服务端继续执行…
            </p>
          </template>
        </div>
      </div>
      <div
        v-if="task && !task.readOnly && task.status !== 'waiting'"
        class="bottom-composer"
      >
        <form v-if="running" class="agent-steering" @submit.prevent="steer">
          <textarea
            v-model="steering"
            aria-label="补充执行要求"
            placeholder="任务还在进行，可以补充要求…"
            maxlength="8000"
            rows="2"
            :disabled="steeringBusy"
          />
          <div>
            <select v-model="steeringMode" aria-label="补充指令时机">
              <option value="steer">当前步骤后处理</option>
              <option value="followUp">本轮结束后处理</option></select
            ><button type="button" class="steering-stop" @click="cancel">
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
        <Composer
          v-else
          ref="composer"
          compact
          embedded
          :project-id="task.project_id"
          :workspace-id="task.workspace_id"
          :permission-mode="task.permission_mode"
          :disabled="running || pending"
          placeholder="继续提问或补充要求…"
          @submit="send"
        />
        <p class="ai-disclaimer">内容由 AI 生成，请仔细甄别</p>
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
      ><Button :disabled="pending" @click="resume">继续执行</Button>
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
  gap: 10px;
  margin-top: 6px;
}
.agent-steering select {
  background: transparent;
  color: var(--wb-tertiary);
  border: 0;
  font-size: 11px;
  max-width: 50%;
  margin-right: auto;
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
