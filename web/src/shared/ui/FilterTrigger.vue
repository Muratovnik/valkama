<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ dirty: boolean; compact?: boolean }>()
const open = defineModel<boolean>('open', { required: true })
const { t } = useI18n()
const pending = computed(() => (props.dirty ? t('workItem.filter.pending') : undefined))
const hint = computed(() => pending.value ?? t('workItem.filter.conditions'))
</script>
<template>
  <VButton
    v-tooltip.name="hint"
    class="filter-trigger"
    size="compact"
    aria-haspopup="dialog"
    :icon="compact"
    :aria-label="t('workItem.filter.conditions')"
    :aria-description="pending"
    :aria-expanded="open"
    @click="open = true"
  >
    <VIcon
      v-if="compact"
      name="filters"
      :size="16"
    />
    <template v-else>{{ t('workItem.filter.conditions') }}</template>
    <span
      v-if="dirty"
      aria-hidden="true"
      class="draft-dot"
      >●</span
    >
  </VButton>
</template>
<style scoped>
.filter-trigger {
  position: relative;
}

.draft-dot {
  position: absolute;
  inset-block-start: 0;
  inset-inline-end: var(--space-1);
  color: var(--color-action-primary);
  font: var(--font-detail);
}
</style>
