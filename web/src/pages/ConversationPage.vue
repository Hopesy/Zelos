<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount, nextTick, markRaw } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useMediaQuery } from "@vueuse/core";
import { cloudWorkspace } from '@/config/brand';
import { useZelos, type Task, type StoredFile } from "@/stores/zelos";
import { api, post, statusLabel } from "@/lib/api";
import { isCoordinatingParent } from '@/lib/composer-action';
import { workspaceState } from "@/lib/workspaces";
import { useConversationScroll } from "@/lib/conversation-scroll";
import { useNoticeVisibility } from '@/lib/notification-visibility';
import Composer from "@/components/Composer.vue";
import CloudAssistantEntry from '@/components/CloudAssistantEntry.vue';
import MarkdownText from "@/components/MarkdownText.vue";
import ArtifactPanel from "@/components/artifacts/ArtifactPanel.vue";
import ArtifactCards from "@/components/artifacts/ArtifactCards.vue";
import WorkingFiles from '@/components/artifacts/WorkingFiles.vue';
import { replyFilesKey } from '@/lib/reply-files';
import ArtifactShareDialog from "@/components/artifacts/ArtifactShareDialog.vue";
import { useArtifacts } from "@/stores/artifacts";
import TaskJobs from "@/components/TaskJobs.vue";
import TaskActions from "@/components/TaskActions.vue";
import MemorySuggestions from "@/components/MemorySuggestions.vue";
import AgentRunDetails from "@/components/AgentRunDetails.vue";
import AgentRecoveryNotice from '@/components/AgentRecoveryNotice.vue';
import { agentTools } from "@/lib/agent-tools";
import ConversationBranches from "@/components/ConversationBranches.vue";
import ConversationMessage from "@/components/ConversationMessage.vue";
import ConversationLoading from "@/components/ConversationLoading.vue";
import AgentQuestion from "@/components/AgentQuestion.vue";
import { provide } from 'vue';
import { toolApprovalContext } from '@/lib/tool-approval';
import { previewRevision } from '@/lib/preview-revision';
import AgentReceiptReview from "@/components/AgentReceiptReview.vue";
import AgentInputQueue from "@/components/AgentInputQueue.vue";
import AgentExtensionNotices from '@/components/AgentExtensionNotices.vue';
import CodemodeRecovery from '@/components/CodemodeRecovery.vue';
import ExtensionWidgets from '@/components/ExtensionWidgets.vue';
import {extensionDisplayKey,extensionDisplay} from '@/lib/extension-presentation';
import AgentContextPanel from '@/components/AgentContextPanel.vue';
import { conversationTurns, messageFrames } from '@/lib/message-frames';
import { responseTimings } from '@/lib/response-timing';
import { responseExecutions } from '@/lib/response-execution';
import { responseArtifacts } from '@/lib/response-artifacts';
import { copyText } from '@/lib/clipboard';
import { inputAttachments } from '@/lib/input-attachments';
import { eventBatch } from '@/lib/event-batch';
type TaskEvent = { id: string; type: string; data: any; created?: string };
type Detail = Task & {
  branchDraft?: { text: string; files: StoredFile[] } | null;
  messages: { id: string; role: string; content: string; created?: string }[];
  events: TaskEvent[];
  files: StoredFile[];
};
const props = defineProps<{ taskId?: string; assistant?: boolean; assistantPaused?: boolean; revision?: string }>();
const route = useRoute(),
  router = useRouter(),
  zelos = useZelos();
const conversationId = computed(() => props.taskId || String(route.params.id || ""));
const task = ref<Detail | null>(null),
  error = ref(""),
  pending = ref(false),
  liveText = ref(""),
  reconnecting = ref(false);
const loading = computed(() => !task.value && !error.value);
const conversationTitle = computed(() => task.value?.title || zelos.tasks.find(item => item.id === conversationId.value)?.title || '任务对话');
provide(extensionDisplayKey,computed(()=>extensionDisplay(task.value?.events||[],task.value?.agent_state?.runId)));
const replayingMessage = ref("");
const contextBusy = ref(false);
const listedTask = computed(() => zelos.tasks.find(item => item.id===task.value?.id));
watch(listedTask, value => {
  if (task.value && value) {
    task.value.title=value.title;task.value.archived_at=value.archived_at;task.value.pinned_at=value.pinned_at;
    if ((value.conversation_view_id || null) !== (task.value.conversation_view_id || null)) void load(true);
  }
}, {flush:'sync'});
const currentWorkspace = computed(() => zelos.workspaces.find(value => value.id === task.value?.workspace_id) || task.value?.workspace);
const inactiveWorkspace = computed(() => {
  const space = currentWorkspace.value;
  return space && (space.archived_at || space.deleted_at) ? space : null;
});
const scroll = ref<HTMLElement | null>(null);
const scrollContent = ref<HTMLElement | null>(null);
const scrolling = useConversationScroll(scroll, scrollContent);
const showJump = scrolling.showJump;
const noticeEnd = ref<HTMLElement | null>(null);
const artifacts = useArtifacts(),
  artifactPanel = ref<InstanceType<typeof ArtifactPanel> | null>(null),
  artifactToggle = ref<HTMLButtonElement | null>(null),
  shareFile = ref<StoredFile | null>(null),
  recordsOpen = ref(false),
  composer = ref<InstanceType<typeof Composer> | null>(null),
  contextPanel = ref<InstanceType<typeof AgentContextPanel> | null>(null),
  branchesPanel = ref<InstanceType<typeof ConversationBranches> | null>(null),
  pendingAttachments = ref<StoredFile[]>([]);
const artifactState = computed(() =>
  artifacts.session(conversationId.value),
);
const subtaskProgress = ref({ total: 0, completed: 0, active: 0, waiting: 0 });
const hasSubtasks = computed(() => !task.value?.readOnly && !!task.value?.events.some(event => event.type === 'subtask' || ['tool_start', 'tool_end'].includes(event.type) && ['delegate_tasks','spawn_agents'].includes(event.data.name)));
watch(()=>[conversationId.value,zelos.accountEpoch],()=>{recordsOpen.value=false;shareFile.value=null;subtaskProgress.value={total:0,completed:0,active:0,waiting:0};});
const resourceErrors=computed(()=>{
  const latest=task.value?.events.filter(event=>event.type==='resources_ready').at(-1);
  return latest?.data?.diagnostics?.filter((item:any)=>item.severity!=='warning')||[];
});
const narrowArtifactLayout = useMediaQuery("(max-width: 900px)");
const artifactOverlay = computed(
  () =>
    artifactState.value.open &&
    (artifactState.value.fullscreen || narrowArtifactLayout.value),
);
useNoticeVisibility(noticeEnd, () => task.value && !task.value.readOnly && !artifactOverlay.value ? {taskId:task.value.id} : undefined);
async function focusArtifactToggle() {
  await nextTick();
  artifactToggle.value?.focus({ preventScroll: true });
}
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
  () => conversationId.value,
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
const loadedDrafts = new Set<string>(), draftAvailable = ref(false);
async function restoreBranchDraft(append = false) {
  const current = task.value, draft = current?.branchDraft;
  if (!current?.conversation_view_id || !draft || current.readOnly || !composer.value || append && contextBusy.value) return;
  const editor = composer.value, attached = editor.getAttachmentIds();
  if (!append && loadedDrafts.has(current.conversation_view_id)) return;
  if (!append && (editor.getPrompt().trim() || attached.length)) { draftAvailable.value = true; return; }
  if (new Set([...attached, ...draft.files.map(file => file.id)]).size > 100) { zelos.notify('合并后超过 100 个附件，请先移除部分附件，再载入节点消息'); return; }
  if (append) await editor.applyTemplate(draft.text); else editor.setPrompt(draft.text);
  if (task.value?.id !== current.id || composer.value !== editor) return;
  for (const file of draft.files) { if (!zelos.files.some(value => value.id === file.id)) zelos.files.unshift(file); editor.attach(file.id); }
  loadedDrafts.add(current.conversation_view_id); draftAvailable.value = false;
}
const cancelling = ref(false), resuming = ref(false);
let resumeKey = crypto.randomUUID();
let inputSubmission: { taskId: string; prompt: string; mode: 'steer' | 'followUp'; key: string; fileIds: string[]; choicesKey?: string } | undefined;
let controlEpoch = 0;
watch(() => [conversationId.value, zelos.accountEpoch], () => {
  controlEpoch++; pending.value = false; cancelling.value = false; resuming.value = false;
  inputSubmission = undefined; resumeKey = crypto.randomUUID();
});
let source: EventSource | undefined,
  generation = 0;
let detailRequest: AbortController | undefined;
let closeEventBatch: (() => void) | undefined;
let lastEventId = 0n;
const running = computed(
  () => !!task.value && (["queued", "running"].includes(task.value.status) || task.value.status==='waiting'&&task.value.agent_state?.phase==='coordinating'),
);
const coordinating = computed(() => isCoordinatingParent(task.value));
const canPause = computed(() => running.value || task.value?.status === 'waiting');
const canAnswer = computed(() => !!task.value?.agent_state?.question && (
  ['waiting', 'interrupted'].includes(task.value.status) ||
  (task.value.status === 'running' && ['permission', 'extension'].includes(task.value.agent_state.question.kind || ''))
));
const stopped = computed(() => !!task.value && ['cancelled', 'interrupted'].includes(task.value.status));
const stoppedTitle = computed(() => task.value?.status === 'interrupted' ? '任务已中断' : '任务已停止');
const stoppedMessage = computed(() => {
  const reason = task.value?.error?.trim();
  if (reason && !['任务已停止', '已停止'].includes(reason)) return reason;
  return canResume.value ? '可以从已有进度继续' : '';
});
const resumable = computed(() => !!task.value && ['cancelled', 'interrupted', 'failed', 'blocked'].includes(task.value.status));
const canResume = computed(() => resumable.value && !task.value?.readOnly && !inactiveWorkspace.value);
const inputStatus = computed(() => {
  const entries = new Map<string, { messageId?: string; status: string }>();
  for (const event of task.value?.events || []) {
    const key = event.data?.key;
    if (event.type === 'agent_input') entries.set(key, { messageId: event.data.messageId, status: '等待投递确认' });
    if (event.type === 'input_updated' && entries.has(key)) entries.get(key)!.status = '已修改，等待投递确认';
    if (event.type === 'input_delivery_error' && entries.has(key)) entries.get(key)!.status = '附件准备失败，等待重新投递';
    if (event.type === 'input_delivered' && entries.has(key)) entries.get(key)!.status = '已交付';
    if (event.type === 'input_cancelled' && entries.has(key)) entries.get(key)!.status = '已撤回，不会继续投递';
  }
  const result = new Map<string,string>();
  for (const [key, value] of entries) { result.set(key, value.status); if (value.messageId) result.set(value.messageId, value.status); }
  return result;
});
const timeline = computed(() => conversationTurns(task.value?.messages || [], task.value?.events || [], tools.value));
const messageAttachments = computed(() => inputAttachments(task.value?.events || []));
const userPresentations=computed(()=>new Map((task.value?.events||[]).filter(event=>event.type==='user_presentation').map(event=>[event.data.messageId,event.data.blocks.filter((part:any)=>part.type==='text').map((part:any)=>part.text).join('\n')])));
const deliveries = computed(() => responseArtifacts(timeline.value, task.value?.events || [], artifactState.value.files));
const hasCurrentFrames = computed(() => [...messageFrames(task.value?.events || []).values()].some(frame => frame.runId === task.value?.agent_state?.runId));
const timings = computed(() => responseTimings(task.value?.events || []));
const executions = computed(() => responseExecutions(timeline.value, task.value?.events || [], task.value?.agent_state, tools.value, timings.value));
// A resumed run can compact before producing its first frame. Its execution
// belongs to the previous answer, but progress must stay visible at the bottom.
const pendingRecovery = computed(() => {
  const recovery = task.value?.agent_state?.recovery;
  return running.value && !hasCurrentFrames.value && !executions.value.pending && recovery && ['running','waiting'].includes(recovery.status) ? recovery : undefined;
});
function openReviewFile(id: string) {
  const file = task.value?.files.find(file => file.id === id);
  if (task.value && file) artifacts.open(task.value.id, file);
}
let requestedArtifact = '';
watch(() => [route.query.file, task.value?.id, task.value?.files, zelos.accountEpoch], () => {
  const id = typeof route.query.file === 'string' ? route.query.file : '';
  if (!id) { requestedArtifact = ''; return; }
  const current = task.value, file = current?.files.find(file => file.id === id);
  const key = `${zelos.accountEpoch}:${current?.id}:${id}`;
  if (current?.id === conversationId.value && file && key !== requestedArtifact) { requestedArtifact = key; artifacts.open(current.id, file); }
}, { flush: 'post' });
const tools = computed(() => agentTools(task.value?.events || [], task.value?.agent_state && ['running', 'waiting'].includes(task.value.status) ? [task.value.agent_state] : []));
function fileAtPath(path: string) {
  const normalized = path.replaceAll('\\', '/').replace(/^\.\//, '');
  const matches = artifactState.value.files.filter(file => {
    const relative = file.relative_path?.replaceAll('\\', '/');
    return relative && (normalized === relative || normalized.endsWith('/' + relative));
  });
  // Never open an unrelated same-basename file from a different directory.
  const keys = new Set(matches.map(file => file.artifact_key || file.relative_path));
  return keys.size === 1 ? matches.sort((a,b) => (b.version || 1) - (a.version || 1))[0] : undefined;
}
provide(replyFilesKey, {
  available: path => !!fileAtPath(path),
  open: path => { const file = fileAtPath(path); if (file && task.value) artifacts.open(task.value.id, file); },
});
provide(toolApprovalContext, {
  taskId: computed(() => task.value?.id || ''),
  readOnly: computed(() => !!task.value?.readOnly || !!inactiveWorkspace.value || contextBusy.value || !canAnswer.value),
  subtaskReadOnly: computed(() => !!task.value?.readOnly || !!inactiveWorkspace.value || contextBusy.value),
  showSubtasks: () => artifactPanel.value?.subtasks(),
  answered: () => { void load(true); },
});
const inlineApproval = computed(() => [...tools.value.values()].some(tool => tool.approval?.id === task.value?.agent_state?.question?.id));
function closeStream() {
  closeEventBatch?.();
  closeEventBatch = undefined;
  source?.close();
  source = undefined;
}
async function load(preserveContent = false) {
  const current = ++generation;
  detailRequest?.abort();
  detailRequest = undefined;
  const sameConversation = preserveContent && task.value?.id === conversationId.value;
  if (!sameConversation) scrolling.reset();
  closeStream();
  if (!preserveContent || !zelos.authenticated || task.value?.id !== conversationId.value) task.value = null;
  contextBusy.value = false;
  shareFile.value = null;
  error.value = "";
  liveText.value = "";
  if (!zelos.authenticated) {
    if (zelos.ready) error.value = "请登录后查看任务";
    return;
  }
  const request = new AbortController();
  detailRequest = request;
  try {
    const detail = await api<Detail>(`/tasks/${conversationId.value}`, { signal: AbortSignal.any([request.signal, AbortSignal.timeout(30000)]) });
    if (current !== generation) return;
    if (detail.kind === 'assistant_main' && !props.assistant) { await router.replace('/cloud'); return; }
    // Audit records are immutable; only the containing array is appended.
    // Avoid tracking every field of old patches on each streaming render.
    detail.events.forEach(event => markRaw(event));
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
    connect(detail.events.at(-1)?.id || "0", current);
    await nextTick();
    if (current !== generation) return;
    draftAvailable.value = false; if(!sameConversation)await restoreBranchDraft();
    if (current !== generation) return;
    if (!sameConversation) scrolling.jumpToBottom();
    else scrolling.follow();
  } catch (e) {
    if (current === generation) error.value = (e as Error).message;
  } finally {
    if (detailRequest === request) detailRequest = undefined;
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
    if (detail.conversation_view_id !== task.value.conversation_view_id) { await load(true); return; }
    task.value.messages = detail.messages;
    task.value.events = detail.events.map(event => markRaw(event));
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
  const connectedSource = source;
  const batch = eventBatch<TaskEvent>(values => {
    if (!task.value || current !== generation || source !== connectedSource) return;
    for (const value of values) {
      if (applyEvent(value) === false) break;
    }
    void nextTick().then(() => { if (current === generation) scrolling.follow(); });
  });
  closeEventBatch = () => batch.close();
  source.addEventListener("task", (event: MessageEvent) => {
    if (current === generation && source === connectedSource) batch.push(JSON.parse(event.data));
  });
  function applyEvent(value: TaskEvent) {
    if (!task.value || current !== generation) return false;
    if (BigInt(value.id) <= lastEventId) return;
    lastEventId = BigInt(value.id);
    if (value.type !== "delta") task.value.events.push(markRaw(value));
    if(value.type==='extension_session_switch'&&typeof value.data.taskId==='string'){
      closeStream(); void router.push(`/task/${value.data.taskId}`);return false;
    }
    if(value.type==='extension_session_action'&&value.data.status==='completed'){
      closeStream();void load(true);return false;
    }
    artifacts.event(task.value.id, value);
    if (value.type === 'title' && typeof value.data.title === 'string') {
      task.value.title = value.data.title;
      zelos.upsertTask(task.value);
    }
    if (value.type === "execution") task.value.agent_state = value.data;
    if(value.type==='model_selection'){
      task.value.model=value.data.model;task.value.model_provider=value.data.provider;task.value.thinking_level=value.data.thinkingLevel;
      zelos.upsertTask(task.value);
    }
    if (value.type === "response_reset") liveText.value = "";
    if (value.type === "delta" && !hasCurrentFrames.value) liveText.value += value.data.text;
    if (['agent_input','input_updated'].includes(value.type) && value.data.messageId) {
      const message = task.value.messages.find(item => item.id === value.data.messageId || item.id === value.data.key);
      if (message) { message.id = value.data.messageId; message.content = value.data.prompt; }
      else task.value.messages.push({ id: value.data.messageId, role: 'user', content: value.data.prompt, created: new Date().toISOString() });
    }
    if (value.type === "assistant"||value.type==='user') {
      task.value.messages.push({
        id: value.data.messageId || `event-${value.id}`,
        role: value.type,
        content: value.data.text,
        created: new Date().toISOString(),
      });
      liveText.value = "";
    }
    const registeredFiles: StoredFile[] = value.type === 'artifact' ? [value.data] : value.type === 'subtask_artifacts' ? value.data.files || [] : [];
    for (const file of registeredFiles) {
      if (!task.value.files.some((f) => f.id === file.id))
        task.value.files.push(file);
      if (!zelos.files.some((f) => f.id === file.id))
        zelos.files.unshift(file);
    }
    if (value.type === "state") {
      task.value.status = value.data.status;
      task.value.error = value.data.error;
      zelos.upsertTask(task.value);
      if (!running.value) {
        reconnecting.value = false;
        // Replace transient steering/legacy event IDs with durable message IDs.
        const completedId = task.value.id;
        void api<Detail>(`/tasks/${completedId}`)
          .then((detail) => {
            if (current === generation && task.value?.id === completedId)
              { task.value.messages = detail.messages; task.value.title = detail.title; task.value.scene_context = detail.scene_context; zelos.upsertTask(task.value); }
          })
          .catch(() => {});
        return false;
      }
    }
  }
}
async function send(
  prompt: string,
  fileIds: string[] = [],
  done: (success: boolean) => void = () => {},
  options?: { permissionMode: import("@/stores/zelos").PermissionMode; model?: string; thinkingLevel?: string; inputMode?: 'steer' | 'followUp'; extensionCommand?: string; scene?: import('@/lib/task-scenes').SceneSelection; resourceChoices?: import('@/lib/composer-resources').ResourceChoice[] },
) {
  if (!task.value || pending.value || cancelling.value || (!props.assistant && canPause.value && task.value.status !== 'running' && !coordinating.value)) {
    done(false);
    return;
  }
  pending.value = true;
  let accepted = false;
  const epoch = controlEpoch;
  const stillCurrent = () => epoch === controlEpoch;
  const choicesKey = JSON.stringify(options?.resourceChoices || []);
  try {
    if (props.assistant) {
      const taskId = task.value.id;
      if (inputSubmission?.taskId !== taskId || inputSubmission.prompt !== prompt || JSON.stringify(inputSubmission.fileIds) !== JSON.stringify(fileIds) || inputSubmission.choicesKey !== choicesKey)
        inputSubmission = { taskId, prompt, mode: 'followUp', fileIds: [...fileIds], key: crypto.randomUUID(), choicesKey };
      await post('/assistant/messages', { prompt, fileIds, resourceChoices: options?.resourceChoices, idempotencyKey: inputSubmission.key, permissionMode: options?.permissionMode, model: options?.model, thinkingLevel: options?.thinkingLevel });
      accepted = true; if (!stillCurrent()) return; inputSubmission = undefined;
      if (!running.value) await load(true);
    } else if (task.value.status === 'running' || coordinating.value) {
      if (options?.scene) throw Error('请等待当前执行结束后再切换场景');
      const mode = options?.inputMode || 'steer', taskId = task.value.id;
      if (inputSubmission?.taskId !== taskId || inputSubmission.prompt !== prompt || inputSubmission.mode !== mode || JSON.stringify(inputSubmission.fileIds) !== JSON.stringify(fileIds) || inputSubmission.choicesKey !== choicesKey)
        inputSubmission = { taskId, prompt, mode, fileIds: [...fileIds], key: crypto.randomUUID(), choicesKey };
      await post(`/tasks/${taskId}/steer`, { prompt, mode, fileIds, resourceChoices: options?.resourceChoices, idempotencyKey: inputSubmission.key, extensionCommand: options?.extensionCommand });
      accepted = true;
      if (!stillCurrent()) return;
      inputSubmission = undefined;
    } else {
      await post(`/tasks/${task.value.id}/messages`, {
        prompt, fileIds, resourceChoices: options?.resourceChoices, permissionMode: options?.permissionMode, model: options?.model, thinkingLevel: options?.thinkingLevel, extensionCommand: options?.extensionCommand, scene: options?.scene,
      });
      accepted = true;
      if (!stillCurrent()) return;
      await load(true);
    }
  } catch (e) {
    if (stillCurrent()) zelos.fail(e);
  } finally {
    if (stillCurrent()) pending.value = false;
    done(accepted);
  }
}
async function cancel() {
  if (!task.value || cancelling.value || !canPause.value) return;
  const id = task.value.id, current = generation, epoch = controlEpoch;
  cancelling.value = true;
  try {
    await post(`/tasks/${id}/cancel`);
    if (current === generation && task.value?.id === id) await load(true);
  } catch (e) {
    if (epoch === controlEpoch) zelos.fail(e);
  } finally {
    if (epoch === controlEpoch) cancelling.value = false;
  }
}
async function resume() {
  if (!task.value || !canResume.value || pending.value || contextBusy.value || cancelling.value) return;
  const id = task.value.id, current = generation, epoch = zelos.accountEpoch, controls = controlEpoch;
  pending.value = true;
  resuming.value = true;
  try {
    await post(`/tasks/${id}/resume`, { idempotencyKey: resumeKey, permissionMode: composer.value?.getPermissionMode() ?? task.value.permission_mode });
    resumeKey = crypto.randomUUID();
    if (current === generation && epoch === zelos.accountEpoch && task.value?.id === id) await load(true);
  } catch (e) {
    if (current === generation && epoch === zelos.accountEpoch && task.value?.id === id) zelos.fail(e);
  } finally {
    if (controls === controlEpoch) { resuming.value = false; pending.value = false; }
  }
}
async function copy(text: string) {
  try {
    await copyText(text);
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
watch(
  [() => conversationId.value, () => zelos.authenticated, () => zelos.ready],
  () => { void load(); },
  { immediate: true },
);
watch(() => props.revision, () => { if (task.value && !running.value && !pending.value) void load(true); });
onBeforeUnmount(() => {
  generation++;
  detailRequest?.abort();
  closeStream();
});
</script>
<template>
  <CloudAssistantEntry
    v-if="assistant && !task"
    :loading="!error && zelos.authenticated"
    :error="error"
    :signed-in="zelos.authenticated"
    @retry="load()"
    @login="zelos.requestLogin()"
  />
  <div
    v-else
    class="conversation-workbench"
    :class="{ 'has-artifacts': artifactState.open }"
  >
    <section
      class="conversation-page"
      :inert="artifactOverlay"
      :aria-hidden="artifactOverlay"
    >
      <header class="page-topbar">
        <RouterLink v-if="task?.parent_task_id" :to="`/task/${task.parent_task_id}`" class="icon-button" aria-label="返回父任务" title="返回父任务"><Icon name="ArrowLeft" :size="18" /></RouterLink>
        <Icon v-else :name="assistant ? cloudWorkspace.icon : 'MessageCirclePlus'" /><b>{{ assistant ? cloudWorkspace.name : conversationTitle }}</b
        ><span v-if="task" class="task-status" :data-status="assistantPaused ? 'cancelled' : task.status">{{
          assistantPaused ? '已暂停' : assistant && task.status === 'completed' ? '等待新消息' : task.status === 'waiting' && task.agent_state?.phase === 'coordinating' ? '等待子任务' : statusLabel(task.status)
        }}</span>
        <div class="flex-1" />
        <slot name="assistant-actions" />
        <ConversationBranches
          ref="branchesPanel"
          v-if="task && !assistant"
          :task-id="task.id"
          :read-only="task.readOnly"
          :running="running || contextBusy"
          :operation="task.agent_state?.contextOperation"
          @changed="load(true)"
          @navigated="load(true)"
        />
        <button
          class="icon-button"
          aria-label="复制任务链接"
          @click="copy(pageUrl())"
        >
          <Icon name="Share2" />
        </button>
        <TaskActions v-if="task" details :task="task" :context-busy="contextBusy" @history="branchesPanel?.show()" @resources="composer?.showResources()" @records="recordsOpen=true" />
        <button
          ref="artifactToggle"
          type="button"
          class="icon-button artifact-toggle"
          :title="`${artifactState.open ? '收起' : '展开'}${hasSubtasks ? '任务与成果' : '成果'}面板 · Ctrl+Shift+B`"
          :aria-label="`${artifactState.open ? '收起' : '展开'}${hasSubtasks ? '任务与成果' : '成果'}面板`"
          :aria-expanded="artifactState.open"
          :aria-controls="`artifact-panel-${conversationId}`"
          :disabled="!task"
          @click="artifactPanel?.toggle()"
        >
          <Icon :name="artifactState.open ? 'PanelRightClose' : 'PanelRightOpen'" :size="18" />
          <span v-if="hasSubtasks && subtaskProgress.total" class="subtask-count" :class="{ waiting: subtaskProgress.waiting }" :title="subtaskProgress.waiting ? '有子任务等待答复' : '已完成的子任务'">{{ subtaskProgress.completed }}/{{ subtaskProgress.total }}</span>
        </button>
      </header>
      <ConversationLoading v-if="loading" />
      <div v-else ref="scroll" class="conversation-scroll" tabindex="0" aria-label="对话内容" @scroll.passive="scrolling.onScroll" @wheel.passive="scrolling.onWheel" @click.capture="scrolling.onClick" @keydown="scrolling.onKeydown">
        <div ref="scrollContent" class="conversation-content">
          <div v-if="error" class="inline-error" role="alert">
            {{ error
            }}<Button
              variant="outline"
              @click="zelos.authenticated ? load() : zelos.requestLogin()"
              >{{ zelos.authenticated ? "重试" : "登录" }}</Button
            >
          </div>
          <template v-if="task">
            <div v-if="assistant && !task.messages.length" class="assistant-welcome"><BrandMark :size="36"/><h2>有什么事交给我？</h2><p>这里保留我们的对话。交代新的事情，我会安排工作并把进展带回来。</p></div>
            <div v-if="task.kind === 'assistant_background'" class="conversation-branch-note"><Icon :name="cloudWorkspace.icon" :size="14"/><span>{{ cloudWorkspace.name }}的后台任务</span><RouterLink to="/cloud">返回助理</RouterLink></div>
            <div v-if="task.parent_task_id" class="conversation-branch-note"><Icon name="GitBranch" :size="14"/><span>独立子任务</span></div>
            <div v-if="task.conversation_view_id" class="conversation-branch-note"><Icon name="GitBranch" :size="14" /><span>当前显示所选分支</span><button @click="branchesPanel?.show()">查看会话树</button><button v-if="draftAvailable" @click="restoreBranchDraft(true)">载入节点消息</button></div>
            <template
              v-for="{id,message,frame,persisted,parts,runId} in timeline"
              :key="id"
            >
              <ConversationMessage
                v-slot="{ delivering, active }"
                :tools="tools"
                :message="message"
                :frame="frame"
                :parts="parts"
                :timing="runId ? timings.runs.get(runId) : undefined"
                :phase="runId === task.agent_state?.runId ? task.agent_state?.phase : undefined"
                :running="running && runId === task.agent_state?.runId"
                :input-status="inputStatus.get(message.id)"
                :user-presentation="userPresentations.get(message.id)"
                :attachments="messageAttachments.get(message.id)"
                :recovery="pendingRecovery?.id === executions.responses.get(id)?.state?.recovery?.id ? undefined : executions.responses.get(id)?.state?.recovery"
                :recovery-running="running && executions.responses.get(id)?.state?.runId === task.agent_state?.runId"
                :direct-command="/^\s*!{1,2}(?![!])/.test(executions.responses.get(id)?.state?.request || '')"
                :disabled="!persisted || message.id.startsWith('native-') || running || contextBusy || pending || task.readOnly || (!!inputStatus.get(message.id) && inputStatus.get(message.id) !== '已交付')"
                :disabled-reason="
                  task.readOnly
                    ? '共享对话只允许查看和复制'
                    : contextBusy
                      ? '请等待上下文压缩完成或取消后操作'
                    : inputStatus.get(message.id)?.includes('撤回')
                      ? '这条补充要求已撤回，可以在输入框中重新提交'
                    : inputStatus.get(message.id)?.includes('等待')
                      ? '请在补充要求队列中编辑或撤回'
                    : message.id.startsWith('native-')
                      ? '可以在会话树中选择此节点继续'
                    : !persisted
                      ? '执行过程中的消息不支持重新生成'
                    : running
                      ? '等待当前回答完成或停止后操作'
                      : '正在提交，请稍候'
                "
                :busy="replayingMessage === message.id"
                @replay="replayMessage"
              >
                <WorkingFiles v-if="message.role === 'assistant' && (!delivering || active)" :files="deliveries.get(id)?.workingFiles.length || 0" :changes="deliveries.get(id)?.changes || 0" :preview="deliveries.get(id)?.projectPreview" @files="artifactPanel?.overview('overview')" @changes="artifactPanel?.overview('changes')" @preview="artifactPanel?.project()" />
                <ArtifactCards v-else-if="message.role === 'assistant'" :files="deliveries.get(id)?.files || []" :project-preview="deliveries.get(id)?.projectPreview" @project="artifactPanel?.project()" @open="artifacts.open(task.id, $event)" @share="shareFile = $event" />
                <AgentRunDetails
                  v-if="message.role === 'assistant'"
                  :task-id="task.readOnly?undefined:task.id"
                  :execution="executions.responses.get(id)"
                  :running="running && executions.responses.get(id)?.timing === timings.current && executions.responses.get(id)?.state?.runId === task.agent_state?.runId"
                  :queued="task.status === 'queued'"
                  @open-file="openReviewFile"
                >
                  <template v-if="delivering && !active" #actions>
                    <div v-if="deliveries.get(id)?.files.length || deliveries.get(id)?.changes" class="artifact-delivery-links">
                      <button v-if="deliveries.get(id)?.files.length" @click="artifactPanel?.overview('overview')"><Icon name="Files" :size="14" />查看所有产物<span>{{ deliveries.get(id)!.files.length }}</span><Icon name="ChevronRight" :size="13" /></button>
                      <button v-if="deliveries.get(id)?.changes" @click="artifactPanel?.overview('changes')"><Icon name="GitBranch" :size="14" />查看所有变更<span>{{ deliveries.get(id)!.changes }}</span><Icon name="ChevronRight" :size="13" /></button>
                    </div>
                  </template>
                </AgentRunDetails>
              </ConversationMessage>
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
            <AgentRecoveryNotice v-if="pendingRecovery" :recovery="pendingRecovery" :running="running" />
            <AgentRecoveryNotice v-if="executions.pending" :recovery="executions.pending.state?.recovery" :running="running" />
            <AgentRunDetails
              v-if="executions.pending"
              :task-id="task.readOnly?undefined:task.id"
              :key="task.id + '-pending'"
              :execution="executions.pending"
              :running="running"
              :queued="task.status === 'queued'"
              @open-file="openReviewFile"
            />
            <AgentExtensionNotices :events="task.events" :run-id="task.agent_state?.runId" :running="running" :read-only="task.readOnly" @draft="composer?.applyTemplate($event)" />
            <CodemodeRecovery :task-id="task.id" :running="running" />
            <AgentQuestion
              v-if="canAnswer && task.agent_state?.question && !inlineApproval"
              :task-id="task.id"
              :question="task.agent_state.question"
              :read-only="task.readOnly || !!inactiveWorkspace || contextBusy"
              @answered="load(true)"
            />
            <AgentReceiptReview
              :key="'receipts-' + task.id"
              :task-id="task.id"
              :running="running"
              :read-only="task.readOnly"
              :refresh-key="task.events.filter(e => e.type === 'tool_receipt').at(-1)?.id"
              @reviewed="load(true)"
            />
            <AgentInputQueue :key="'inputs-' + task.id" :task-id="task.id" :read-only="task.readOnly" :refresh-key="task.events.filter(e => ['agent_input','input_updated','input_cancelled','input_delivered','input_delivery_error','agent_queue','state'].includes(e.type)).at(-1)?.id" @changed="refreshInputs" />
            <slot name="assistant-requests" />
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
            <p v-if="task.status === 'queued' && task.agent_state?.projectRecovery?.status === 'waiting'" class="muted" role="status">
              模型请求暂时失败，正在等待从断点继续（{{ task.agent_state.projectRecovery.attempt }}/{{ task.agent_state.projectRecovery.maxAttempts }}）。已有成果已保留。
            </p>
            <div v-if="stopped" class="task-stop-notice">
              <div class="task-stop-caption" role="status">
                <span class="task-stop-icon" aria-hidden="true"><Icon name="Pause" :size="18" /></span>
                <div class="task-stop-copy">
                  <strong>{{ stoppedTitle }}</strong>
                  <span v-if="stoppedMessage">{{ stoppedMessage }}</span>
                </div>
              </div>
              <button v-if="canResume" type="button" class="task-resume-action" :disabled="pending || contextBusy || cancelling" :aria-busy="resuming" @click="resume">
                <Icon :name="resuming ? 'LoaderCircle' : 'Play'" :size="14" :class="{ 'resume-spinner': resuming }" />{{ resuming ? '正在继续…' : '继续执行' }}
              </button>
            </div>
            <div v-else-if="resumable || (task.error && !canPause)" class="inline-error" role="alert">
              {{ task.error || '任务尚未完成'
              }}<Button
                v-if="canResume"
                variant="outline"
                :disabled="pending || contextBusy || cancelling"
                :aria-busy="resuming"
                @click="resume"
                >{{ resuming ? '正在继续…' : '继续执行' }}</Button
              >
            </div>
            <p v-if="inactiveWorkspace" class="inline-error">工作空间「{{ inactiveWorkspace.name }}」{{ workspaceState(inactiveWorkspace) }}，恢复后才能继续执行。<Button variant="outline" @click="router.push('/workspaces')">管理工作空间</Button></p>
            <p v-if="reconnecting && running" class="muted">
              连接恢复中，任务仍在服务端继续执行…
            </p>
            <div ref="noticeEnd" aria-hidden="true" style="height:1px" />
          </template>
        </div>
      </div>
      <div v-if="task" class="conversation-scroll-actions">
        <Transition name="jump-bottom">
          <button v-if="showJump" class="jump-to-bottom" type="button" aria-label="滚动到底部" @click="scrolling.jumpToBottom">
            <Icon name="ArrowUp" :size="15" class="jump-arrow" />回到底部
          </button>
        </Transition>
      </div>
      <div
        v-if="task && !task.readOnly"
        class="bottom-composer"
      >
        <ExtensionWidgets :events="task.events" :run-id="task.agent_state?.runId" placement="aboveEditor" />
        <p v-if="resourceErrors.length" class="resource-load-warning" role="status"><Icon name="CircleAlert" :size="14"/>部分工作指令或技能未能加载<button @click="composer?.showResources()">查看原因</button></p>
        <Composer
          :assistant="assistant"
          :model="task.model"
          :thinking-level="task.thinking_level"
          :key="task.id"
          :task-id="task.id"
          ref="composer"
          :session-scene="task.scene_context || undefined"
          :extension-revision="String(task.events.filter(event => event.type === 'extension_commands').at(-1)?.id || '')"
          compact
          embedded
          :project-id="task.project_id"
          :workspace-id="task.workspace_id"
          :workspace="currentWorkspace"
          defer-workspace-prompt
          :permission-mode="task.permission_mode"
          :running="canPause"
          :accepts-input="assistant || coordinating || task.status === 'running' && !/^\s*!{1,2}(?![!])/.test(task.prompt)"
          :stopping="cancelling"
          :disabled="assistantPaused || contextBusy || pending || cancelling || !!inactiveWorkspace"
          :placeholder="coordinating ? '子任务执行中，可补充要求…' : task.status === 'queued' ? '任务排队中，可先编辑下一条消息…' : task.status === 'running' && /^\s*!{1,2}(?![!])/.test(task.prompt) ? '命令执行中，可先编辑下一条消息…' : task.status === 'running' ? '补充要求… Enter 发送，Alt+Enter 排入后续' : canPause ? '等待答复，可先编辑下一条消息…' : '继续提问或补充要求…'"
          @submit="send"
          @thinking-change="task.thinking_level=$event"
          @command="async (name, args, done) => { try { if (name === 'tree') branchesPanel?.show(); else await contextPanel?.compact(args); done(); } catch(error) { done((error as Error).message); } }"
          @stop="cancel"
        >
          <template #before-model>
            <AgentContextPanel ref="contextPanel" :task-id="task.id" :context="task.agent_state?.context" :operation="task.agent_state?.contextOperation" :refresh-key="task.events.filter(e=>['agent_compaction','context_compaction','model_selection','state'].includes(e.type)).at(-1)?.id" @busy="contextBusy=$event" @changed="refreshInputs" />
          </template>
        </Composer>
        <ExtensionWidgets :events="task.events" :run-id="task.agent_state?.runId" placement="belowEditor" />
        <p class="ai-disclaimer">内容由 AI 生成，请仔细甄别</p>
      </div>
      <div v-else-if="task" class="conversation-readonly-meta">
        <AgentContextPanel :task-id="task.id" :context="task.agent_state?.context" :operation="task.agent_state?.contextOperation" :read-only="task.readOnly" @busy="contextBusy=$event" @changed="refreshInputs" />
        <span class="running-model"><BrandMark :size="15" />{{ task.model || zelos.modelConfig.model }}</span>
      </div>
    </section>
    <ArtifactPanel
      :revision="previewRevision(task?.events || [])"
      v-if="task"
      :key="task.id"
      ref="artifactPanel"
      :task-id="task.id"
      :read-only="task.readOnly"
      :has-subtasks="hasSubtasks"
      :running="running"
      :subtask-revision="String(task.events.filter(event => event.type === 'subtask').at(-1)?.id || '') + ':' + task.status"
      @subtask-progress="subtaskProgress = $event"
      @share="shareFile = $event"
      @attach="attach"
      @collapsed="focusArtifactToggle"
    />
  </div>
  <ArtifactShareDialog :file="shareFile" @close="shareFile = null" />
  <Modal v-if="task&&recordsOpen" v-model:open="recordsOpen" title="执行记录">
    <div class="conversation-records">
      <AgentInputQueue :task-id="task.id" show-history :read-only="task.readOnly" @changed="refreshInputs"/>
      <AgentReceiptReview :task-id="task.id" :running="running" show-history :read-only="task.readOnly" @reviewed="load(true)"/>
      <AgentRunDetails v-for="(execution,index) in [...executions.responses.values()]" :key="index" :execution="execution" :task-id="task.readOnly?undefined:task.id" :running="false" @open-file="openReviewFile"/>
      <p v-if="!executions.responses.size" class="muted">暂无已完成的执行记录。</p>
    </div>
  </Modal>
</template>
<style scoped>
.artifact-toggle { margin-left: 4px; flex: none; width:auto; gap:5px; padding-inline:7px; }
.subtask-count { font-size:10px; color:var(--wb-tertiary); font-variant-numeric:tabular-nums; }.subtask-count.waiting { color:var(--wb-brand); }
.artifact-toggle[aria-expanded="true"] { background: var(--wb-selected); color: var(--wb-text); }
.artifact-toggle:focus-visible { outline: 2px solid var(--wb-brand); outline-offset: 2px; }
.assistant-welcome { padding: 9vh 0 6vh; display: flex; flex-direction: column; align-items: center; gap: 14px; text-align: center; }.assistant-welcome h2 { font-size: 23px; font-weight: 550; letter-spacing: -.5px; }.assistant-welcome p { max-width: 360px; font-size: 13px; line-height: 1.8; color: var(--wb-tertiary); }
.resource-load-warning{display:flex;align-items:center;gap:7px;font-size:11px;color:var(--wb-secondary);padding:6px 4px 10px}.resource-load-warning button{margin-left:auto;text-decoration:underline;text-underline-offset:3px}
.conversation-branch-note { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 8px 0 18px; color: var(--wb-tertiary); font-size: 11px; }
.conversation-branch-note button { color: var(--wb-brand); }
.task-stop-notice { display: flex; align-items: center; flex-wrap: wrap; gap: 12px 20px; margin: 20px 0 8px; padding: 14px 16px; border: 1px solid var(--z-border-strong, var(--wb-line)); border-radius: 12px; background: var(--wb-panel); }
.task-stop-caption { display: flex; align-items: center; flex: 1 1 180px; gap: 12px; min-width: 0; }
.task-stop-icon { display: grid; place-items: center; width: 36px; height: 36px; flex-shrink: 0; border: 1px solid var(--wb-line); border-radius: 10px; background: var(--wb-surface); color: var(--wb-text); }
.task-stop-copy { display: flex; flex-direction: column; gap: 3px; min-width: 0; overflow-wrap: anywhere; }
.task-stop-copy strong { color: var(--wb-text); font-size: 14px; font-weight: 600; line-height: 21px; }
.task-stop-copy > span { color: var(--wb-secondary); font-size: 12px; line-height: 18px; }
.task-resume-action { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 36px; margin-left: auto; border-radius: 8px; padding: 8px 12px; background: var(--wb-primary); color: var(--wb-on-primary); font-size: 13px; font-weight: 500; line-height: 20px; white-space: nowrap; transition: opacity .15s; }
.task-resume-action:hover:not(:disabled) { opacity: .85; }
.task-resume-action:focus-visible { outline: 2px solid var(--wb-primary); outline-offset: 2px; }
.task-resume-action:disabled { opacity: .5; cursor: not-allowed; }
.resume-spinner { animation: resume-spin 1s linear infinite; }
@keyframes resume-spin { to { transform: rotate(360deg); } }
@media(prefers-reduced-motion:reduce) { .resume-spinner { animation: none; } }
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

<style scoped>.conversation-records{max-height:65dvh;overflow:auto}</style>
