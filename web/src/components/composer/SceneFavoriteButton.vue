<script setup lang="ts">
import { computed } from 'vue';
import { useZelos } from '@/stores/zelos';
const props = defineProps<{ scene: { id: string; name: string }; disabled?: boolean }>();
const zelos = useZelos();
const favorite = computed(() => zelos.sceneFavorites.includes(props.scene.id));
const label = computed(() => `${favorite.value ? '取消收藏' : '收藏'}${props.scene.name}`);
</script>
<template>
  <button type="button" class="scene-favorite-button" :class="{ active: favorite }" :aria-label="label" :title="label" :aria-pressed="favorite" :disabled="disabled || zelos.sceneFavoriteSaving" @click.stop="zelos.toggleSceneFavorite(scene.id)">
    <Icon name="Star" :size="16" />
  </button>
</template>
<style scoped>
.scene-favorite-button { display: inline-grid; place-items: center; flex-shrink: 0; width: 30px; height: 30px; border-radius: 8px; color: var(--wb-tertiary); transition: color 150ms, background 150ms; }
.scene-favorite-button:hover { color: var(--wb-text); background: var(--wb-panel); }
.scene-favorite-button.active { color: var(--wb-primary); }
.scene-favorite-button.active :deep(svg) { fill: currentColor; }
.scene-favorite-button:focus-visible { outline: 2px solid var(--wb-primary); outline-offset: 2px; }
.scene-favorite-button:disabled { opacity: .5; cursor: wait; }
@media (prefers-reduced-motion: reduce) { .scene-favorite-button { transition: none; } }
</style>
