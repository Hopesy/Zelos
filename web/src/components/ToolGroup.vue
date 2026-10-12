<script setup lang="ts">
import { computed, ref } from 'vue';
import ToolExecutionRow from './ToolExecutionRow.vue';
import type { AgentToolView } from '@/lib/agent-types';
import { toolIcon } from '@/lib/agent-tools';
import { toolNeedsAttention } from '@/lib/reply-content';
const props = defineProps<{ tools: AgentToolView[]; running: boolean }>();
const expanded = ref(false), inspected = ref(new Set<string>());
const needsAttention = (tool: AgentToolView) => toolNeedsAttention(tool) || tool.children?.some(child => !child.done && props.running);
const completed = computed(() => props.tools.filter(tool => (tool.done || !props.running) && !needsAttention(tool)));
const summary = computed(() => {
  const types = new Map<string, { name: string; label: string; count: number }>();
  for (const tool of completed.value) {
    const entry = types.get(tool.name);
    if (entry) entry.count++;
    else types.set(tool.name, { name: tool.name, label: tool.label, count: 1 });
  }
  return [...types.values()];
});
const summaryLabel = computed(() => `${completed.value.length} 项工具调用` + (completed.value.some(tool => tool.done?.error) ? '（包含失败记录）' : '') + '：' + summary.value.map(tool => tool.label + (tool.count > 1 ? ` × ${tool.count}` : '')).join('、'));
function inspect(event: MouseEvent, id: string) {
  const target = event.target as HTMLElement;
  const row = target.closest('.tool-row');
  if (row) { if (row.getAttribute('aria-expanded') === 'true') inspected.value.delete(id); else inspected.value.add(id); }
  else if (target.closest('.tool-tabs,.tool-detail')) inspected.value.add(id);
}
</script>
<template>
  <div class="tool-group">
    <button v-if="completed.length" class="tool-group-summary" :aria-label="summaryLabel" :aria-expanded="expanded" @click="expanded = !expanded; if (!expanded) inspected.clear()">
      <span class="tool-group-items">
        <span v-for="tool in summary" :key="tool.name" class="tool-group-item" :title="tool.label">
          <Icon :name="toolIcon(tool.name)" :size="14" /><span>{{ tool.label }}</span><small v-if="tool.count > 1">× {{ tool.count }}</small>
        </span>
      </span>
      <small v-if="summary.length > 1">{{ completed.length }} 项</small><Icon name="ChevronRight" :size="12" :class="{ rotated: expanded }" />
    </button>
    <div v-for="tool in tools" :key="tool.id" v-show="expanded || (!tool.done && running) || needsAttention(tool) || inspected.has(tool.id)" @click="inspect($event, tool.id)">
      <ToolExecutionRow :tool="tool" :running="running" />
    </div>
  </div>
</template>
<style scoped>
.tool-group { margin: 6px 0 8px; }
.tool-group-summary { display: flex; align-items: center; gap: 8px; max-width: 100%; min-height: 28px; padding: 4px 0; border-radius: 5px; color: var(--wb-secondary); font-size: 12px; text-align: left; }
.tool-group-items { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 12px; min-width: 0; }
.tool-group-item { display: inline-flex; align-items: center; gap: 5px; min-width: 0; max-width: 100%; }
.tool-group-item > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tool-group-item > svg { flex-shrink: 0; }
.tool-group-summary small { flex-shrink: 0; color: var(--wb-tertiary); white-space: nowrap; font-size: 11px; }
.tool-group-summary:hover { color: var(--wb-text); }
.tool-group-summary:focus-visible { outline: 2px solid var(--wb-brand); outline-offset: 3px; }
.tool-group-summary > svg { flex-shrink: 0; opacity: 0; transition: opacity 140ms ease, transform 160ms; }
.tool-group-summary:hover > svg, .tool-group-summary:focus-visible > svg { opacity: 1; }
.rotated { transform: rotate(90deg); }
@media (hover: none) { .tool-group-summary > svg { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .tool-group-summary > svg { transition: none; } }
</style>
