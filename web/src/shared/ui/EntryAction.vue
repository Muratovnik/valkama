<script setup lang="ts">
import { computed } from 'vue'

import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
/**
 * One thing that can be done to an entry of a discussion: replying, its mark, changing an
 * answer. An entry is what a reader came for, so what can be done to it recedes. It is an
 * icon in the muted ink at rest, and its words stand under the pointer and for a screen reader.
 *
 * It stands in `EntryHead`, which says how large a target it is, and always shows: a phone has
 * no pointer to bring it out with. The ink rises under the keys as it does under the pointer,
 * which `VButton`'s ghost does for the pointer alone.
 */
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  /** One meaning, one icon key, wherever the entry stands. */
  icon: string
  label: string
  disabled?: boolean
  showLabel?: boolean
}>()
const variant = computed(() => (props.showLabel ? 'text' : 'ghost'))
</script>

<template>
  <VButton
    v-tooltip.name="label"
    class="entry-action"
    size="inline"
    :variant="variant"
    :disabled="disabled"
    :aria-label="label"
    :icon="!showLabel"
  >
    <VIcon
      :name="icon"
      :size="16"
    />
    <span v-if="showLabel">{{ label }}</span>
  </VButton>
</template>

<style scoped>
.entry-action:focus-visible {
  color: var(--color-text);
}
</style>
