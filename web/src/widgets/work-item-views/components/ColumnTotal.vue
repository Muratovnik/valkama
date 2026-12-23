<script setup lang="ts">
/**
 * A state's name and how many cards its column holds (`data-column-total`), on one line. The
 * grouped and the plain board head their columns with it, so the two read alike.
 */
defineProps<{ count: number }>()
</script>

<template>
  <div class="column-total">
    <slot />
    <span
      class="column-count"
      data-column-total
      >{{ count }}</span
    >
  </div>
</template>

<style scoped>
/* One line in every lane, so their tiles start level; the total always travels with the state. */
.column-total {
  --color-state-dot: currentcolor;

  display: flex;
  column-gap: var(--space-2);
  align-items: center;
  min-width: 0;
}

.column-count {
  flex: none;
  color: var(--color-text-tertiary);
  font: var(--font-line);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
</style>
