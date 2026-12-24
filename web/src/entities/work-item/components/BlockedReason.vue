<script setup lang="ts">
/**
 * Why a task stands blocked, as a tile, a list row and a graph card say it beside its state: what
 * was written as it was blocked, in quiet ink after the sign of a wait. The words are plain, since
 * each of these places is a press of its own that a link would stand inside; the card says them
 * with their links (`InspectorHindrances`). Cut to its lines, it shows whole under the pointer.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { plainText } from '@/shared/lib/richText.ts'
import { semanticStatePresentation } from '@/shared/lib/uiSystem.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  reason: string
  /** It keeps to one line rather than two. */
  line?: boolean
}>()

const { t } = useI18n()
const words = computed(() => plainText(props.reason))
const { tone } = semanticStatePresentation({ dimension: 'work-item-readiness', state: 'blocked' })
</script>

<template>
  <span
    class="blocked-reason"
    data-part="blocked-reason"
  >
    <VIcon
      class="blocked-reason-sign"
      name="waiting"
      :data-tone="tone"
      :size="12"
      :stroke-width="2"
    />
    <span class="visually-hidden">{{ `${t('workItem.head.blockReason')} ` }}</span>
    <span
      v-tooltip.clipped="words"
      class="blocked-reason-words"
      :class="{ 'one-line': line }"
      >{{ words }}</span
    >
  </span>
</template>

<style scoped>
.blocked-reason {
  display: flex;
  gap: var(--space-1);
  min-inline-size: 0;
  color: var(--color-text-muted);
  font: var(--font-line);
}

/* The sign stands on the first line's middle, whatever lines the words take. */
.blocked-reason-sign {
  flex: none;
  block-size: 1lh;

  &[data-tone='danger'] {
    color: var(--color-danger);
  }
}

.blocked-reason-words {
  min-inline-size: 0;

  &:not(.one-line) {
    display: -webkit-box;
    overflow-wrap: anywhere;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
  }
}
</style>
