<script setup lang="ts">
import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'

defineProps<{ reference: string; inList?: boolean; title?: string }>()
const emit = defineEmits<{ open: [reference: string] }>()
</script>

<template>
  <button
    type="button"
    class="relation-target"
    :class="{ 'link-open': inList }"
    :data-open-reference="reference"
    @click="emit('open', reference)"
  >
    <span class="link-reference">{{ reference }}</span>
    <span
      v-if="title"
      v-work-item-title="title"
      class="link-title"
    />
    <slot />
  </button>
</template>

<style scoped>
.relation-target {
  display: grid;
  grid-template-columns: minmax(8ch, max-content) minmax(0, 1fr);
  gap: 0 var(--space-2);
  align-content: center;
  align-items: baseline;
  width: 100%;
  min-width: 0;
  min-height: var(--size-control-inline);
  padding: var(--space-1) 0;
  border: 0;
  color: inherit;
  text-align: start;
  background: none;
  border-radius: var(--radius-status);
  cursor: pointer;

  &:hover {
    background: var(--color-surface-hover);
  }

  &:focus-visible {
    outline: var(--size-focus-ring) solid var(--color-focus-ring);
    outline-offset: calc(-1 * var(--size-focus-ring));
  }

  &.link-open {
    grid-template-columns: subgrid;
    grid-column: 1 / 4;
  }
}

.link-reference {
  color: var(--color-text-muted);
  font: var(--font-line);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.link-title {
  color: var(--color-text);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

@container link-groups (width < 480px) {
  .link-title {
    grid-column: 2 / 4;
  }
}
</style>
