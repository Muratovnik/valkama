<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { filterIndicator } from '@/features/work-filter/filterOptions.ts'
import type { WorkFilterRow } from '@/features/work-filter/filterOptions.ts'

import FacetChoiceMark from '@/entities/work-item/components/FacetChoiceMark.vue'

import { holdsTerm, termOf } from '@/shared/lib/textFold.ts'
import type { FacetChoice } from '@/shared/ui/facetMenu.ts'
import ToggleChip from '@/shared/ui/ToggleChip.vue'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{
  name: string
  searchable: boolean
  values: () => { rows: readonly WorkFilterRow[]; choices?: readonly FacetChoice[] }
}>()
const emit = defineEmits<{ choose: [key: string]; pick: [key: string] }>()
const { t } = useI18n()
const open = ref(false)
const query = ref('')
const batch = 50
const limit = ref(batch)
watch(query, () => {
  limit.value = batch
})
const list = computed(() => props.values())
const rows = computed(() => {
  const term = termOf(query.value)
  return list.value.rows.filter(
    (row) => holdsTerm(row.text, term) || (row.detail && holdsTerm(row.detail, term)),
  )
})
const shown = computed(() => rows.value.slice(0, limit.value))

function rowName(row: WorkFilterRow) {
  const name = row.name ?? row.text
  return row.detail ? `${name} ${row.detail}` : name
}
</script>
<template>
  <VDisclosure
    v-model:open="open"
    trailing
  >
    <template #summary>{{ name }}</template>
    <div
      v-if="open"
      class="filter-options"
    >
      <div
        v-if="list.choices"
        class="label-mode"
      >
        <ToggleChip
          v-for="choice in list.choices"
          :key="choice.key"
          :pressed="!!choice.selected"
          :aria-label="choice.name"
          @toggle="emit('choose', choice.key)"
          >{{ choice.text }}</ToggleChip
        >
      </div>
      <VTextInput
        v-if="searchable"
        v-model="query"
        type="search"
        :label="t('workItem.filter.searchFor', { name })"
        hide-label
        search-icon
      />
      <div class="filter-rows">
        <ToggleChip
          v-for="row in shown"
          :key="row.key"
          class="filter-row"
          :indicator="filterIndicator(row)"
          :pressed="!!row.selected"
          :aria-label="rowName(row)"
          @toggle="emit('pick', row.key)"
        >
          <span class="value-word">
            <FacetChoiceMark
              v-if="row.mark"
              :mark="row.mark"
            />
            <template v-else>{{ row.text }}</template>
            <span
              v-if="row.detail"
              class="value-path"
              >{{ row.detail }}</span
            >
          </span>
        </ToggleChip>
        <VButton
          v-if="rows.length > limit"
          variant="text"
          @click="limit += batch"
          >{{ t('workItem.filter.more') }}</VButton
        >
        <p
          v-if="!rows.length"
          role="status"
        >
          {{ t('workItem.filter.noMatches') }}
        </p>
      </div>
    </div>
  </VDisclosure>
</template>
<style scoped>
.filter-options,
.filter-rows {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}

.filter-rows {
  grid-template-columns: minmax(0, 1fr);
  grid-auto-rows: max-content;
  max-height: min(32vh, 20rem);
  padding: var(--space-1);
  margin-inline: calc(-1 * var(--space-1));
  overflow: auto;
}

.label-mode {
  display: flex;
  gap: var(--space-1);
}

.filter-rows .filter-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 1em;
  place-items: baseline start;
  align-content: center;
  height: auto;
  padding: var(--space-1) calc(var(--space-text-input-inline) + var(--space-hair));
  text-align: start;
  white-space: normal;
}

.value-word {
  grid-area: 1 / 1;
  max-width: 100%;
  overflow-wrap: anywhere;
}

.value-path {
  display: block;
  font: var(--font-detail);
}
</style>
