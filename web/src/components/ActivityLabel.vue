<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { plainActivityText } from '@/lib/activity-text';
const props = defineProps<{ text: string; active?: boolean; identity?: string; literal?: boolean }>();
const label = computed(() => props.literal ? props.text : plainActivityText(props.text));
const shown = ref(label.value);
let identity = props.identity, changedAt = 0, timer: ReturnType<typeof setTimeout> | undefined;
watch(() => [label.value, props.identity, props.active] as const, ([text, key, active]) => {
  clearTimeout(timer);
  const commit = () => { shown.value = text; if (identity !== key || !changedAt) changedAt = Date.now(); identity = key; };
  // Same activity may refine its title immediately. Distinct tools dwell long
  // enough to read; completed summaries never wait for a running title.
  if (!active || key === identity || Date.now() - changedAt >= 1000) commit();
  else timer = setTimeout(commit, 1000 - (Date.now() - changedAt));
}, { immediate: true });
onBeforeUnmount(() => clearTimeout(timer));
</script>
<template>
  <span class="activity-label" :class="{ 'is-active': active }">
    <span>{{ shown }}</span><span v-if="active" class="activity-light" aria-hidden="true"><span>{{ shown }}</span></span>
  </span>
</template>
<style scoped>
.activity-label { position:relative; display:inline-grid; min-width:0; max-width:100%; color:inherit; }
.activity-label.is-active { color:color-mix(in srgb,var(--wb-secondary) 72%,var(--wb-canvas)); }
.activity-label > span { grid-area:1 / 1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.activity-light { pointer-events:none; color:var(--wb-text); text-shadow:0 0 .45px currentColor; mask-image:linear-gradient(90deg,transparent 0%,#000 35%,#000 65%,transparent 100%); mask-size:65% 100%; mask-repeat:no-repeat; mask-position:-200% 0; animation:activity-sweep 2.6s linear .15s infinite; }
.activity-light > span { display:block; }
/* A stationary text layer revealed by a left-to-right band. Only the mask
   moves, and changing its text does not restart the animation. */
@keyframes activity-sweep { 0% { mask-position:-200% 0; } 60%,100% { mask-position:300% 0; } }
@media(prefers-reduced-motion:reduce) { .activity-light { display:none; animation:none; } .activity-label.is-active { color:inherit; } }
</style>
