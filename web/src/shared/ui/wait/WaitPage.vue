<script setup lang="ts">
/**
 * The place a page's wait stands in while its code downloads: the inset every page's content
 * has, so the outline stands where the page's own wait and its content will. It is handed the
 * page's props and listeners, and has no use for them.
 */
defineOptions({ inheritAttrs: false })
</script>

<template>
  <div class="wait-page">
    <slot />
  </div>
</template>

<style scoped>
.wait-page {
  min-width: 0;
  padding: var(--space-4) var(--space-page-end) var(--space-4) var(--space-page-start);
}
</style>
