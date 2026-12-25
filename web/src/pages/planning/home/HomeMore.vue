<script setup lang="ts">
/**
 * The way from a list of the home page to the rest of it: the last row of the ground its rows
 * lie on, as wide as they are, its words under theirs. Under the ground, on the page's own, the
 * press belonged to nothing.
 */
</script>

<template>
  <button
    class="home-more row-state"
    type="button"
  >
    <slot />
  </button>
</template>

<style scoped src="@/shared/ui/rowStates.css"></style>
<style scoped>
.home-more {
  display: block;
  width: calc(100% - 2 * var(--space-1));
  min-height: var(--size-control-height);
  padding: var(--space-2) var(--space-3);
  margin: 0 var(--space-1) var(--space-1);
  border: 0;
  color: var(--color-text-muted);
  font: var(--font-label);
  text-align: start;
  cursor: pointer;
}
</style>
