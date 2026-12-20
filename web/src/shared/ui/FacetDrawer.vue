<script setup lang="ts" generic="Row extends OptionRow">
import { computed, ref, watch } from 'vue'

import type { OptionRow } from '@/shared/ui/choiceControls.ts'
import type { FacetSource } from '@/shared/ui/facetMenu.ts'
import FilterDrawer from '@/shared/ui/FilterDrawer.vue'
import FilterGroup from '@/shared/ui/FilterGroup.vue'

const props = defineProps<{ source: FacetSource<Row>; refused?: string }>()
const emit = defineEmits<{
  apply: []
  cancel: []
  need: [ids: string[]]
  pick: [key: string, facet: string]
}>()
const facets = computed(() =>
  props.source.facets().map((facet) => ({ ...facet, values: () => props.source.values(facet.id) })),
)
const open = defineModel<boolean>('open', { required: true })
const expanded = ref<string[]>([])
function expand(id: string, show: boolean) {
  expanded.value = show ? [...expanded.value, id] : expanded.value.filter((key) => key !== id)
  emit('need', expanded.value)
}
watch(open, (visible) => {
  if (!visible) {
    expanded.value = []
    emit('need', [])
  }
})
</script>
<template>
  <FilterDrawer
    v-model:open="open"
    :refused="refused"
    @apply="emit('apply')"
    @cancel="emit('cancel')"
  >
    <FilterGroup
      v-for="facet in facets"
      :key="facet.id"
      :name="facet.name"
      :values="facet.values"
      searchable
      @expand="expand(facet.id, $event)"
      @pick="emit('pick', $event, facet.id)"
    >
      <template #default="{ row }"
        ><slot :row="row">{{ row.text }}</slot></template
      >
    </FilterGroup>
  </FilterDrawer>
</template>
