<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from "vue";
import MarkdownIt from "markdown-it";
import DOMPurify from "dompurify";
import { highlightCode } from '@/lib/code-highlight';
const props = defineProps<{ text: string; streaming?: boolean }>();
const displayed = ref(props.text);
const copyState = ref<Record<number, string>>({});
let frame: ReturnType<typeof setTimeout> | undefined;
watch(
  () => [props.text, props.streaming],
  () => {
    if (!props.streaming) {
      clearTimeout(frame);
      frame = undefined;
      displayed.value = props.text;
    } else if (!frame)
      frame = setTimeout(() => {
        displayed.value = props.text;
        frame = undefined;
      }, 45);
  },
);
onBeforeUnmount(() => clearTimeout(frame));
const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true });
const escape = markdown.utils.escapeHtml;
const highlighted = new Map<number, { language: string; source: string; html: string }>();
markdown.renderer.rules.fence = (tokens, index) => {
  const token = tokens[index]!;
  const language = token.info.trim().split(/\s+/)[0] || '';
  const label = copyState.value[index] || "复制代码";
  let code = highlighted.get(index);
  if (!code || code.language !== language || code.source !== token.content) {
    code = { language, source: token.content, html: highlightCode(token.content, language) };
    if (highlighted.size > 128) highlighted.clear();
    highlighted.set(index, code);
  }
  return `<div class="code-block"><div class="code-heading"><span>${escape(language || '代码')}</span><button type="button" class="code-copy" data-copy-code="${index}" aria-label="${label}">${label}</button></div><pre tabindex="0"><code class="hljs">${code.html}</code></pre></div>`;
};
markdown.renderer.rules.table_open = () =>
  '<div class="markdown-table-scroll" tabindex="0" role="region" aria-label="表格"><table>';
markdown.renderer.rules.table_close = () => "</table></div>";
async function copyCode(event: MouseEvent) {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>(
    "[data-copy-code]",
  );
  const code = button
    ?.closest(".code-block")
    ?.querySelector("code")?.textContent;
  if (!button || code == null) return;
  const index = Number(button.dataset.copyCode);
  copyState.value[index] = "复制中…";
  try {
    await navigator.clipboard.writeText(code);
    copyState.value[index] = "已复制";
  } catch {
    copyState.value[index] = "复制失败";
  }
}
const html = computed(() =>
  DOMPurify.sanitize(markdown.render(displayed.value), {
    FORBID_TAGS: ["img"],
  }),
);
</script>
<template>
  <div class="markdown-body" v-html="html" @click="copyCode" />
</template>
