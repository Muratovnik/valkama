<script setup lang="ts">
/**
 * The heading that folds one of the side panel's two lists: the list's own icon, its name, its
 * count when the host gives one, and the arrow after them. What the press does is said after the
 * name, as its description. In a narrow window's menu the list always stands open, so there the
 * heading is words and no control (`fixed`). The narrowest rail has no room for the icon beside
 * the name and the list's controls: the arrow takes its place, so the name stays whole.
 */
import { computed } from 'vue'

import CountBadge from '@/shared/ui/CountBadge.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  icon: string
  label: string
  /** What the press does. */
  action?: string
  controls?: string
  count?: number
  expanded?: boolean
  fixed?: boolean
  /** The accessible name where it says more than the label. */
  name?: string
}>()

const arrow = computed(() => (props.expanded ? 'chevron-down' : 'chevron-right'))
</script>

<template>
  <span
    v-if="fixed"
    v-tooltip.clipped="label"
    class="list-name"
  >
    <VIcon
      class="list-icon"
      :name="icon"
      :size="18"
    />
    <span class="one-line">{{ label }}</span>
  </span>
  <button
    v-else
    v-tooltip.clipped="label"
    class="list-name"
    type="button"
    :aria-label="name ?? label"
    :aria-description="action"
    :aria-expanded="expanded"
    :aria-controls="controls"
  >
    <VIcon
      class="list-icon"
      :name="icon"
      :size="18"
    />
    <span class="one-line">{{ label }}</span>
    <CountBadge
      v-if="count"
      placement="inline"
      :value="count"
    />
    <VIcon
      class="list-arrow"
      :name="arrow"
      :size="14"
    />
  </button>
</template>

<style scoped>
/* The icon in the column of the panel's other icons, and the name where their labels start. */
.list-name {
  display: flex;
  flex: 1;
  gap: var(--space-1);
  align-items: center;
  min-inline-size: 0;
  min-block-size: var(--size-control-inline);
  padding: 0;
  padding-inline-start: var(--space-nav-inset);
  border: 0;
  color: var(--color-text-on-dark-muted);
  font: var(--font-label);
  text-align: start;
  background: none;
  border-radius: var(--radius-control);

  &[aria-expanded] {
    cursor: pointer;

    &:hover {
      color: var(--color-text-on-dark);
      background: var(--color-surface-hover);
    }

    &:focus-visible {
      outline-offset: -2px;
    }
  }
}

.list-icon {
  margin-inline: var(--space-half) calc(var(--space-nav-gap) - var(--space-1) + var(--space-half));
}

@container nav (150px <= width < 248px) {
  .list-name[aria-expanded] > .list-icon {
    display: none;
  }

  .list-arrow {
    order: -1;
    margin-inline: var(--space-1) var(--space-nav-gap);
  }
}
</style>
