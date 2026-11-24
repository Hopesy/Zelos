<script setup lang="ts">
import { computed, inject, watch } from 'vue';
import ActivityLabel from './ActivityLabel.vue';
import MarkdownText from './MarkdownText.vue';
import { extensionDisplayKey } from '@/lib/extension-presentation';
import { useReplyPreference } from '@/lib/reply-disclosure';
import type { MessageBlock } from '@/lib/message-frames';

const props = defineProps<{ block: MessageBlock; frameId: string; active?: boolean }>();
const display = inject(extensionDisplayKey, undefined);
const expanded = useReplyPreference(() => `reasoning:${props.frameId}:${props.block.index}`, false);
const hasContent = computed(() => !!(props.block.text?.trim() || props.block.truncated));
const open = computed(() => hasContent.value && expanded.value);
const thinking = computed(() => !!props.active && !props.block.unavailable);
watch(thinking, (value, previous) => { if (previous && !value) expanded.value = false; });
const title = computed(() => props.block.unavailable && !hasContent.value
  ? display?.value.hiddenThinkingLabel || '模型未提供可展示的推理内容'
  : thinking.value ? '正在思考' : '模型思考');
</script>
<template>
  <section class="reasoning-block" :class="{ 'is-thinking': thinking }">
    <button v-if="hasContent" type="button" class="reasoning-heading" :aria-expanded="open" :aria-controls="`reasoning-${frameId}-${block.index}`" @click="expanded = !expanded">
      <Icon name="Brain" :size="14" aria-hidden="true" />
      <ActivityLabel :text="title" :active="thinking" :identity="`${frameId}:${block.index}`" />
      <Icon name="ChevronRight" :size="12" class="reasoning-chevron" :class="{ rotated: open }" aria-hidden="true" />
    </button>
    <div v-else class="reasoning-heading">
      <Icon name="Brain" :size="14" aria-hidden="true" />
      <ActivityLabel :text="title" :active="thinking" :identity="`${frameId}:${block.index}`" />
    </div>
    <div v-if="open" :id="`reasoning-${frameId}-${block.index}`" class="reasoning-content">
      <MarkdownText v-if="block.text" :text="block.text" :streaming="thinking" />
      <p v-if="block.truncated" class="reasoning-notice">展示内容已截断。</p>
    </div>
  </section>
</template>
<style scoped>
.reasoning-block { margin:4px 0 10px; min-width:0; color:var(--wb-secondary); }
.reasoning-heading { display:flex; align-items:center; gap:7px; max-width:100%; min-height:28px; font-size:12px; line-height:20px; text-align:left; border-radius:4px; }
.reasoning-heading > svg { flex-shrink:0; color:var(--wb-tertiary); }
button.reasoning-heading:hover { color:var(--wb-text); }
button.reasoning-heading:focus-visible { outline:2px solid var(--wb-tertiary); outline-offset:3px; }
.reasoning-chevron { opacity:0; transition:opacity 160ms ease,transform 180ms ease; }
.reasoning-heading:hover .reasoning-chevron,.reasoning-heading:focus-visible .reasoning-chevron { opacity:.65; }
.reasoning-chevron.rotated { transform:rotate(90deg); }
.reasoning-content { margin:6px 0 10px 6px; padding:2px 0 2px 13px; border-left:1.5px solid var(--z-border-strong); color:var(--wb-secondary); }
.reasoning-content :deep(.markdown-body) { font-size:12px; }
.reasoning-content :deep(.markdown-body > :first-child) { margin-top:0; }
.reasoning-content :deep(.markdown-body > :last-child) { margin-bottom:0; }
.reasoning-notice { margin-top:6px; font-size:11px; color:var(--wb-tertiary); }
@media(prefers-reduced-motion:reduce) { .reasoning-chevron { transition:none; } }
</style>
