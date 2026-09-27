<script setup lang="ts">
import type { ArtifactTab } from "@/lib/artifact-state";
import { artifactIcon } from "@/lib/artifact-actions";
defineProps<{ tabs: ArtifactTab[]; active: string }>();
const emit = defineEmits<{ select: [key: string]; close: [key: string] }>();
function navigate(event: KeyboardEvent) {
  const root = event.currentTarget as HTMLElement,
    tabs = [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const at = tabs.indexOf(event.target as HTMLButtonElement);
  const next =
    event.key === "ArrowRight"
      ? (at + 1) % tabs.length
      : event.key === "ArrowLeft"
        ? (at + tabs.length - 1) % tabs.length
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? tabs.length - 1
            : -1;
  if (next >= 0) {
    event.preventDefault();
    tabs[next]?.focus();
    tabs[next]?.click();
  }
}
</script>
<template>
  <div
    class="artifact-tabs"
    role="tablist"
    aria-label="已打开的成果"
    @keydown="navigate"
  >
    <div
      v-for="tab in tabs"
      :key="tab.key"
      class="artifact-tab"
      :class="{ selected: active === tab.key }"
    >
      <button
        role="tab"
        :aria-selected="active === tab.key"
        :tabindex="active === tab.key ? 0 : -1"
        :title="tab.title + (tab.kind === 'diff' ? ' · 变更' : '')"
        @click="emit('select', tab.key)"
      >
        <Icon
          :name="tab.kind === 'diff' ? 'GitBranch' : artifactIcon(tab.title)"
          :size="14"
        /><span>{{ tab.title }}</span
        ><small v-if="tab.kind === 'diff'">变更</small></button
      ><button
        class="artifact-tab-close"
        :aria-label="'关闭 ' + tab.title + (tab.kind === 'diff' ? ' 变更' : '')"
        @click="emit('close', tab.key)"
      >
        <Icon name="X" :size="12" />
      </button>
    </div>
  </div>
</template>
