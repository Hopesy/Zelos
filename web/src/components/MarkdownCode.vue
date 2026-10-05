<script setup lang="ts">
import { computed, ref, onBeforeUnmount } from 'vue';
import DOMPurify from 'dompurify';
import { highlightCode } from '@/lib/code-highlight';
import { copyText } from '@/lib/clipboard';
import { vStableHtml } from '@/lib/stable-html';
const props = defineProps<{ source: string; language: string }>();
const label = ref('复制代码');
let timer: ReturnType<typeof setTimeout> | undefined;
const code = computed(() => DOMPurify.sanitize(highlightCode(props.source, props.language)));
async function copy() {
  clearTimeout(timer); label.value = '复制中…';
  try { await copyText(props.source); label.value = '已复制'; }
  catch { label.value = '复制失败'; }
  timer = setTimeout(() => label.value = '复制代码', 1800);
}
onBeforeUnmount(() => clearTimeout(timer));
</script>
<template>
  <div class="code-block">
    <div class="code-heading"><span>{{ language || '代码' }}</span><button type="button" class="code-copy" data-copy-code :aria-label="label" @click="copy">{{ label }}</button></div>
    <pre tabindex="0"><code class="hljs" v-stable-html="code" /></pre>
  </div>
</template>
