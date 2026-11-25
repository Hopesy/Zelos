<script setup lang="ts">
import type { DocumentReviewView } from '@/lib/agent-types';
defineProps<{ reviews: DocumentReviewView[] }>();
defineEmits<{ open: [id: string] }>();
</script>
<template>
  <div class="document-reviews">
    <div v-for="review in reviews" :key="review.source" class="document-review">
      <div class="review-heading">
        <Icon :name="review.passed ? 'Image' : 'CircleAlert'" :size="13" :class="{ 'review-error': !review.passed }" />
        <b :title="review.source">{{ review.source === 'workspace-preview' ? '网页首屏' : review.source.split(/[\\/]/).at(-1) }}</b>
        <span>{{ review.passed ? review.totalPages ? (review.renderedPages?.length || 0) + '/' + review.totalPages + ' 页已渲染' : '已渲染' : review.rendered ? '发现问题' : '渲染未完成' }}</span>
      </div>
      <p v-if="review.error" class="review-error">{{ review.error }}</p>
      <p v-if="review.viewports?.some(view => view.overflow)" class="review-error">存在横向溢出</p>
      <p v-for="(error, index) in review.errors" :key="index" class="review-error">{{ error }}</p>
      <div v-if="review.files?.length" class="review-pages">
        <button v-for="(file, index) in review.files" :key="file.id" type="button" @click="$emit('open', file.id)">
          <Icon :name="review.viewports?.length ? review.viewports[index]?.name === 'mobile' ? 'Smartphone' : 'Monitor' : 'Image'" :size="12" />
          {{ review.viewports?.length ? review.viewports[index]?.name === 'mobile' ? '手机截图' : review.viewports[index]?.name === 'desktop' ? '桌面截图' : review.viewports[index]?.name || file.name : '第 ' + (review.renderedPages?.[index] ?? index + 1) + ' 页' }}
        </button>
      </div>
    </div>
  </div>
</template>
<style scoped>
.document-reviews { display: grid; gap: 10px; padding: 5px 0; }
.review-heading { display: flex; gap: 7px; align-items: center; color: var(--wb-secondary); }
.review-heading > svg { flex-shrink: 0; color: var(--wb-tertiary); }
b { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 500; }
.review-heading span { flex-shrink: 0; padding: 1px 6px; border: 1px solid var(--wb-line); border-radius: 4px; background: var(--wb-panel); font-variant-numeric: tabular-nums; }
span, p { font-size: 11px; color: var(--wb-tertiary); }
p { margin-top: 4px; line-height: 1.6; }
.review-error, .review-heading > .review-error { color: var(--destructive); overflow-wrap: anywhere; }
.review-pages { display: flex; gap: 4px 12px; flex-wrap: wrap; margin: 4px 0 0 20px; }
button { display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; font-size: 11px; color: var(--wb-secondary); border: 1px solid var(--wb-line); border-radius: 5px; background: var(--wb-surface); transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease; }
button:hover { color: var(--wb-text); background: var(--wb-hover); border-color: var(--z-border-strong); }
button:focus-visible { outline: 2px solid var(--wb-primary); outline-offset: 2px; }
</style>
