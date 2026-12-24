<script setup lang="ts" generic="Row extends OptionRow">
/**
 * One facet of a filter's panel: its values as chips that wrap, every facet drawn alike. A long
 * facet starts with a field that says what it looks for.
 *
 * A facet of a few values stands open where its host says so (`standing`), so a state and a
 * priority are one press away; a long one opens on request and says how many it holds chosen.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { holdsTerm, termOf } from '@/shared/lib/textFold.ts'
import type { OptionRow } from '@/shared/ui/choiceControls.ts'
import type { FacetValues } from '@/shared/ui/facetMenu.ts'
import ToggleChip from '@/shared/ui/ToggleChip.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'
import WaitPlace from '@/shared/ui/wait/WaitPlace.vue'

const props = withDefaults(
  defineProps<{
    name: string
    /** What the field of a long facet looks for, «Name of the project»; none for a short one. */
    search?: string
    /** Open from the start while its values are few. */
    standing?: boolean
    /** What a press on a value already chosen does, where it does more than take it out. */
    pressHint?: (row: Row) => string | undefined
    values: () => FacetValues<Row>
  }>(),
  { search: undefined, pressHint: undefined, standing: false },
)

const emit = defineEmits<{ choose: [key: string]; expand: [open: boolean]; pick: [key: string] }>()

/** The most values a facet shows before «Show more», and before it folds. */
const FEW = 12

const { t } = useI18n()
/** Values still being read may be many, so their facet waits folded and does not open by itself. */
const isShort = ({ rows, waits }: FacetValues<Row>) => rows.length <= FEW && !waits
const open = ref(props.standing && isShort(props.values()))
watch(open, (value) => emit('expand', value))
const query = ref('')
const limit = ref(FEW)
watch(query, () => {
  limit.value = FEW
})
const list = computed(() => props.values())
const waits = computed(() => list.value.waits === true)
const rows = computed(() => {
  const term = termOf(query.value)
  return list.value.rows.filter(
    (row) => holdsTerm(row.text, term) || (row.detail && holdsTerm(row.detail, term)),
  )
})
/** The few that stand first, and every chosen one past them, each in its own place. */
const shown = computed(() => rows.value.filter((row, at) => at < limit.value || row.selected))
const searches = computed(() => (list.value.rows.length > FEW ? props.search : undefined))
const chosen = computed(() => list.value.rows.filter((row) => row.selected).length)

/** The row stands for work without the value, as `FacetSource` marks it. */
const isExcluded = (row: Row) => row.icon === 'close'

function rowName(row: Row) {
  const name = row.name ?? row.text
  return row.detail ? `${name} ${row.detail}` : name
}
</script>
<template>
  <VDisclosure
    v-model:open="open"
    class="filter-group"
    trailing
  >
    <template #summary
      >{{ name
      }}<span
        v-if="chosen && !open"
        class="filter-chosen"
      >
        {{ chosen }}</span
      ></template
    >
    <div
      v-if="open"
      class="filter-options"
    >
      <WaitPlace
        form="options"
        :waiting="waits"
      >
        <VTextInput
          v-if="searches"
          v-model="query"
          type="search"
          :label="searches"
          :placeholder="searches"
          hide-label
          search-icon
        />
        <div class="filter-values">
          <ToggleChip
            v-for="row in shown"
            :key="row.key"
            v-tooltip.detail="pressHint?.(row)"
            class="filter-value"
            :pressed="!!row.selected"
            :excluded="isExcluded(row)"
            :aria-label="rowName(row)"
            @toggle="emit('pick', row.key)"
          >
            <span class="value-word">
              <slot :row="row">{{ row.text }}</slot>
              <span
                v-if="row.detail"
                class="value-path"
                >{{ row.detail }}</span
              >
            </span>
          </ToggleChip>
          <VButton
            v-if="rows.length > shown.length"
            variant="text"
            @click="limit += 4 * FEW"
            >{{ t('workItem.filter.more') }}</VButton
          >
          <p
            v-if="list.note || !rows.length"
            class="filter-note"
            role="status"
          >
            {{ list.note ?? t('workItem.filter.noMatches') }}
          </p>
        </div>
        <div
          v-if="list.choices"
          class="filter-values"
        >
          <ToggleChip
            v-for="choice in list.choices"
            :key="choice.key"
            :pressed="!!choice.selected"
            :aria-label="choice.name"
            @toggle="emit('choose', choice.key)"
            >{{ choice.name }}</ToggleChip
          >
        </div>
      </WaitPlace>
    </div>
  </VDisclosure>
</template>
<style scoped>
/* The name is a press of its own with an inset round it: the inset goes out of the column, so the
   name starts where the values under it do. */
.filter-group {
  margin-inline: calc(-1 * var(--space-2));
}

.filter-options {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-2);
  min-width: 0;
  padding-inline: var(--space-2);
}

.filter-chosen {
  color: var(--color-text-muted);
  font-variant-numeric: tabular-nums;
}

.filter-values {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
}

/* A goal's title is longer than a chip: it wraps inside one, and the chip never leaves its row. */
.filter-value {
  flex: 0 1 auto;
  min-width: 0;
  max-inline-size: 100%;
  padding-block: var(--space-1);
  text-align: start;
  white-space: normal;
}

.value-word {
  min-width: 0;
  overflow-wrap: anywhere;
}

.value-path {
  display: block;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.filter-note {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
