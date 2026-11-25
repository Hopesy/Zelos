<script setup lang="ts">
import { ref, onMounted, onUnmounted, watch } from 'vue';
import { useZelos } from '@/stores/zelos';
const zelos = useZelos(), transfer = ref<{name?:string;received?:number;total?:number}|null>(null);
let unsubscribe: (() => void) | undefined;
const cancel = () => window.zelosDesktop?.cancelFileAction?.();
onMounted(() => { unsubscribe = window.zelosDesktop?.onFileProgress?.(value => { transfer.value = value.done ? null : value; }); });
onUnmounted(() => unsubscribe?.());
watch(() => zelos.user?.id, () => { void window.zelosDesktop?.cancelFileAction?.(); transfer.value = null; });
</script>
<template><div v-if="transfer" class="desktop-transfer" role="status"><span>{{ transfer.name }} · {{ Math.round((transfer.received || 0) / Math.max(1, transfer.total || 0) * 100) }}%</span><progress :value="transfer.received || 0" :max="transfer.total || 1"/><button type="button" @click="cancel">取消下载</button></div></template>
<style scoped>.desktop-transfer{position:fixed;right:20px;bottom:20px;z-index:1000;width:min(360px,calc(100vw - 40px));padding:14px 16px;background:var(--wb-surface);border:1px solid var(--z-border-strong);border-radius:12px;box-shadow:var(--wb-shadow),var(--z-surface-highlight);display:grid;gap:8px;font-size:12px}.desktop-transfer span{overflow-wrap:anywhere}.desktop-transfer progress{width:100%;height:5px;accent-color:var(--wb-primary)}.desktop-transfer button{justify-self:end;text-decoration:underline}</style>
