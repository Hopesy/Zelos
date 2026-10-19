<script setup lang="ts">
import AppShell from "./AppShell.vue";
import { useRoute } from "vue-router";
const route = useRoute();
</script>
<template><RouterView v-if="route.path.startsWith('/share/')" /><AppShell v-else /></template>
