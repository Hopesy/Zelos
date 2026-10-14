<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import MarkdownText from "@/components/MarkdownText.vue";
import MessageBlocks from "@/components/MessageBlocks.vue";
import type { MessageFrame, TimelineEntry } from "@/lib/message-frames";
import type { AgentToolView } from "@/lib/agent-types";
import { useZelos } from "@/stores/zelos";
import { copyText } from '@/lib/clipboard';
import ReplyContent from './ReplyContent.vue';
import ResponseProgress from './ResponseProgress.vue';
import { splitReply } from '@/lib/reply-content';
import { provideReplyDisclosure } from '@/lib/reply-disclosure';
import type { ResponseTiming } from '@/lib/response-timing';
import MessageAttachments from './MessageAttachments.vue';
import AgentRecoveryNotice from './AgentRecoveryNotice.vue';
import type { RecoveryState } from '@/lib/agent-recovery';
import type { InputAttachment } from '@/lib/input-attachments';

const props = defineProps<{
  message: { id: string; role: string; content: string };
  disabled?: boolean;
  disabledReason?: string;
  busy?: boolean;
  inputStatus?: string;
  userPresentation?:string;
  attachments?: InputAttachment[];
  recovery?: RecoveryState;
  recoveryRunning?: boolean;
  frame?: MessageFrame;
  parts?: TimelineEntry[];
  running?: boolean;
  tools: Map<string, AgentToolView>;
  timing?: ResponseTiming;
  phase?: string;
  directCommand?: boolean;
}>();
const emit = defineEmits<{
  replay: [
    value: {
      messageId: string;
      action: "edit" | "regenerate";
      prompt?: string;
      idempotencyKey: string;
    },
    done: (error?: string) => void,
  ];
}>();
const zelos = useZelos();
provideReplyDisclosure();
const active = computed(() => !!props.running || props.timing?.status === 'waiting');
const split = computed(() => splitReply(props.parts || [], !active.value));
const delivering = computed(() => !active.value || split.value.answer.length > 0);
// A new timing object arrives with each stream event. Derive only the default;
// once the reader toggles this answer, preserve their choice through completion.
const processPreference = ref<boolean | null>(null);
const detailPreference = ref<boolean | null>(null);
const detailedProcess = computed(() => detailPreference.value ?? zelos.settings.processDisplay === 'detailed');
function toggleDetail() { detailPreference.value = !detailedProcess.value; if (delivering.value) processPreference.value = true; }
watch(() => zelos.settings.processDisplay, () => { detailPreference.value = null; });
const processOpen = computed(() => processPreference.value ?? false);
const progressLabel = computed(() => {
  if (props.phase === 'coordinating') return '等待子任务消息与结果';
  if (props.timing?.status === 'waiting') return '等待你的授权或补充';
  if (props.timing?.status === 'queued') return '正在准备';
  if (props.phase === 'retrying') return '正在恢复模型连接';
  if (props.phase === 'compacting') return '正在整理上下文';
  if (props.phase === 'verifying') return '正在检查结果';
  if (props.directCommand) return [...props.tools.values()].some(tool => props.parts?.some(part => part.tool?.id === tool.id) && tool.awaitingApproval) ? '等待命令授权' : '正在执行命令';
  return props.frame?.blocks.at(-1)?.type === 'thinking' ? '正在思考' : '正在生成回复';
});
const editing = ref(false),
  draft = ref(""),
  error = ref(""),
  copied = ref(false);
const editor = ref<HTMLTextAreaElement | null>(null);
let copyTimer: ReturnType<typeof setTimeout> | undefined;
let actionKey = crypto.randomUUID();
watch(draft, () => {
  actionKey = crypto.randomUUID();
  error.value = "";
});
async function edit() {
  if (props.disabled) return;
  draft.value = props.message.content;
  error.value = "";
  editing.value = true;
  await nextTick();
  editor.value?.focus();
  editor.value?.setSelectionRange(draft.value.length, draft.value.length);
}
function replay(action: "edit" | "regenerate") {
  if (props.disabled || (action === "edit" && !draft.value.trim())) return;
  error.value = "";
  emit(
    "replay",
    {
      messageId: props.message.id,
      action,
      ...(action === "edit" ? { prompt: draft.value.trim() } : {}),
      idempotencyKey: actionKey,
    },
    (failure) => {
      if (failure) error.value = failure;
      else {
        editing.value = false;
        actionKey = crypto.randomUUID();
      }
    },
  );
}
async function copy() {
  try {
    const answer = split.value.answer.map(part => part.frame ? part.frame.blocks.filter(block => block.type === 'text').map(block => block.text || '').join('') : part.message.content).join('\n\n');
    await copyText(props.message.role === 'assistant' && answer.trim() ? answer : props.message.content);
    copied.value = true;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copied.value = false;
    }, 1800);
  } catch {
    zelos.notify("复制失败，请手动选择文本", 'error');
  }
}
onBeforeUnmount(() => clearTimeout(copyTimer));
</script>

<template>
  <div class="message-turn" :class="{ 'user-turn': message.role === 'user' }">
    <template v-if="message.role === 'user'">
      <form
        v-if="editing"
        class="message-editor"
        @submit.prevent="replay('edit')"
      >
        <textarea
          ref="editor"
          v-model="draft"
          aria-label="编辑消息内容"
          rows="4"
          maxlength="256000"
          :disabled="busy"
          @keydown.esc.prevent="!busy && (editing = false)"
          @keydown.ctrl.enter.prevent="replay('edit')"
          @keydown.meta.enter.prevent="replay('edit')"
        />
        <div class="message-editor-footer">
          <span>从此处重新回答，原对话会保留</span>
          <div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              :disabled="busy"
              @click="editing = false"
              >取消</Button
            >
            <Button
              type="submit"
              size="sm"
              :disabled="disabled || !draft.trim()"
              ><Icon
                v-if="busy"
                name="LoaderCircle"
                class="message-spinner"
                :size="13"
              />{{ busy ? "正在提交…" : "保存并重新生成" }}</Button
            >
          </div>
        </div>
      </form>
      <template v-else>
        <div class="user-message"><MarkdownText v-if="userPresentation!==undefined" :text="userPresentation"/><template v-else>{{message.content}}</template></div>
        <MessageAttachments :files="attachments" />
        <p v-if="inputStatus" class="input-delivery-status">{{ inputStatus }}</p>
        <div
          class="message-actions user-message-actions"
          role="group"
          aria-label="用户消息操作"
        >
          <button
            type="button"
            aria-label="编辑消息"
            :title="disabled ? disabledReason : '编辑消息'"
            :disabled="disabled"
            @click="edit"
          >
            <Icon name="Pencil" :size="15" />
          </button>
          <button
            type="button"
            :aria-label="copied ? '已复制用户消息' : '复制用户消息'"
            :title="copied ? '已复制' : '复制'"
            @click="copy"
          >
            <Icon :name="copied ? 'Check' : 'Copy'" :size="15" />
          </button>
        </div>
      </template>
    </template>
    <div v-else class="assistant-message">
      <div v-if="directCommand" class="message-author command-author"><Icon name="Terminal" :size="17" />命令执行</div>
      <div v-else class="message-author"><BrandMark :size="23" />Zelos</div>
      <AgentRecoveryNotice :recovery="recovery" :running="recoveryRunning ?? running" />
      <template v-if="parts">
        <div class="reply-process-shell">
          <div v-if="timing || split.process.length" class="reply-process-heading">
            <button v-if="delivering && split.process.length" type="button" class="reply-process-trigger" :aria-expanded="processOpen" :aria-controls="`reply-history-${message.id}`" @click="processPreference = !processOpen">
              <ResponseProgress :timing="timing" total /><Icon name="ChevronRight" :size="12" :class="{ rotated: processOpen }" />
            </button>
            <ResponseProgress v-else :timing="timing" total />
            <button v-if="split.process.length" type="button" class="process-display-toggle" :aria-pressed="detailedProcess" :aria-label="detailedProcess ? '切换到简洁过程' : '切换到详细过程'" @click="toggleDetail">{{ detailedProcess ? '简洁过程' : '详细过程' }}</button>
          </div>
          <div v-if="delivering && split.process.length" :id="`reply-history-${message.id}`" class="reply-process">
            <ReplyContent v-if="processOpen" :parts="split.process" :tools="tools" :running="running" :hide-thinking="!detailedProcess" exclude-attention />
          </div>
          <ReplyContent v-else-if="!delivering" :parts="parts" :tools="tools" :running="running" :live="active" :label="progressLabel" :hide-thinking="!detailedProcess" exclude-attention />
          <ReplyContent class="process-attention" :parts="parts" :tools="tools" :running="running" attention-only />
        </div>
        <ReplyContent v-if="delivering" :parts="split.answer" :tools="tools" :running="running" />
      </template>
      <MessageBlocks v-else-if="frame" :frame="frame" :running="running" :tools="tools" />
      <MarkdownText v-else :text="message.content" />
      <slot :delivering="delivering" :active="active" />
      <div v-if="!active && message.content.trim()" class="message-actions" role="group" aria-label="回答操作">
        <button
          type="button"
          :aria-label="copied ? '已复制回复' : '复制回复'"
          :title="copied ? '已复制' : '复制'"
          @click="copy"
        >
          <Icon :name="copied ? 'Check' : 'Copy'" :size="15" />
        </button>
        <button
          type="button"
          aria-label="重新生成"
          :aria-busy="busy"
          :title="disabled ? disabledReason : '重新生成，保留原对话'"
          :disabled="disabled"
          @click="replay('regenerate')"
        >
          <Icon
            :name="busy ? 'LoaderCircle' : 'RefreshCw'"
            :class="{ 'message-spinner': busy }"
            :size="15"
          />
        </button>
      </div>
    </div>
    <p v-if="error" class="message-action-error" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.command-author { color:var(--wb-secondary); font-size:12px; }
.user-turn > .message-attachments { justify-content: flex-end; }
.reply-process { margin: 0 0 8px; }
.reply-process-heading { position:sticky; top:0; z-index:2; display:flex; align-items:center; flex-wrap:wrap; gap:4px 10px; margin:2px 0 8px; min-height:32px; padding:2px 0; background:var(--wb-canvas); }
.reply-process-trigger { display:inline-flex; align-items:center; gap:6px; min-height:28px; border-radius:5px; color:var(--wb-secondary); text-align:left; }
.reply-process-trigger > svg { opacity:.65; transition:transform 160ms ease; }
.reply-process-trigger > svg.rotated { transform:rotate(90deg); }
.reply-process-trigger:hover > svg { opacity:1; }
.process-display-toggle { border-radius:5px; padding:3px 6px; color:var(--wb-tertiary); font-size:11px; line-height:20px; white-space:nowrap; }
.process-display-toggle:hover { color: var(--wb-text); background: var(--wb-hover); }
.process-display-toggle:focus-visible, .reply-process-trigger:focus-visible { outline:2px solid var(--wb-tertiary); outline-offset:2px; }
@media(prefers-reduced-motion:reduce) { .reply-process-trigger > svg { transition:none; } }
.input-delivery-status { margin-top: 6px; text-align: right; font-size: 10px; color: var(--wb-tertiary); }
.user-turn {
  margin-bottom: 22px;
}
.message-turn .user-message {
  margin-bottom: 5px;
}
.message-turn .message-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 12px 0 24px;
  color: var(--wb-tertiary);
}
.message-turn .user-message-actions {
  justify-content: flex-end;
  margin: 0 -4px 0 0;
}
.message-actions button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 7px;
  transition:
    background 120ms ease,
    color 120ms ease,
    transform 120ms ease;
}
.message-actions button:hover:not(:disabled) {
  color: var(--wb-text);
  background: var(--wb-hover);
}
.message-actions button:active:not(:disabled) {
  transform: scale(0.94);
}
.message-actions button:focus-visible {
  outline: 2px solid var(--wb-brand);
  outline-offset: 2px;
}
.message-actions button:disabled {
  opacity: 0.38;
  cursor: not-allowed;
}
.message-editor {
  margin-left: auto;
  width: min(100%, 640px);
  border: 1px solid var(--wb-line);
  border-radius: 16px;
  padding: 14px;
  background: var(--wb-panel);
}
.message-editor:focus-within {
  border-color: var(--wb-tertiary);
}
.message-editor textarea {
  display: block;
  width: 100%;
  min-height: 100px;
  max-height: 320px;
  resize: vertical;
  background: transparent;
  outline: none;
  font-size: 14px;
  line-height: 1.8;
}
.message-editor-footer {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
  margin-top: 12px;
}
.message-editor-footer > span {
  color: var(--wb-tertiary);
  font-size: 11px;
}
.message-editor-footer > div {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}
.message-action-error {
  font-size: 12px;
  color: var(--destructive);
  margin: 8px 0 16px;
}
.message-spinner {
  animation: message-spin 1s linear infinite;
}
@keyframes message-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (max-width: 600px) {
  .message-editor-footer {
    flex-wrap: wrap;
  }
  .message-editor-footer > div {
    margin-left: auto;
  }
}
@media (prefers-reduced-motion: reduce) {
  .message-actions button {
    transition: none;
  }
  .message-spinner {
    animation: none;
  }
}
</style>
