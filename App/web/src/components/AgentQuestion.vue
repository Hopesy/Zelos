<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount, nextTick } from "vue";
import { useRoute } from 'vue-router';
import { useNotifications } from '@/stores/notifications';
import { useNoticeVisibility } from '@/lib/notification-visibility';
import { post } from "@/lib/api";
import type { AgentToolView, ExecutionState } from '@/lib/agent-types';
import ToolPermissionCard from './ToolPermissionCard.vue';
const props = defineProps<{
  taskId: string;
  question: NonNullable<ExecutionState['question']>;
  readOnly?: boolean;
  tool?: AgentToolView;
}>();
const emit = defineEmits<{ answered: [] }>();
const element = ref<HTMLElement | null>(null), route = useRoute(), notices = useNotifications();
useNoticeVisibility(element, () => props.readOnly ? undefined : {taskId:props.taskId,questionId:props.question.id});
watch(() => [element.value,route.query.question,props.question.id], async () => {
  if (element.value && route.query.question === props.question.id) {
    await nextTick(); element.value?.scrollIntoView({block:'center',behavior:'instant'});
  }
}, {flush:'post'});
const answer = ref(""),
  busy = ref(false),
  submitted = ref(false),
  error = ref("");
const choiceOnly = computed(() => props.question.kind === 'permission' || ['select', 'confirm'].includes(props.question.input || ''));
const now = ref(Date.now());
const timer = setInterval(() => { if (props.question.expiresAt) now.value = Date.now(); }, 1000);
onBeforeUnmount(() => clearInterval(timer));
const remaining = computed(() => props.question.expiresAt ? Math.max(0, Math.ceil((props.question.expiresAt - now.value) / 1000)) : undefined);
watch(
  () => props.question.id,
  () => {
    answer.value = props.question.prefill || "";
    error.value = "";
    submitted.value = false;
  }, { immediate: true },
);
async function submit() {
  if (!answer.value.trim() || busy.value || submitted.value || props.readOnly || remaining.value === 0) return;
  const questionId = props.question.id;
  busy.value = true;
  error.value = "";
  try {
    await post(`/tasks/${props.taskId}/answer`, {
      questionId,
      answer: props.question.kind === 'extension' ? answer.value : answer.value.trim(),
    });
    if (props.question.id === questionId) submitted.value = true;
    emit("answered");
    void notices.refresh();
  } catch (e) {
    if (props.question.id === questionId) error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <section ref="element" class="agent-question" :class="{ 'tool-permission': question.kind === 'permission', 'information-question': question.kind !== 'permission' }">
    <ToolPermissionCard v-if="question.kind === 'permission'" :question="question" :tool="tool" :busy="busy" :disabled="busy || submitted || !!readOnly || remaining === 0" :selected="answer" :error="error" :submitted="submitted" :remaining="remaining" :read-only="readOnly" @choose="answer = $event; submit()" />
    <template v-else>
    <div class="question-heading">
      <Icon name="MessageCircleQuestion" :size="16" /><span
        >{{ question.kind === 'extension' ? '插件答复' : '补充信息' }}</span
      ><small v-if="remaining !== undefined">{{ `${remaining} 秒后关闭` }}</small>
    </div>
    <p>{{ question.title }}</p>
    <form v-if="!readOnly" @submit.prevent="submit">
      <div v-if="question.options.length" class="question-options">
        <button
          v-for="option in question.options"
          :key="option"
          type="button"
          :class="{ selected: answer === option }"
          :aria-pressed="answer === option"
          :disabled="busy"
          @click="answer = option; if (choiceOnly) submit()"
        >
          <span>{{ option }}</span><Icon name="Check" :size="14" class="question-option-check" :class="{ visible: answer === option }" />
        </button>
      </div>
      <div v-if="!choiceOnly" class="question-reply">
        <textarea
          v-model="answer"
          aria-label="答复 Agent"
          :placeholder="question.placeholder || (question.options.length ? '选择一项，或输入补充说明…' : '输入补充说明…')"
          rows="2"
          maxlength="8000"
          :disabled="busy"
        />
        <div class="question-footer">
          <Button size="sm" :disabled="busy || !answer.trim()" type="submit"
            >{{ busy ? "正在继续…" : "答复并继续" }}<Icon :name="busy ? 'LoaderCircle' : 'ArrowUp'" :size="14" />
          </Button>
        </div>
      </div>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    </form>
    <small v-else class="muted">等待任务发起人答复</small>
    </template>
  </section>
</template>
<style scoped>
.agent-question.tool-permission { margin: 8px 0 12px; border: 0; padding: 0; background: transparent; }
.tool-permission .question-options { display: flex; flex-wrap: wrap; margin-bottom: 0; }
.agent-question.tool-permission > p { margin: 9px 0; font-size: 13px; }
.question-options button:disabled { opacity: .5; cursor: wait; }
.question-options button:focus-visible { outline: 2px solid var(--wb-brand); outline-offset: 2px; }
.agent-question {
  margin: 22px 0;
  padding: 20px;
  border: 1px solid color-mix(in srgb, var(--wb-brand) 24%, var(--wb-line));
  border-radius: 14px;
  background: var(--wb-panel);
  animation: question-in 0.3s var(--wb-ease-out);
}
.question-heading {
  display: flex;
  align-items: center;
  gap: 9px;
  color: var(--wb-brand);
  font-size: 13px;
  font-weight: 550;
}
.question-heading small {
  margin-left: auto;
  font-size: 10px;
  color: var(--wb-tertiary);
  font-weight: 400;
}
.agent-question > p {
  font-size: 14px;
  line-height: 1.8;
  margin: 14px 0;
  white-space: pre-wrap;
}
.question-options {
  display: grid;
  gap: 7px;
  margin: 12px 0;
}
.question-options button {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  text-align: left;
  padding: 10px 13px;
  border: 1px solid var(--wb-line);
  border-radius: 8px;
  font-size: 12px;
  background: var(--wb-surface);
  transition:
    border-color 0.15s,
    background 0.15s;
}
.question-options button.selected {
  border-color: var(--wb-brand);
  background: color-mix(in srgb, var(--wb-brand) 6%, var(--wb-surface));
}
.question-option-check { flex-shrink: 0; visibility: hidden; }
.question-option-check.visible { visibility: visible; }
.tool-permission .question-option-check:not(.visible) { display: none; }
.agent-question textarea {
  display: block;
  resize: vertical;
  width: 100%;
  padding: 11px;
  border: 1px solid var(--wb-line);
  border-radius: 8px;
  font-size: 12px;
  line-height: 1.7;
  background: var(--wb-surface);
}
.question-footer {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}
.question-footer > span {
  flex: 1;
  color: var(--wb-tertiary);
  font-size: 11px;
}
.agent-question.information-question {
  width: 100%;
  max-width: 640px;
  margin: 14px 0;
  padding: 12px 14px;
  border: 1px solid var(--wb-line);
  border-radius: 10px;
  background: var(--wb-canvas);
}
.information-question .question-heading { gap: 6px; color: var(--wb-secondary); font-size: 12px; line-height: 18px; }
.information-question .question-heading > svg { color: var(--wb-secondary); }
.information-question .question-heading small { flex: none; margin-left: auto; width: auto; font-size: 11px; font-variant-numeric: tabular-nums; }
.agent-question.information-question > p { margin: 8px 0 10px; font-size: 14px; line-height: 1.6; overflow-wrap: anywhere; }
.information-question .question-options { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 10px; }
.information-question .question-options:last-child { margin-bottom: 0; }
.information-question .question-options button { align-items: center; gap: 8px; min-width: 0; max-width: 100%; min-height: 32px; padding: 5px 9px; border-radius: 6px; font-size: 13px; line-height: 20px; background: var(--wb-canvas); }
.information-question .question-options button > span { min-width: 0; overflow-wrap: anywhere; }
.information-question .question-options button:hover:not(:disabled):not(.selected) { background: var(--wb-hover); }
.information-question .question-options button.selected { border-color: var(--z-accent-line); background: var(--z-accent-soft); color: var(--z-link); }
.information-question .question-reply { padding: 8px; border: 1px solid var(--wb-line); border-radius: 8px; background: var(--wb-input); }
.information-question textarea { min-height: 40px; max-height: 180px; padding: 0 2px; border: 0; border-radius: 0; outline: none; box-shadow: none; background: transparent; color: var(--wb-text); font-size: 13px; line-height: 20px; resize: vertical; }
.information-question textarea::placeholder { color: var(--wb-tertiary); }
.information-question .question-footer { justify-content: flex-end; margin-top: 4px; }
.information-question .question-footer > button { height: 28px; border-radius: 6px; font-size: 12px; }
.information-question .form-error { margin-top: 8px; font-size: 12px; }
@media (max-width: 420px) {
  .agent-question.information-question { padding: 11px 12px; }
}
@keyframes question-in {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .agent-question {
    animation: none;
  }
  .question-options button {
    transition: none;
  }
}
</style>
