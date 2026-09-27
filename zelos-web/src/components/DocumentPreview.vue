<script setup lang="ts">
import { computed, ref } from "vue";
import type { DocumentContent } from "@/lib/files";
const props = defineProps<{ document: DocumentContent }>();
const query = ref("");
const sections = computed(() =>
  props.document.sections.length
    ? props.document.sections.map((section) => ({
        label: section.label,
        content: props.document.content
          .slice(section.start, section.end)
          .trim()
          .replace(section.label + "\n", ""),
      }))
    : [{ label: "文件内容", content: props.document.content }],
);
const filtered = computed(() =>
  sections.value.filter((section) =>
    (section.label + "\n" + section.content)
      .toLowerCase()
      .includes(query.value.toLowerCase()),
  ),
);
function fragments(text: string) {
  if (!query.value) return [{ text, match: false }];
  const result = [],
    lower = text.toLowerCase(),
    needle = query.value.toLowerCase();
  let from = 0,
    at;
  while ((at = lower.indexOf(needle, from)) !== -1) {
    result.push(
      { text: text.slice(from, at), match: false },
      { text: text.slice(at, at + query.value.length), match: true },
    );
    from = at + query.value.length;
    if (result.length > 2000) break;
  }
  result.push({ text: text.slice(from), match: false });
  return result;
}
</script>
<template>
  <div class="document-meta">
    <span>{{ document.format.toUpperCase() }} · 提取文本</span>
    <span v-if="document.totalPages">{{ document.totalPages }} 页</span>
    <span v-if="document.totalSheets">{{ document.totalSheets }} 个工作表</span>
    <span v-if="document.totalSlides">{{ document.totalSlides }} 张幻灯片</span>
    <span>{{ document.content.length.toLocaleString() }} 字符</span>
    <span v-if="document.truncated" class="document-partial">部分内容</span>
  </div>
  <div v-if="document.warnings.length" class="document-notice" role="note">
    <p v-for="warning in document.warnings" :key="warning">{{ warning }}</p>
  </div>
  <div class="document-find">
    <Icon name="Search" :size="15" /><Input
      v-model="query"
      aria-label="查找文档内容"
      placeholder="查找文档内容"
      maxlength="100"
    /><span v-if="query">{{ filtered.length }} 个段落</span>
  </div>
  <div class="extracted-document" tabindex="0" aria-label="提取的文档内容">
    <section
      v-for="(section, index) in filtered"
      :key="index"
      class="extracted-section"
    >
      <h4>{{ section.label }}</h4>
      <pre><template v-for="(fragment, part) in fragments(section.content)" :key="part"><mark v-if="fragment.match">{{ fragment.text }}</mark><template v-else>{{ fragment.text }}</template></template></pre>
    </section>
    <p v-if="!filtered.length" class="muted">
      {{ query ? "没有找到匹配内容" : "未提取到文字，可下载原文件查看" }}
    </p>
  </div>
</template>
