<script setup lang="ts">
import { watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useZelos } from "@/stores/zelos";
import SettingsPanel from "@/components/SettingsPanel.vue";
const route = useRoute(), router = useRouter(),
  zelos = useZelos();
watch(
  () => route.params.section,
  (value) => {
    const section = String(value || "general");
    const available = ["general", "profile", "plan", "shortcuts", "personalization", "memory", "agents", "models", "services", "mcp", "security", "about"];
    zelos.settingsTab = available.includes(section) ? section : "general";
    if (section !== zelos.settingsTab) void router.replace("/settings/general");
  },
  { immediate: true },
);
</script>
<template>
  <div class="standalone-settings-wrap"><SettingsPanel standalone /></div>
</template>
