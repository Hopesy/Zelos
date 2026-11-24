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
defineEmits<{ "update:open": [value: boolean]; openAutoFocus: [event: Event] }>();
</script>
<template>
  <Dialog :open="open" @update:open="$emit('update:open', $event)"
    ><DialogContent :class="['wb-modal', $props.class]" @open-auto-focus="$emit('openAutoFocus', $event)"
      ><DialogTitle class="modal-title"><slot name="heading">{{ title }}</slot></DialogTitle
      ><DialogDescription
        :class="description ? 'modal-description' : 'sr-only'"
        >{{ description || title }}</DialogDescription
      ><slot /></DialogContent
  ></Dialog>
</template>
