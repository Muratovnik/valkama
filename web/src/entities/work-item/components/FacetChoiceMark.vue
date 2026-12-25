<script setup lang="ts">
/**
 * One value of a facet as a menu draws it: the glyph and the word `drawMarks` gives the
 * chosen value on the card, so the list under a button says each value the way the button
 * says the one chosen. A state's word is in the ink of the others: eight states side by side,
 * each in its tone and one of them bold, read as a warning about the choice. The word has the
 * type and the ink of any other menu's value (`ChoiceSelect`), or, inside a chip, the chip's.
 */
import { drawMarks } from '@/entities/work-item/components/drawMarks.ts'
import { useMarkWords } from '@/entities/work-item/composables/useMarkWords.ts'
import type { FacetMark } from '@/entities/work-item/utils/facets.ts'

const props = defineProps<{ mark: FacetMark }>()

const words = useMarkWords()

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
    class="choice-mark"
  />
</template>

<style scoped>
.choice-mark {
  --color-facet-word: var(--color-chip-word, var(--color-text));
  --color-facet-quiet: var(--color-facet-word);
  --color-state-label: var(--color-facet-word);
  --font-facet-word: var(--font-name);
}
</style>
