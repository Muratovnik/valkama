<script setup lang="ts">
/**
 * One value of a facet as a menu draws it: the glyph and the word `drawMarks` gives the
 * chosen value on the card, so the list under a button says each value the way the button
 * says the one chosen. A state's word is in the ink of the others: eight states side by side,
 * each in its tone and one of them bold, read as a warning about the choice.
 */
import { computed } from 'vue'

import { drawMarks } from '@/entities/work-item/components/drawMarks.ts'
import { useMarkWords } from '@/entities/work-item/composables/useMarkWords.ts'
import type { FacetMark } from '@/entities/work-item/utils/facets.ts'

const props = defineProps<{ mark: FacetMark }>()

const words = useMarkWords()
/** A state drawn with a sign of its own among states drawn with a dot. */
const besideDots = computed(() => props.mark.facet === 'state' && props.mark.glyph !== null)

const draw = () =>
  drawMarks([props.mark], {
    surface: 'card',
    words,
    solo: true,
    quiet: true,
  })
</script>

<template>
  <component
    :is="draw()"
    :class="{ 'beside-dots': besideDots }"
  />
</template>

<style scoped>
/* The cancelled state's 14px sign stands over the middles of the others' 7px dots, and with the
   narrower gap after it its word starts on their words' edge. */
.beside-dots {
  --size-state-dot: 7px;

  position: relative;
  inset-inline-start: calc((var(--size-state-dot) - 14px) / 2);
}
</style>
