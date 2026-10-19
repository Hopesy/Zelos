<script setup lang="ts">
import { computed } from "vue";
/** An image-only region of a recorded reference. Text and interactive UI stay in Vue. */
const props = withDefaults(
  defineProps<{
    source: "experts" | "inspiration" | "themes";
    x: number;
    y: number;
    width: number;
    height: number;
    alt?: string;
  }>(),
  { alt: "" },
);
const style = computed(() => {
  const sw = props.source === "themes" ? 902 : 1200,
    sh = props.source === "themes" ? 680 : 800;
  return {
    backgroundImage: `url(/reference-assets/${props.source}.png)`,
    backgroundSize: `${(sw / props.width) * 100}% ${(sh / props.height) * 100}%`,
    backgroundPosition: `${(props.x / (sw - props.width)) * 100}% ${(props.y / (sh - props.height)) * 100}%`,
    aspectRatio: `${props.width}/${props.height}`,
  };
});
</script>
<template>
  <span
    class="reference-image"
    :style="style"
    :role="alt ? 'img' : undefined"
    :aria-label="alt || undefined"
    :aria-hidden="alt ? undefined : true"
  />
</template>
