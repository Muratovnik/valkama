<script setup lang="ts">
/**
 * The filter row over a card's history: one search and the choices that narrow it.
 *
 * A line of controls, each saying itself: the search by its placeholder, a choice by its value,
 * «All records», so no caption stands over them and the names are for a screen reader. A choice
 * that could only repeat its first option, as the author of a card one agent worked, is not drawn.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ChoiceOption } from '@/shared/ui/choiceControls.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{
  choices: readonly { id: string; label: string; options: readonly ChoiceOption[] }[]
  searchLabel: string
}>()

const { t } = useI18n()
const query = defineModel<string>('query', { required: true })
const selected = defineModel<Record<string, string>>('selected', { required: true })
/** As many options as are found by eye; a longer list is searched. */
const READ_AT_ONCE = 8
/** «All» and at least two to tell apart. */
const offered = computed(() =>
  props.choices
    .filter(({ options }) => options.length > 2)
    .map((choice) => ({ ...choice, searchable: choice.options.length > READ_AT_ONCE })),
)

function choose(id: string, value: string) {
  selected.value = { ...selected.value, [id]: value }
}
</script>

<template>
  <div class="history-filter-bar">
    <VTextInput
      v-model="query"
      class="history-filter-search"
      type="search"
      :label="searchLabel"
      :placeholder="searchLabel"
      hide-label
      search-icon
    />
    <ChoiceSelect
      v-for="choice in offered"
      :key="choice.id"
      class="history-filter-choice"
      :model-value="selected[choice.id] ?? ''"
      :label="choice.label"
      :options="choice.options"
      :searchable="choice.searchable"
      :search-label="choice.label"
      :empty-label="t('settings.noOptions')"
      @update:model-value="(value) => choose(choice.id, value)"
    />
  </div>
</template>

<style scoped>
.history-filter-bar {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.history-filter-search {
  flex: 1 1 14rem;
  min-width: 0;
}

.history-filter-choice {
  flex: 0 1 auto;
  min-width: 0;
}
</style>
