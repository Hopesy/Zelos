<script setup lang="ts">
import type { SkillResourceView } from '@/lib/agent-types';
defineProps<{ skills: SkillResourceView[] }>();
</script>
<template>
  <div class="skill-resources"><span>已加载技能</span><span v-for="skill in skills" :key="skill.name" class="skill-name">{{ skill.name }}</span></div>
</template>
<style scoped>
.skill-resources { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; margin: 6px 0; color: var(--wb-tertiary); font-size: 11px; line-height: 1.7; }
.skill-name { color: var(--wb-secondary); overflow-wrap: anywhere; }
</style>
