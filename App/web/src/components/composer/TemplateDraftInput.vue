<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { appendTemplate } from "@/lib/task-scenes";
const props = defineProps<{
  modelValue: string;
  preview?: string;
  replacePreview?: boolean;
  placeholder: string;
  disabled?: boolean;
  readonly?: boolean;
  completion?: { open: boolean; listId: string; activeId?: string };
}>();
const emit = defineEmits<{
  "update:modelValue": [value: string];
  dismissPreview: [];
  keydown: [event: KeyboardEvent];
  composing: [value: boolean];
}>();
const input = ref<HTMLTextAreaElement | null>(null);
const previewText = computed(() =>
  props.preview
    ? appendTemplate(props.replacePreview ? '' : props.modelValue, props.preview)
    : props.modelValue,
);
const previewSuffix = computed(() =>
  previewText.value.slice(props.replacePreview ? 0 : props.modelValue.length),
);
async function edit() {
  emit("dismissPreview");
  await nextTick();
  input.value?.focus();
}
defineExpose({ focus: () => input.value?.focus() });
</script>
<template>
  <div class="template-draft" :class="{ 'is-previewing': !!preview }">
    <div class="draft-size" aria-hidden="true">
      {{ previewText || " " }}<br />
    </div>
    <textarea
      ref="input"
      class="template-textarea"
      :value="modelValue"
      aria-label="任务内容"
      :placeholder="placeholder"
      :disabled="disabled"
      :readonly="readonly"
      aria-autocomplete="list"
      :aria-expanded="completion?.open"
      :aria-controls="completion?.open ? completion.listId : undefined"
      :aria-activedescendant="completion?.open ? completion.activeId : undefined"
      @input="
        emit('dismissPreview');
        emit('update:modelValue', ($event.target as HTMLTextAreaElement).value);
      "
      @compositionstart="emit('composing', true)"
      @compositionend="emit('composing', false)"
      @keydown="
        emit('dismissPreview');
        emit('keydown', $event);
      "
    />
    <div
      v-if="preview"
      class="template-preview"
      role="note"
      aria-label="模板预览，尚未填入草稿"
      @click="edit"
    >
      <span>{{ replacePreview ? '' : modelValue }}</span
      ><span class="preview-text">{{ previewSuffix }}</span>
    </div>
  </div>
</template>
<style scoped>
.template-draft {
  position: relative;
  min-width: 0;
  flex: 1;
  min-height: 94px;
}
.draft-size,
.template-textarea,
.template-preview {
  box-sizing: border-box;
  padding: 14px 16px 8px;
  font: inherit;
  font-size: 14px;
  line-height: 22px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  tab-size: 4;
}
.draft-size {
  visibility: hidden;
  min-height: 94px;
  max-height: var(--composer-editor-max-height, min(180px, 26dvh));
  overflow: hidden;
}
.template-textarea,
.template-preview {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  min-height: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--wb-text);
  overflow: auto;
}
.template-textarea {
  resize: none;
  outline: none;
  box-shadow: none;
}
.template-textarea::placeholder {
  color: var(--wb-tertiary);
}
.template-preview {
  z-index: 1;
  background: var(--wb-input);
  cursor: text;
}
.preview-text {
  color: var(--wb-tertiary);
}
.template-textarea:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
</style>
