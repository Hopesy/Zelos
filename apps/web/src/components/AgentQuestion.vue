<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount, nextTick } from "vue";
import { useRoute } from 'vue-router';
import { useNotifications } from '@/stores/notifications';
import { useNoticeVisibility } from '@/lib/notification-visibility';
import { post } from "@/lib/api";
import type { AgentToolView, ExecutionState } from '@/lib/agent-types';
import ToolPermissionCard from './ToolPermissionCard.vue';
import VoiceInput from './VoiceInput.vue';
const props = defineProps<{
  taskId: string;
  question: NonNullable<ExecutionState['question']>;
  readOnly?: boolean;
  tool?: AgentToolView;
}>();
const emit = defineEmits<{ answered: [] }>();
const element = ref<HTMLElement | null>(null), route = useRoute(), notices = useNotifications();
const editor = ref<HTMLTextAreaElement | null>(null), collapsed = ref(false);
useNoticeVisibility(element, () => props.readOnly || collapsed.value ? undefined : {taskId:props.taskId,questionId:props.question.id});
watch(() => [element.value,route.query.question,props.question.id], async () => {
  if (element.value && route.query.question === props.question.id) {
    collapsed.value = false;
    await nextTick(); element.value?.scrollIntoView({block:'center',behavior:'instant'});
  }
}, {flush:'post'});
const answer = ref(""),
  busy = ref(false),
  submitted = ref(false),
  error = ref("");
const choiceOnly = computed(() => props.question.kind === 'permission' || ['select', 'confirm'].includes(props.question.input || ''));
const canSkip = computed(() => !props.question.kind);
let requestVersion = 0;
const now = ref(Date.now());
const timer = setInterval(() => { if (props.question.expiresAt) now.value = Date.now(); }, 1000);
onBeforeUnmount(() => { clearInterval(timer); requestVersion++; });
const remaining = computed(() => props.question.expiresAt ? Math.max(0, Math.ceil((props.question.expiresAt - now.value) / 1000)) : undefined);
const disabled = computed(() => busy.value || submitted.value || !!props.readOnly || remaining.value === 0);
watch(
  () => [props.taskId, props.question.id],
  () => {
    requestVersion++;
    answer.value = props.question.prefill || "";
    error.value = "";
    busy.value = submitted.value = collapsed.value = false;
    now.value = Date.now();
  }, { immediate: true },
);
async function submit(value = answer.value) {
  if (!value.trim() || disabled.value) return;
  const questionId = props.question.id, version = requestVersion;
  busy.value = true;
  error.value = "";
  try {
    await post(`/tasks/${props.taskId}/answer`, {
      questionId,
      answer: props.question.kind === 'extension' ? value : value.trim(),
    });
    if (requestVersion !== version) return;
    submitted.value = true;
    emit("answered");
    void notices.refresh();
  } catch (e) {
    if (requestVersion === version) error.value = (e as Error).message;
  } finally {
    if (requestVersion === version) busy.value = false;
  }
}
function choose(option: string) {
  if (disabled.value) return;
  answer.value = option;
  if (choiceOnly.value) void submit();
  else void nextTick(() => editor.value?.focus());
}
function skip() {
  if (canSkip.value) void submit('这个问题暂时跳过，请继续处理其余可推进的工作。');
}
function keydown(event: KeyboardEvent) {
  if (props.question.input === 'editor' && !event.ctrlKey && !event.metaKey) return;
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault();
    void submit();
  }
}
function appendVoice(text: string) {
  if (disabled.value) return;
  answer.value = (answer.value + (answer.value ? '\n' : '') + text).slice(0, 8000);
  void nextTick(() => editor.value?.focus());
}
</script>
<template>
  <section ref="element" class="agent-question" :class="{ 'tool-permission': question.kind === 'permission', 'information-question': question.kind !== 'permission', collapsed }" :aria-label="question.kind === 'permission' ? '操作授权' : '问题'">
    <ToolPermissionCard v-if="question.kind === 'permission'" :question="question" :tool="tool" :busy="busy" :disabled="disabled" :selected="answer" :error="error" :submitted="submitted" :remaining="remaining" :read-only="readOnly" @choose="choose" />
    <template v-else>
    <div class="question-heading">
      <Icon name="MessageCircleQuestion" :size="16" /><span>{{ question.kind === 'extension' ? '插件答复' : '问题' }}</span>
      <span v-if="collapsed" class="question-summary">{{ question.title }}</span>
      <small v-if="remaining !== undefined">{{ remaining === 0 ? '已过期' : `${remaining} 秒后关闭` }}</small>
      <button v-if="!readOnly" class="question-toggle" type="button" :disabled="busy" :aria-label="collapsed ? '展开问题' : '收起问题'" :title="collapsed ? '展开问题' : '收起问题，稍后答复'" :aria-expanded="!collapsed" @click="collapsed = !collapsed">
        <template v-if="collapsed">展开<Icon name="ChevronDown" :size="14" /></template><Icon v-else name="X" :size="16" />
      </button>
    </div>
    <template v-if="!collapsed">
    <p class="question-title">{{ question.title }}</p>
    <form v-if="!readOnly" @submit.prevent="submit()" :aria-busy="busy">
      <div v-if="question.options.length" class="question-options">
        <button
          v-for="(option, index) in question.options"
          :key="index"
          type="button"
          :class="{ selected: answer === option }"
          :aria-pressed="answer === option"
          :disabled="disabled"
          @click="choose(option)"
        >
          <span class="question-option-number" aria-hidden="true">{{ index + 1 }}</span><span class="question-option-text">{{ option }}</span><Icon v-if="answer === option" name="Check" :size="15" class="question-option-check" />
        </button>
      </div>
      <div v-if="!choiceOnly && !submitted" class="question-reply">
        <Icon name="Pencil" :size="17" class="question-edit-icon" />
        <textarea
          ref="editor"
          v-model="answer"
          aria-label="答复 Agent"
          :aria-invalid="!!error"
          :placeholder="question.placeholder || (question.options.length ? '选择一项，或补充你的想法…' : '输入你的答复…')"
          rows="1"
          maxlength="8000"
          :disabled="disabled"
          @keydown="keydown"
        />
        <div class="question-actions">
          <VoiceInput v-if="!disabled" :key="taskId + ':' + question.id" @text="appendVoice" />
          <button v-if="canSkip" type="button" class="question-skip" :disabled="disabled" @click="skip">跳过</button>
          <button type="submit" class="question-send" :disabled="disabled || !answer.trim()"><Icon v-if="busy" name="LoaderCircle" :size="14" class="animate-spin" />{{ busy ? '发送中' : '发送' }}</button>
        </div>
      </div>
      <p v-if="submitted" class="question-status" role="status"><Icon name="Check" :size="15" />已发送，正在继续…</p>
      <p v-else-if="remaining === 0" class="question-status" role="status">问题已过期，等待 Agent 更新。</p>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    </form>
    <small v-else class="question-readonly">等待任务发起人答复</small>
    </template>
    </template>
  </section>
</template>
<style scoped>
.agent-question.tool-permission { margin: 8px 0 12px; border: 0; padding: 0; background: transparent; }
.information-question {
  width: 100%; min-width: 0; margin: 16px 0; padding: 16px 12px 12px;
  border: 1px solid var(--z-border-strong); border-radius: 16px; background: var(--wb-surface);
  box-shadow: 0 4px 16px -4px rgba(15, 17, 21, 0.06);
  color: var(--wb-text); animation: question-in .2s var(--wb-ease-out);
}
.question-heading { display: flex; align-items: center; gap: 8px; min-height: 28px; padding: 0 10px; color: var(--wb-secondary); font-size: 13px; line-height: 20px; }
.question-heading > svg, .question-heading > span:first-of-type { flex-shrink: 0; }
.question-heading small { margin-left: auto; font-size: 11px; font-variant-numeric: tabular-nums; color: var(--wb-tertiary); white-space: nowrap; }
.question-toggle { display: flex; align-items: center; justify-content: center; gap: 4px; margin-left: auto; padding: 4px; min-width: 28px; height: 28px; border: 0; border-radius: 8px; background: transparent; color: var(--wb-tertiary); font-size: 12px; white-space: nowrap; }
.question-heading small + .question-toggle { margin-left: 2px; }
.question-toggle:hover:not(:disabled) { background: var(--wb-hover); color: var(--wb-text); }
.question-title { margin: 15px 10px 12px; font-size: 14px; font-weight: 500; line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; }
.question-options { display: grid; gap: 4px; margin: 0 0 8px; }
.question-options > button { display: flex; align-items: flex-start; gap: 10px; width: 100%; min-width: 0; padding: 8px 10px; border: 0; border-radius: 10px; background: transparent; color: var(--wb-text); text-align: left; font-size: 14px; line-height: 24px; transition: background .15s; }
.question-options > button:hover:not(:disabled) { background: var(--wb-panel); }
.question-options > button.selected { background: var(--z-accent-soft); }
.question-option-number { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; min-width: 24px; height: 24px; padding: 0 5px; border: 1px solid var(--wb-line); border-radius: 6px; background: var(--wb-panel); color: var(--wb-secondary); font-size: 13px; font-variant-numeric: tabular-nums; }
.selected .question-option-number { border-color: var(--z-accent-line); color: var(--z-link); background: var(--wb-canvas); }
.question-option-text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.question-option-check { flex-shrink: 0; margin-top: 4px; color: var(--z-link); }
.question-reply { display: flex; align-items: flex-end; gap: 8px; padding: 7px 10px; min-height: 48px; border: 1px solid var(--wb-line); border-radius: 12px; background: var(--wb-input); transition: border-color .15s, box-shadow .15s; }
.question-reply:focus-within { border-color: var(--z-focus-line); box-shadow: 0 0 0 2px var(--z-focus-ring); }
.question-edit-icon { flex-shrink: 0; margin: 8px 2px 8px 3px; color: var(--wb-tertiary); }
.question-reply textarea { display: block; flex: 1; min-width: 0; width: 100%; height: auto; min-height: 34px; max-height: min(180px, 26dvh); field-sizing: content; padding: 5px 0; border: 0; border-radius: 0; outline: none; box-shadow: none; background: transparent; color: var(--wb-text); font: inherit; font-size: 14px; line-height: 24px; resize: none; overflow-y: auto; overscroll-behavior: contain; }
.question-reply textarea::placeholder { color: var(--wb-tertiary); }
.question-actions { display: flex; align-items: center; flex-shrink: 0; gap: 8px; min-height: 34px; }
.question-actions :deep(.mic) { width: 30px; height: 32px; border: 0; border-radius: 50%; background: transparent; color: var(--wb-text); }
.question-actions :deep(.mic:hover) { background: var(--wb-hover); }
.question-actions :deep(.mic.media-recording) { color: var(--z-danger); background: var(--z-danger-soft); }
.question-skip, .question-send { display: inline-flex; justify-content: center; align-items: center; gap: 5px; min-height: 32px; padding: 4px 12px; border-radius: 8px; font-size: 12.5px; line-height: 20px; white-space: nowrap; }
.question-skip { border: 1px solid var(--z-border-strong); background: var(--wb-surface); color: var(--wb-text); }
.question-skip:hover:not(:disabled) { background: var(--wb-hover); }
.question-send { border: 1px solid transparent; background: var(--wb-primary); color: var(--wb-on-primary); font-weight: 500; }
.question-send:hover:not(:disabled) { opacity: .85; }
button:disabled { cursor: default; opacity: .5; }
button:focus-visible { outline: 2px solid var(--z-focus-line); outline-offset: 2px; }
.question-status { display: flex; align-items: center; gap: 6px; margin: 10px; color: var(--wb-secondary); font-size: 12px; }
.question-readonly { display: block; margin: 0 10px 8px; color: var(--wb-tertiary); font-size: 12px; }
.form-error { margin: 8px 10px 2px; font-size: 12px; overflow-wrap: anywhere; }
.collapsed { padding-top: 10px; border-radius: 16px; }
.question-summary { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
@media (max-width: 480px) {
  .information-question { padding: 12px 8px 8px; border-radius: 18px; }
  .question-heading { padding: 0 6px; }
  .question-title { margin: 10px 6px; }
  .question-options > button { padding: 7px 6px; }
  .question-reply { gap: 5px; padding: 6px; }
  .question-edit-icon { display: none; }
  .question-actions { gap: 4px; }
  .question-skip, .question-send { padding: 4px 9px; }
}
@keyframes question-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .information-question { animation: none; } .question-options > button, .question-reply { transition: none; } }
</style>
