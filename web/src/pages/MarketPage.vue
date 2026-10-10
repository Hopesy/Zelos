<script setup lang="ts">
import { computed } from "vue";
import { useRoute } from "vue-router";
import ExpertScenes from "@/components/plugins/ExpertScenes.vue";
import SkillPackages from "@/components/SkillPackages.vue";
import ConnectorLibrary from "@/components/plugins/ConnectorLibrary.vue";
import ExtensionPackages from '@/components/plugins/ExtensionPackages.vue';
import "@/plugins.css";
const route = useRoute();
const kind = computed(() => String(route.params.kind));
const tabs = [
  ["experts", "Sparkles", "场景"],
  ["skills", "WandSparkles", "技能"],
  ["connectors", "Plug", "连接器"],
  ["extensions", "Package", "扩展包"],
] as const;
</script>
<template>
  <section class="plugin-page" aria-label="插件配置">
    <header class="plugin-header">
      <nav class="plugin-navigation" aria-label="插件分类">
        <RouterLink
          v-for="[id, icon, title] in tabs"
          :key="id"
          :to="'/market/' + id"
          :class="{ active: kind === id }"
          :aria-current="kind === id ? 'page' : undefined"
          ><Icon :name="icon" :size="16" />{{ title }}</RouterLink
        >
      </nav>
    </header>
    <div class="plugin-scroll">
      <div class="plugin-content">
        <ExpertScenes v-if="kind === 'experts'" />
        <SkillPackages v-else-if="kind === 'skills'" />
        <ConnectorLibrary v-else-if="kind === 'connectors'" />
        <ExtensionPackages v-else-if="kind === 'extensions'" />
        <EmptyState v-else icon="Blocks" title="未找到这个插件分类" />
      </div>
    </div>
  </section>
</template>
