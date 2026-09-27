<script setup lang="ts">
import { computed, ref } from "vue";
import type { FileChange } from "@/lib/agent-types";
const props = defineProps<{ change: FileChange }>();
const split = ref(false);
const rows = computed(() => {
  let before = props.change.oldStart || 1,
    after = props.change.newStart || 1;
  return props.change.lines.map((line) => ({
    ...line,
    before: line.kind === "add" ? "" : before++,
    after: line.kind === "remove" ? "" : after++,
  }));
});
const pairs = computed(() => {
  const result: {
    left?: (typeof rows.value)[number];
    right?: (typeof rows.value)[number];
  }[] = [];
  let left: typeof rows.value = [],
    right: typeof rows.value = [];
  const flush = () => {
    for (let i = 0; i < Math.max(left.length, right.length); i++)
      result.push({ left: left[i], right: right[i] });
    left = [];
    right = [];
  };
  for (const row of rows.value) {
    if (row.kind === "context") {
      flush();
      result.push({ left: row, right: row });
    } else if (row.kind === "remove") left.push(row);
    else right.push(row);
  }
  flush();
  return result;
});
</script>
<template>
  <div class="artifact-diff">
    <div class="artifact-diff-heading">
      <span class="diff-added"
        >+{{ change.lines.filter((l) => l.kind === "add").length }}</span
      ><span class="diff-removed"
        >−{{ change.lines.filter((l) => l.kind === "remove").length }}</span
      ><small v-if="change.truncated">部分差异</small
      ><button class="tool-text" @click="split = !split">
        {{ split ? "统一视图" : "并排视图" }}
      </button>
    </div>
    <div v-if="change.binary" class="artifact-empty">
      <Icon name="Files" :size="30" /><b>文件内容已变更</b>
      <p>此文件不提供文本差异，可打开成果预览。</p>
    </div>
    <div
      v-else-if="split"
      class="artifact-diff-scroll"
      tabindex="0"
      aria-label="并排差异"
    >
      <div
        v-for="(row, index) in pairs"
        :key="index"
        class="artifact-diff-pair"
      >
        <div :class="row.left?.kind">
          <span>{{ row.left?.before }}</span
          ><code>{{ row.left?.text }}</code>
        </div>
        <div :class="row.right?.kind">
          <span>{{ row.right?.after }}</span
          ><code>{{ row.right?.text }}</code>
        </div>
      </div>
    </div>
    <div v-else class="artifact-diff-scroll" tabindex="0" aria-label="统一差异">
      <div
        v-for="(row, index) in rows"
        :key="index"
        class="artifact-diff-line"
        :class="row.kind"
      >
        <span>{{ row.before }}</span
        ><span>{{ row.after }}</span
        ><b>{{
          row.kind === "add" ? "+" : row.kind === "remove" ? "−" : " "
        }}</b
        ><code>{{ row.text }}</code>
      </div>
    </div>
  </div>
</template>
