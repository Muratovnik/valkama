<script setup lang="ts">
/**
 * What a million tokens of each model costs and whose price that is, in groups in the order one
 * stands over another: the models without a price first, as they need one, then the owner's own
 * prices, then those of LiteLLM's list and of the release. A model whose own price is in force
 * stands with the owner's prices alone, and its row says what it would cost without; a price of
 * the owner's not in force now says so, beside the row of the one that is. Requests that name no
 * model stand among the models without a price and apart from them: no price can be theirs.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { lastDay } from '@/pages/settings/utils/ownPriceDraft.ts'

import type { ModelPrice, ModelPrices, OwnPrice, TokenPrices } from '@/shared/api/pricesApi.ts'
import { dayFrom } from '@/shared/lib/periodDays.ts'
import ChartTable from '@/shared/ui/ChartTable.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ prices: ModelPrices }>()
const emit = defineEmits<{ add: [model: string]; edit: [own: OwnPrice] }>()

/** A model's name takes what the three figures leave; under the least width the table scrolls. */
const LAYOUT = { columns: ['auto', '4.5rem', '4.5rem', '4.5rem'], least: '19rem' }
const FIGURES = ['input', 'cachedRead', 'output'] as const

interface Row {
  details: string[]
  figures: [string, string][]
  key: string
  name: string
  model?: string
  own?: OwnPrice
}

const { t, d, n } = useI18n()

const figures = (prices: TokenPrices) => ({
  input: n(prices.input, 'rate'),
  cachedRead: n(prices.cached_read, 'rate'),
  output: n(prices.output, 'rate'),
})

function detailOf(one: ModelPrice) {
  if (!one.prices) {
    if (!one.published) return t('settings.prices.unpublished')
    return t(props.prices.checked_at ? 'settings.prices.unlisted' : 'settings.prices.notFetched')
  }
  return one.since && one.before
    ? t('settings.prices.since', { day: d(one.since, 'longDate'), ...figures(one.before) })
    : ''
}

const rowOf = (one: ModelPrice): Row => ({
  key: one.model,
  name: one.model,
  details: [detailOf(one)].filter(Boolean),
  figures: one.prices ? Object.entries(figures(one.prices)) : [],
  model: one.prices ? undefined : one.model,
})

/** The days it is for, whether it is in force, and what it stands over. */
function ownDetails(own: OwnPrice) {
  const days = {
    since: d(own.since, 'longDate'),
    until: own.until ? d(dayFrom(lastDay(own.until)), 'longDate') : '',
  }
  const details = [t(`settings.prices.own.${own.until ? 'days' : 'from'}`, days)]
  if (own.state === 'in_force')
    details.push(
      own.instead
        ? t(`settings.prices.own.instead.${own.instead.source}`, figures(own.instead.prices))
        : t('settings.prices.own.instead.none'),
    )
  else details.push(t(`settings.prices.own.state.${own.state}`))
  if (own.recounting) details.push(t('settings.prices.own.recounting'))
  else if (own.kept) details.push(t('settings.prices.own.kept', { count: n(own.kept) }, own.kept))
  return details
}

const ownRows = computed<Row[]>(() =>
  props.prices.own.map((own) => ({
    key: `${own.model} ${own.since}`,
    name: own.model,
    details: ownDetails(own),
    figures: Object.entries(figures(own.prices)),
    own,
  })),
)
const unnamedRows = computed<Row[]>(() =>
  props.prices.unnamed
    ? [
        {
          key: '',
          name: t('settings.prices.unnamed'),
          details: [t('settings.prices.unnamedWhy')],
          figures: [],
        },
      ]
    : [],
)
const from = (source: ModelPrice['source']) =>
  props.prices.models.filter((one) => one.source === source).map((one) => rowOf(one))
const groups = computed(() =>
  [
    { group: 'missing', rows: [...from(null), ...unnamedRows.value] },
    { group: 'own', rows: ownRows.value },
    { group: 'litellm', rows: from('litellm') },
    { group: 'release', rows: from('release') },
  ].filter(({ rows }) => rows.length),
)
/** What a name says under itself; an own price's words stand in a row of their own. */
const beside = (row: Row) => (row.own ? [] : row.details)
/** The columns a press takes in a row with no figures; the name and its words take the rest. */
const PRESS_SPAN = 2
function spanOf(row: Row) {
  if (row.figures.length) return 1
  return 1 + FIGURES.length - (row.model ? PRESS_SPAN : 0)
}
</script>

<template>
  <ChartTable
    :label="t('settings.prices.table.label')"
    :empty="!groups.length"
    :words="{ empty: t('settings.prices.table.none') }"
    :layout="LAYOUT"
  >
    <thead>
      <tr>
        <th
          scope="col"
          class="chart-cell chart-heading"
        >
          {{ t('settings.prices.table.model') }}
        </th>
        <th
          v-for="kind in FIGURES"
          :key="kind"
          scope="col"
          class="chart-cell chart-heading"
          data-numeric="true"
        >
          {{ t(`settings.prices.table.${kind}`) }}
        </th>
      </tr>
    </thead>
    <tbody
      v-for="{ group, rows } in groups"
      :key="group"
      :data-price-source="group"
    >
      <tr>
        <th
          scope="rowgroup"
          class="chart-cell price-table-source"
          :colspan="1 + FIGURES.length"
        >
          {{ t(`settings.prices.group.${group}`) }}
        </th>
      </tr>
      <template
        v-for="row in rows"
        :key="row.key"
        ><tr :data-model="row.name">
          <th
            scope="row"
            class="chart-cell chart-name"
            :colspan="spanOf(row)"
          >
            {{ row.name }}
            <span
              v-for="detail in beside(row)"
              :key="detail"
              class="chart-detail"
              >{{ detail }}</span
            >
          </th>
          <td
            v-if="row.model"
            class="chart-cell"
            data-numeric="true"
            :colspan="PRESS_SPAN"
          >
            <VButton
              size="compact"
              :aria-label="t('settings.prices.own.addName', { name: row.name })"
              :disabled="!prices.own_readable"
              @click="emit('add', row.model)"
              >{{ t('settings.prices.own.set') }}</VButton
            >
          </td>
          <td
            v-for="[kind, price] in row.figures"
            :key="kind"
            class="chart-cell"
            data-numeric="true"
          >
            {{ price }}
          </td>
        </tr>
        <tr v-if="row.own">
          <td
            class="chart-cell price-table-own"
            :colspan="1 + FIGURES.length"
          >
            <span
              v-for="detail in row.details"
              :key="detail"
              class="chart-detail"
              >{{ detail }}</span
            >
            <VButton
              class="price-table-press"
              size="compact"
              :aria-label="t('settings.prices.own.editName', { name: row.name })"
              :disabled="!prices.own_readable"
              @click="emit('edit', row.own)"
              >{{ t('settings.prices.own.change') }}</VButton
            >
          </td>
        </tr></template
      >
    </tbody>
  </ChartTable>
</template>

<style scoped src="@/shared/ui/chartTable.css"></style>

<style scoped>
/* Where the prices under it are from: set over its rows, apart from the group before. */
.price-table-source {
  padding-block-start: var(--space-4);
  color: var(--color-text-tertiary);
  font: var(--font-name);
}

/* What a price of the owner's own says of itself has the whole width, under its figures. */
.price-table-own {
  padding-block-start: 0;
}

.price-table-press {
  display: flex;
  margin-block-start: var(--space-2);
}
</style>
