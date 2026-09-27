<script setup lang="ts">
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
defineProps<{
  open: boolean;
  title: string;
  description?: string;
  class?: string;
}>();
defineEmits<{ "update:open": [value: boolean] }>();
</script>
<template>
  <Dialog :open="open" @update:open="$emit('update:open', $event)"
    ><DialogContent :class="['wb-modal', $props.class]"
      ><DialogTitle class="modal-title">{{ title }}</DialogTitle
      ><DialogDescription
        :class="description ? 'modal-description' : 'sr-only'"
        >{{ description || title }}</DialogDescription
      ><slot /></DialogContent
  ></Dialog>
</template>
