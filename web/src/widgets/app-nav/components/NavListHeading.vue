<script setup lang="ts">
/**
 * The heading that folds one of the side panel's two lists: the list's own icon, its name, its
 * count when the host gives one, and the arrow after them. What the press does is said after the
 * name, as its description. In a narrow window's menu the list always stands open, so there the
 * heading is words and no control (`fixed`).
 */
import { computed } from 'vue'

import CountBadge from '@/shared/ui/CountBadge.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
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
  <VButton
    v-else
    v-tooltip.clipped="label"
    class="list-name"
    size="inline"
    variant="text"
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
  </VButton>
</template>

<style scoped>
.list-name {
  display: flex;
  flex: 1;
  gap: var(--space-2);
  justify-content: flex-start;
  align-items: center;
  min-inline-size: 0;
  padding-inline: var(--space-2) 0;
  font: var(--font-label);

  @container nav (150px <= width < 248px) {
    gap: var(--space-1);
    padding-inline-start: var(--space-1);
  }
}

.list-icon,
.list-arrow {
  flex: none;
}
</style>
