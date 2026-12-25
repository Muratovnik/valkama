<script setup lang="ts">
/**
 * One group of a Settings tab: its heading, then its rows. No paragraph stands under
 * the heading to say what the group is for: its rows say it, and what a control does that
 * its words do not is its own hint, a field's hint or a `detail` on the control.
 *
 * Its heading is an `h2`, the first rank under the module's name: the tabs over the page are
 * no heading, so a group stands right under the name in the outline. The diagnostics' groups stand
 * under their verdict, so they are an `h3`; the size is the same, since a rank says nesting only.
 */
import SectionHeading from '@/shared/ui/SectionHeading.vue'

withDefaults(defineProps<{ title: string; as?: 'h2' | 'h3' }>(), { as: 'h2' })
</script>

<template>
  <section class="settings-group">
    <header class="settings-group-head">
      <SectionHeading :as="as">{{ title }}</SectionHeading>
      <slot name="note" />
    </header>
    <slot />
  </section>
</template>

<style scoped>
.settings-group {
  min-width: 0;

  & + & {
    border-top: 1px solid var(--color-rule-strong);
  }
}

.settings-group-head {
  display: grid;
  gap: var(--space-heading-content);
  padding: var(--space-4);
  background: var(--color-surface-muted);
}
</style>
