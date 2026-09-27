<script setup lang="ts">
import { watch } from "vue";
import { useRoute } from "vue-router";
import { useZelos } from "@/stores/zelos";
import SettingsPanel from "@/components/SettingsPanel.vue";
const route = useRoute(),
  zelos = useZelos();
watch(
  () => route.params.section,
  (value) => (zelos.settingsTab = String(value || "general")),
  { immediate: true },
);
</script>
<template>
  <div class="standalone-settings-wrap"><SettingsPanel standalone /></div>
</template>
