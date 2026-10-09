<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue';
import MarkdownIt from 'markdown-it';
import DOMPurify from 'dompurify';
import MarkdownCode from './MarkdownCode.vue';
import { highlightCode } from '@/lib/code-highlight';
import { copyText } from '@/lib/clipboard';
import { vStableHtml } from '@/lib/stable-html';
const props = defineProps<{ text: string; streaming?: boolean }>();
const displayed = ref(props.text);
let timer: ReturnType<typeof setTimeout> | undefined;
watch(() => [props.text, props.streaming], () => {
  if (!props.streaming) { clearTimeout(timer); timer = undefined; displayed.value = props.text; }
  else if (!timer) timer = setTimeout(() => { displayed.value = props.text; timer = undefined; }, 45);
});
onBeforeUnmount(() => clearTimeout(timer));
const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true });
// Models occasionally wrap a real artifact download route in inline code.
// Keep that exact local route usable; arbitrary code and external URLs retain
// their normal code rendering, and the download endpoint still enforces access.
const renderInlineCode = markdown.renderer.rules.code_inline!;
markdown.renderer.rules.code_inline = (tokens, index, options, env, self) => {
  const code = renderInlineCode(tokens, index, options, env, self);
  const url = tokens[index]!.content;
  return /^\/api\/files\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/download$/i.test(url)
    ? `<a href="${url}" download>${code}</a>` : code;
};
const copyTimers = new Set<ReturnType<typeof setTimeout>>();
// Fences inside lists/quotes retain the same controls as top-level code.
markdown.renderer.rules.fence = (tokens, index) => {
  const token = tokens[index]!, language = token.info.trim().split(/\s+/)[0] || '';
  return `<div class="code-block"><div class="code-heading"><span>${markdown.utils.escapeHtml(language || '代码')}</span><button type="button" class="code-copy" data-nested-code aria-label="复制代码">复制代码</button></div><pre tabindex="0"><code class="hljs">${highlightCode(token.content, language)}</code></pre></div>`;
};
async function copyNested(event: MouseEvent) {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-nested-code]');
  const source = button?.closest('.code-block')?.querySelector('code')?.textContent;
  if (!button || source == null) return;
  const label = (value: string) => { button.textContent = value; button.setAttribute('aria-label', value); };
  label('复制中…');
  try { await copyText(source); label('已复制'); } catch { label('复制失败'); }
  const timer = setTimeout(() => { label('复制代码'); copyTimers.delete(timer); }, 1800);
  copyTimers.add(timer);
}
onBeforeUnmount(() => { for (const timer of copyTimers) clearTimeout(timer); });
markdown.renderer.rules.table_open = () => '<div class="markdown-table-scroll" tabindex="0" role="region" aria-label="表格"><table>';
markdown.renderer.rules.table_close = () => '</table></div>';
// Independent blocks keep completed DOM, selection, focus and scroll during streaming.
const blocks = computed(() => {
  const env = {}, tokens = markdown.parse(displayed.value, env);
  const result: { key: string; source?: string; language?: string; html?: string }[] = [];
  for (let index = 0; index < tokens.length;) {
    const token = tokens[index]!, start = index++;
    if (token.nesting === 1) {
      let depth = 1;
      while (index < tokens.length && depth) depth += tokens[index++]!.nesting;
    }
    const key = (token.map?.[0] ?? start) + ':' + token.type;
    if (token.type === 'fence' || token.type === 'code_block') result.push({ key, source: token.content, language: token.info.trim().split(/\s+/)[0] || '' });
    else result.push({ key, html: DOMPurify.sanitize(markdown.renderer.render(tokens.slice(start, index), markdown.options, env), { FORBID_TAGS: ['img'] }) });
  }
  return result;
});
</script>
<template>
  <div class="markdown-body" @click="copyNested">
    <template v-for="block in blocks" :key="block.key">
      <MarkdownCode v-if="block.source !== undefined" :source="block.source" :language="block.language || ''" />
      <div v-else class="markdown-segment" v-stable-html="block.html || ''" />
    </template>
  </div>
</template>
<style scoped>
.markdown-segment { display: contents; }
.markdown-segment:first-child :deep(> :first-child) { margin-top: 0; }
.markdown-segment:last-child :deep(> :last-child) { margin-bottom: 0; }
</style>
