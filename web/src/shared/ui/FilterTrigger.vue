<script setup lang="ts">
/**
 * The way into a filter's panel, the same on every page: a glyph, the word where the bar around
 * it has room for one, and how many filters are on. While any is, the cross beside it takes them
 * all out.
 */
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = withDefaults(
  defineProps<{
    dirty: boolean
    /** How many filters are on, for a page that shows them nowhere else. */
    count?: number
  }>(),
  { count: 0 },
)
const emit = defineEmits<{ clear: [] }>()
const open = defineModel<boolean>('open', { required: true })
const { t } = useI18n()
/** The button's gap parts the word and the number for the eye, and this for whoever reads it. */
const BETWEEN = ' '
const pending = computed(() => (props.dirty ? t('workItem.filter.pending') : undefined))
const name = computed(() =>
  props.count
    ? t('workItem.filter.conditionsOn', { count: props.count })
    : t('workItem.filter.conditions'),
)
const hint = computed(() => pending.value ?? name.value)

const trigger = useTemplateRef<{ $el: HTMLElement }>('trigger')
/** The cross goes with the filters it took out, so the focus moves to what stays. */
function clear() {
  placeFocus(trigger.value?.$el)
  emit('clear')
}
</script>
<template>
  <span class="filter-entry reach-compact-row">
    <VButton
      ref="trigger"
      v-tooltip.name="hint"
      class="filter-trigger"
      size="compact"
      aria-haspopup="dialog"
      :aria-label="name"
      :aria-description="pending"
      :aria-expanded="open"
      reach
      @click="open = true"
    >
      <VIcon
        name="filters"
        :size="16"
      />
      <span class="filter-word">{{ t('workItem.filter.conditions') }}</span>
      <span
        v-if="count"
        class="filter-count"
        >{{ BETWEEN }}{{ count }}</span
      >
      <span
        v-if="dirty"
        aria-hidden="true"
        class="draft-dot"
        >●</span
      >
    </VButton>
    <VButton
      v-if="count"
      v-tooltip.name="t('workItem.filter.resetAll')"
      size="compact"
      variant="ghost"
      :aria-label="t('workItem.filter.resetAll')"
      icon
      @click="clear"
    >
      <VIcon
        name="close"
        :size="16"
      />
    </VButton>
  </span>
</template>
<style scoped>
.filter-entry {
  display: inline-flex;
  flex: none;
  align-items: center;
}

.filter-trigger {
  position: relative;
}

@container (width <= 44rem) {
  .filter-word {
    display: none;
  }
}

.filter-count {
  font-variant-numeric: tabular-nums;
}

.draft-dot {
  position: absolute;
  inset-block-start: 0;
  inset-inline-end: var(--space-1);
  color: var(--color-action-primary);
  font: var(--font-detail);
}
</style>

<style scoped src="./reach.css"></style>
