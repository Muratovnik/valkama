<script setup lang="ts">
import type { WorkFilterRow } from '@/features/work-filter/filterOptions.ts'

import FacetChoiceMark from '@/entities/work-item/components/FacetChoiceMark.vue'

import type { FacetChoice } from '@/shared/ui/facetMenu.ts'
import FilterGroup from '@/shared/ui/FilterGroup.vue'

defineProps<{
  name: string
  pressHint: ((row: WorkFilterRow) => string | undefined) | undefined
  search: string | undefined
  values: () => { rows: readonly WorkFilterRow[]; choices?: readonly FacetChoice[] }
}>()
const emit = defineEmits<{ choose: [key: string]; pick: [key: string] }>()
</script>
<template>
  <FilterGroup
    :name="name"
    :press-hint="pressHint"
    :search="search"
    :values="values"
    standing
    @pick="emit('pick', $event)"
    @choose="emit('choose', $event)"
  >
    <template #default="{ row }"
      ><FacetChoiceMark
        v-if="row.mark"
        class="filter-mark"
        :mark="row.mark"
      /><template v-else>{{ row.text }}</template></template
    >
  </FilterGroup>
</template>
<style scoped>
/* Every value of the panel is a chip's word, so a mark's word takes the chip's ink, at rest and
   chosen, and its glyph alone keeps a tone. */
.filter-mark {
  --color-facet-word: var(--color-chip-word);
  --color-facet-quiet: var(--color-chip-word);
  --color-state-label: var(--color-chip-word);
}
</style>
