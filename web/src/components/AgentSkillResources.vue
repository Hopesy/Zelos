<script setup lang="ts">
import type { SkillResourceView } from "@/lib/agent-types";
defineProps<{ skills: SkillResourceView[] }>();
</script>
<template>
  <details class="skill-resources">
    <summary><Icon name="Package" :size="14" /><span>本机技能已就绪</span><small>{{ skills.length }} 个</small><Icon name="ChevronDown" :size="13" /></summary>
    <p>本轮使用以下固定版本。就绪表示文件已同步，实际调用见对话中的工具记录。</p>
    <div v-for="skill in skills" :key="skill.name" class="skill-resource">
      <div><b>{{ skill.name }}</b><span v-if="skill.manualOnly">手动调用</span><small>{{ skill.files }} 个文件 · 版本 {{ skill.checksum.slice(0, 8) }}</small></div>
      <code>{{ skill.path }}</code>
    </div>
  </details>
</template>
<style scoped>
.skill-resources { color: var(--text-secondary, #777a81); font-size: 12px; }
summary { display: flex; align-items: center; gap: 7px; cursor: pointer; list-style: none; padding: 5px 0; }
summary::-webkit-details-marker { display: none; }
summary span { flex: 1; }
summary small { font-size: 11px; }
summary:focus-visible { outline: 2px solid var(--ring); outline-offset: 3px; border-radius: 4px; }
p { margin: 8px 0 10px; font-size: 11px; line-height: 1.7; }
.skill-resource { padding: 8px 10px; margin-top: 5px; border: 1px solid var(--border, #ececef); border-radius: 8px; }
.skill-resource div { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; }
b { font-size: 12px; font-weight: 500; color: var(--foreground); }
.skill-resource span, .skill-resource small { font-size: 10px; }
code { display: block; margin-top: 5px; font-size: 10px; line-height: 1.6; overflow-wrap: anywhere; }
</style>
