<script setup lang="ts">
import type { DocumentReviewView } from "@/lib/agent-types";
defineProps<{ reviews: DocumentReviewView[] }>();
defineEmits<{ open: [id: string] }>();
</script>
<template>
  <div class="document-reviews">
    <div v-for="review in reviews" :key="review.source" class="document-review">
      <div class="review-heading"><Icon :name="review.passed ? 'FileImage' : 'CircleAlert'" :size="14" /><b :title="review.source">{{ review.source.split(/[\\/]/).at(-1) }}</b><span>{{ review.passed ? '页面已渲染' : '渲染未完成' }}</span></div>
      <p v-if="!review.passed">{{ review.error }}</p>
      <template v-else>
        <p>已渲染 {{ review.renderedPages?.length || 0 }} / {{ review.totalPages }} 页 · {{ review.visualInput ? '图片已提供给视觉模型' : '当前模型未启用视觉' }}</p>
        <div class="review-pages"><button v-for="(file, index) in review.files" :key="file.id" @click="$emit('open', file.id)"><Icon name="Image" :size="12" />第 {{ review.renderedPages?.[index] }} 页</button></div>
      </template>
    </div>
  </div>
</template>
<style scoped>
.document-reviews { display: grid; gap: 8px; margin-top: 12px; }
.document-review { border: 1px solid var(--wb-line); border-radius: 9px; padding: 11px 12px; }
.review-heading { display: flex; gap: 7px; align-items: center; color: var(--wb-secondary); }
b { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 500; }
span, p { font-size: 11px; color: var(--wb-tertiary); }
p { margin-top: 7px; line-height: 1.6; }
.review-pages { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 9px; }
button { display: inline-flex; align-items: center; gap: 5px; padding: 5px 8px; border: 1px solid var(--wb-line); border-radius: 6px; font-size: 11px; color: var(--wb-secondary); transition: background 150ms; }
button:hover { background: var(--z-hover-soft); }
button:focus-visible { outline: 2px solid var(--wb-primary); outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { button { transition: none; } }
</style>
