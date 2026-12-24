<script setup lang="ts" generic="Row extends OptionRow">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { OptionRow } from '@/shared/ui/choiceControls.ts'
import type { FacetSource } from '@/shared/ui/facetMenu.ts'
import FilterDrawer from '@/shared/ui/FilterDrawer.vue'
import FilterGroup from '@/shared/ui/FilterGroup.vue'

const props = defineProps<{
  source: FacetSource<Row>
  /** Nothing is chosen, so there is nothing to take out. */
  empty?: boolean
  refused?: string
}>()
const emit = defineEmits<{
  apply: []
  cancel: []
  need: [ids: string[]]
  pick: [key: string, facet: string]
  reset: []
}>()
const { t } = useI18n()
const facets = computed(() =>
  props.source.facets().map((facet) => ({
    ...facet,
    search: t('workItem.filter.searchFor', { name: facet.name }),
    values: () => props.source.values(facet.id),
  })),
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
    :empty="empty"
    :refused="refused"
    @apply="emit('apply')"
    @cancel="emit('cancel')"
    @reset="emit('reset')"
  >
    <FilterGroup
      v-for="facet in facets"
      :key="facet.id"
      :name="facet.name"
      :search="facet.search"
      :values="facet.values"
      @expand="expand(facet.id, $event)"
      @pick="emit('pick', $event, facet.id)"
    >
      <template #default="{ row }"
        ><slot :row="row">{{ row.text }}</slot></template
      >
    </FilterGroup>
  </FilterDrawer>
</template>
