<script setup lang="ts">
/**
 * The star after the name of a field that has to be filled. A field without one can be left
 * empty, so nothing is said of it. A reader hears the word, and the pointer resting on the star
 * is told it.
 */
import { useI18n } from 'vue-i18n'

import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const { t } = useI18n()
</script>

<template>
  <span class="required-mark"
    ><span
      v-tooltip.detail="t('editor.required')"
      class="required-star"
      aria-hidden="true"
      >*</span
    ><span class="visually-hidden">, {{ t('editor.required') }}</span></span
  >
</template>

<style scoped>
.required-mark {
  margin-inline-start: var(--space-half);
  white-space: nowrap;
}

.required-star {
  color: var(--color-danger);
}
</style>
