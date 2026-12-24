<script setup lang="ts">
/**
 * The way to the card before and after this one in the list it was opened from. What changed in
 * that list meanwhile is said before the arrows, so the arrows stay under the pointer.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  place: {
    changed: boolean
    next: string | null
    position: number | null
    previous: string | null
    total: number
  }
}>()
const emit = defineEmits<{ open: [reference: string] }>()
const { t } = useI18n()
const listStatus = computed(() => t(props.place.position ? 'listVisit.changed' : 'listVisit.gone'))
</script>

<template>
  <div class="visit-controls">
    <span v-if="place.changed">{{ listStatus }}</span>
    <VButton
      size="compact"
      variant="ghost"
      :aria-label="t('listVisit.previous')"
      :disabled="!place.previous"
      icon
      @click="place.previous && emit('open', place.previous)"
    >
      <VIcon
        name="chevron-left"
        :size="16"
      />
    </VButton>
    <span
      v-if="place.position"
      class="visit-position"
      >{{ t('listVisit.position', { position: place.position, total: place.total }) }}</span
    >
    <VButton
      size="compact"
      variant="ghost"
      :aria-label="t('listVisit.next')"
      :disabled="!place.next"
      icon
      @click="place.next && emit('open', place.next)"
    >
      <VIcon
        name="chevron-right"
        :size="16"
      />
    </VButton>
  </div>
</template>

<style scoped>
.visit-controls {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  align-items: center;
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.visit-position {
  font-variant-numeric: tabular-nums;
}
</style>
