<script setup lang="ts">
import OverlayHeader from '@/shared/ui/OverlayHeader.vue'

defineProps<{ closeLabel: string; context: string; title: string }>()
const emit = defineEmits<{ close: [] }>()
defineOptions({ inheritAttrs: false })
</script>

<template>
  <section
    class="workspace-conversation"
    :aria-label="title"
  >
    <OverlayHeader
      :title="title"
      :context="context"
      :close-label="closeLabel"
      single-line
      @close="emit('close')"
    >
      <template #actions><slot name="actions" /></template>
    </OverlayHeader>
    <slot />
    <div
      v-if="$slots.footer"
      class="conversation-footer"
    >
      <slot name="footer" />
    </div>
  </section>
</template>

<style scoped>
.workspace-conversation {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  height: 100%;
  min-height: 0;
  background: var(--color-surface);
  container-type: inline-size;
}

.conversation-footer {
  padding: var(--space-2) var(--space-dialog-inset);
}
</style>
