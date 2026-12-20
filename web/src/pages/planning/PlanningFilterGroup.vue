<script setup lang="ts">
import type { WorkFilterRow } from '@/features/work-filter/filterOptions.ts'

import FacetChoiceMark from '@/entities/work-item/components/FacetChoiceMark.vue'

import type { FacetChoice } from '@/shared/ui/facetMenu.ts'
import FilterGroup from '@/shared/ui/FilterGroup.vue'

defineProps<{
  name: string
  searchable: boolean
  values: () => { rows: readonly WorkFilterRow[]; choices?: readonly FacetChoice[] }
}>()
const emit = defineEmits<{ choose: [key: string]; pick: [key: string] }>()
</script>
<template>
  <FilterGroup
    :name="name"
    :searchable="searchable"
    :values="values"
    @pick="emit('pick', $event)"
    @choose="emit('choose', $event)"
  >
    <template #default="{ row }"
      ><FacetChoiceMark
        v-if="row.mark"
        :mark="row.mark"
      /><template v-else>{{ row.text }}</template></template
    >
  </FilterGroup>
</template>
