<script setup lang="ts">
/**
 * The orders of a table too narrow for its headings as one compact choice, for a phone's list of
 * work and a table standing as blocks (`SectionTable`'s `stack`): a run of sort buttons there took
 * two or three lines over the first row. The button says the order in force with the way it runs;
 * the list offers every order, and the one in force is turned over from the same list, as a second
 * press on a heading turns it: a button of its own cost the width the order's name needed.
 *
 * It stands in a table's heading, so its host hides it where the headings sort by themselves
 * rather than take it out: made anew for the width that holds, it lost the focus an order was
 * chosen with.
 */
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  /** The order in force, by its value among the options; empty where it is none of them. */
  chosen: string
  /** Whether the order in force runs from its greatest end. */
  descending: boolean
  options: readonly { label: string; value: string }[]
  /** The chevron alone, for a heading with no room for the order's name. */
  bare?: boolean
  /** The way the order runs in words, for assistive technology. */
  direction?: string
  /** Reached by its host's keys rather than by Tab. */
  keyed?: boolean
}>()
/** An order asked for by its value: the one in force again turns it over. */
const emit = defineEmits<{ sort: [value: string] }>()
const { t } = useI18n()

/** No order's value, so it can never be the one in force. */
const TURN = 'turn'

const said = (option: { label: string } | null | undefined) =>
  option ? option.label : t('workItem.list.sortOther')
const choose = (value: string) => emit('sort', value === TURN ? props.chosen : value)
const directionId = useId()
const describedBy = computed(() => (props.chosen && props.direction ? directionId : undefined))
const arrow = computed(() => (props.descending ? 'arrow-down' : 'arrow-up'))
const choices = computed(() => {
  if (!props.chosen) return props.options
  const turn = props.descending ? 'workItem.list.sortAscending' : 'workItem.list.sortDescending'
  return [...props.options, { label: t(turn), value: TURN }]
})
</script>

<template>
  <div class="sort-choice">
    <ChoiceSelect
      size="heading"
      :label="t('workItem.list.sortBy')"
      :placeholder="t('workItem.list.sortOther')"
      :model-value="chosen"
      :options="choices"
      :bare="bare && !chosen"
      :describedby="describedBy"
      :keyed="keyed"
      @update:model-value="choose"
    >
      <template #value="{ selected }">
        <strong class="sort-order"
          >{{ said(selected)
          }}<VIcon
            v-if="chosen"
            :name="arrow"
            :size="14"
        /></strong>
      </template>
    </ChoiceSelect>
    <span
      v-if="describedBy"
      :id="directionId"
      class="visually-hidden"
      >{{ direction }}</span
    >
  </div>
</template>

<style scoped>
.sort-choice {
  position: relative;
}

/* An order's name is never cut: a heading too narrow for the choice gives way itself. */
.sort-order {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  font: var(--font-name);
}
</style>
