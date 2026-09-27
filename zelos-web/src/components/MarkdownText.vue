<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from "vue";
import MarkdownIt from "markdown-it";
import DOMPurify from "dompurify";
const props = defineProps<{ text: string; streaming?: boolean }>();
const displayed = ref(props.text);
let frame: ReturnType<typeof setTimeout> | undefined;
watch(() => [props.text, props.streaming], () => {
  if (!props.streaming) { clearTimeout(frame); frame = undefined; displayed.value = props.text; }
  else if (!frame) frame = setTimeout(() => { displayed.value = props.text; frame = undefined; }, 45);
});
onBeforeUnmount(() => clearTimeout(frame));
const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true });
const html = computed(() =>
  DOMPurify.sanitize(markdown.render(displayed.value), { FORBID_TAGS: ["img"] }),
);
</script>
<template><div class="markdown-body" v-html="html" /></template>
