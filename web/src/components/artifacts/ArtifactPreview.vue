<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from "vue";
import { api } from "@/lib/api";
import type { DocumentContent } from "@/lib/files";
import OfficePreview from "@/components/OfficePreview.vue";
import MarkdownText from "@/components/MarkdownText.vue";
import hljs from "highlight.js/lib/common";
import csharp from "highlight.js/lib/languages/csharp";
import DOMPurify from "dompurify";
hljs.registerLanguage("csharp", csharp);
const props = defineProps<{
  file: { id?: string; name: string; size: number };
  sharedToken?: string;
}>();
const doc = ref<DocumentContent | null>(null),
  error = ref(""),
  busy = ref(false),
  source = ref(false),
  retry = ref(0);
let controller: AbortController | undefined;
const ext = computed(
  () => props.file.name.split(".").pop()?.toLowerCase() || "txt",
);
const base = computed(() =>
  props.sharedToken
    ? `/shared/${props.sharedToken}`
    : `/files/${props.file.id}`,
);
const office = computed(() => /^(docx|xlsx|pptx|odt|ods|odp)$/.test(ext.value));
const media = computed(() =>
  /^(png|jpe?g|gif|webp)$/.test(ext.value)
    ? "image"
    : /^(mp4|webm)$/.test(ext.value)
      ? "video"
      : /^(mp3|wav|ogg|m4a)$/.test(ext.value)
        ? "audio"
        : ext.value === "pdf"
          ? "pdf"
          : "",
);
const language = computed(
  () =>
    ({
      cs: "csharp",
      xaml: "xml",
      html: "xml",
      htm: "xml",
      vue: "xml",
      svg: "xml",
      ts: "typescript",
      tsx: "typescript",
      jsx: "javascript",
      js: "javascript",
      mjs: "javascript",
      cjs: "javascript",
      py: "python",
      md: "markdown",
      yml: "yaml",
    })[ext.value] || ext.value,
);
const code = computed(() => {
  const value = (doc.value?.content || "").slice(0, 160000);
  if (hljs.getLanguage(language.value))
    return DOMPurify.sanitize(
      hljs.highlight(value, { language: language.value, ignoreIllegals: true })
        .value,
    );
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
});
const lines = computed(() =>
  Math.min(
    10000,
    (doc.value?.content || "").slice(0, 160000).split("\n").length,
  ),
);
const htmlPreview = computed(
  () =>
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'"><meta charset="utf-8">${doc.value?.content || ""}`,
);
watch(
  [base, () => props.file.name, retry],
  async () => {
    controller?.abort();
    controller = new AbortController();
    const current = controller;
    doc.value = null;
    error.value = "";
    source.value = false;
    busy.value = !media.value && !office.value;
    if (media.value || office.value) return;
    try {
      const value = await api<DocumentContent>(base.value + "/content", {
        signal: current.signal,
      });
      if (current === controller) doc.value = value;
    } catch (e) {
      if (current === controller) error.value = (e as Error).message;
    } finally {
      if (current === controller) busy.value = false;
    }
  },
  { immediate: true },
);
onBeforeUnmount(() => controller?.abort());
</script>
<template>
  <div class="artifact-preview" :aria-busy="busy">
    <OfficePreview v-if="office" :base="base" :name="file.name" />
    <div v-else-if="busy" class="artifact-loading" role="status">
      <span /><span /><span /><span />
      <p>正在加载文件…</p>
    </div>
    <div v-else-if="error" class="artifact-empty">
      <Icon name="FileText" :size="36" /><b>暂时无法预览</b>
      <p>{{ error }}</p>
      <button class="tool-text" @click="retry++">重新加载</button
      ><a :href="'/api' + base + '/download'" class="download-link"
        >下载原文件</a
      >
    </div>
    <img
      v-else-if="media === 'image'"
      class="artifact-image"
      :src="'/api' + base + '/preview'"
      :alt="file.name"
      @error="error = '图片加载失败，请重试或下载原文件'"
    />
    <video
      v-else-if="media === 'video'"
      class="artifact-video"
      controls
      :src="'/api' + base + '/preview'"
      @error="error = '视频加载失败或格式不支持'"
    />
    <audio
      v-else-if="media === 'audio'"
      class="artifact-audio"
      controls
      :src="'/api' + base + '/preview'"
      @error="error = '音频加载失败或格式不支持'"
    />
    <iframe
      v-else-if="media === 'pdf'"
      class="artifact-frame"
      :src="'/api' + base + '/preview'"
      :title="file.name"
    />
    <template v-else-if="doc">
      <div
        v-if="['md', 'html', 'htm', 'svg'].includes(ext)"
        class="artifact-view-switch"
        role="group"
        aria-label="预览方式"
      >
        <button :class="{ active: !source }" @click="source = false">
          预览</button
        ><button :class="{ active: source }" @click="source = true">
          源代码</button
        ><small v-if="ext !== 'md'">静态预览</small>
      </div>
      <div
        v-if="doc.truncated || doc.content.length > 160000"
        class="artifact-notice"
      >
        内容较长，当前显示部分内容；下载可查看完整文件。
      </div>
      <div v-if="ext === 'md' && !source" class="artifact-markdown">
        <MarkdownText :text="doc.content" />
      </div>
      <iframe
        v-else-if="['html', 'htm', 'svg'].includes(ext) && !source"
        class="artifact-frame"
        sandbox=""
        :srcdoc="htmlPreview"
        :title="file.name"
      />
      <div v-else class="artifact-code" tabindex="0" aria-label="文件源代码">
        <pre
          class="artifact-line-numbers"
          aria-hidden="true"
        ><span v-for="line in lines" :key="line">{{ line }}
</span></pre>
        <pre class="artifact-code-text"><code v-html="code" /></pre>
      </div>
      <footer class="artifact-preview-status">
        <span>{{ ext.toUpperCase() }}</span
        ><span>只读</span
        ><span v-if="doc">{{ doc.content.length.toLocaleString() }} 字符</span>
      </footer>
    </template>
  </div>
</template>
