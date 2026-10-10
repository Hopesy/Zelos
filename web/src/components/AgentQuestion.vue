<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount, nextTick } from "vue";
import { useRoute } from 'vue-router';
import { useNotifications } from '@/stores/notifications';
import { useNoticeVisibility } from '@/lib/notification-visibility';
import { post } from "@/lib/api";
import type { ExecutionState } from '@/lib/agent-types';
const props = defineProps<{
  taskId: string;
  question: NonNullable<ExecutionState['question']>;
  readOnly?: boolean;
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
  }, { immediate: true },
);
async function submit() {
  if (!answer.value.trim() || busy.value || props.readOnly) return;
  busy.value = true;
  error.value = "";
  try {
    await post(`/tasks/${props.taskId}/answer`, {
      questionId: props.question.id,
      answer: props.question.kind === 'extension' ? answer.value : answer.value.trim(),
    });
    emit("answered");
    void notices.refresh();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <section ref="element" class="agent-question" :class="{ 'tool-permission': question.kind === 'permission' }">
    <div class="question-heading">
      <Icon name="MessageCircleQuestion" :size="20" /><span
        >{{ question.kind === 'permission' ? '需要你的操作许可' : question.kind === 'extension' ? '插件需要你的答复' : '需要你补充一点信息' }}</span
      ><small>{{ remaining === undefined ? '进度已保存' : `${remaining} 秒后关闭` }}</small>
    </div>
    <p>{{ question.title }}</p>
    <small v-if="question.kind === 'permission'" class="muted">{{ question.tool === 'mcp_call' ? '总是允许仅限本对话中当前 MCP 服务的当前工具。' : '总是允许：本对话内后续同类工具不再询问。' }}</small>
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
          {{ question.kind === 'permission' ? option.replace('本次操作', option.startsWith('拒绝') ? '' : '本次') : option }}<Icon v-if="answer === option" name="Check" :size="14" />
        </button>
      </div>
      <textarea
        v-if="!choiceOnly"
        v-model="answer"
        aria-label="答复 Agent"
        :placeholder="question.placeholder || '选择上面的选项，或直接写下你的答复…'"
        rows="3"
        maxlength="8000"
        :disabled="busy"
      />
      <div v-if="!choiceOnly" class="question-footer">
        <span>答复后将继续当前任务</span
        ><Button size="sm" :disabled="busy || !answer.trim()" type="submit"
          >{{ busy ? "正在继续…" : "答复并继续"
          }}<Icon name="ArrowUp" :size="14"
        /></Button>
      </div>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    </form>
    <small v-else class="muted">等待任务发起人答复</small>
  </section>
</template>
<style scoped>
.agent-question.tool-permission { margin: 8px 0 0; border: 1px solid var(--wb-line); border-radius: 12px; padding: 14px 16px; }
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
