<script setup lang="ts">
/**
 * What a million tokens of each model in use costs, where that price is from, and how it is
 * kept up to date: by a press, or by itself once the owner switches it on. Until one of the two
 * Valkama asks nobody, and the switch says whom it will ask and what the change of a price does.
 *
 * The models stand in groups by where their price is from, those without one first: they are
 * what an update is for. A price that changed says since when and what it was.
 */
import { storeToRefs } from 'pinia'
import { computed, onBeforeMount, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import SettingsGroup from '@/pages/settings/components/SettingsGroup.vue'
import SettingsRow from '@/pages/settings/components/SettingsRow.vue'
import { useFieldArrival } from '@/pages/settings/utils/fieldArrival.ts'

import { uiError, uiLoading } from '@/shared/api/platformUiState.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import type { ModelPrice } from '@/shared/api/pricesApi.ts'
import type { FailureMessage } from '@/shared/api/typedFailure.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import { useModelPricesStore } from '@/shared/stores/modelPricesStore.ts'
import ChartTable from '@/shared/ui/ChartTable.vue'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import ToggleSwitch from '@/shared/ui/ToggleSwitch.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ focused?: boolean }>()
const emit = defineEmits<{ diagnostics: [] }>()

/** A model's name takes what the three figures leave; under the least width the table scrolls. */
const LAYOUT = { columns: ['auto', '4.5rem', '4.5rem', '4.5rem'], least: '19rem' }
const GROUPS = ['missing', 'litellm', 'release'] as const
const FIGURES = ['input', 'cachedRead', 'output'] as const

const { t, d, n } = useI18n()

const moment = useMoment()
const sheet = useTemplateRef<InstanceType<typeof SettingsGroup>>('sheet')
const store = useModelPricesStore()
const { shown, loadFailed, refreshing, changes, switchFailure, refreshFailure } = storeToRefs(store)
const { held } = useLoadingPresence(() => shown.value === null && !loadFailed.value)
const panelState = computed<PlatformUiState<true>>(() =>
  loadFailed.value && !held.value ? uiError(t('settings.prices.loadFailed')) : uiLoading(),
)

const reasonOf = (message: FailureMessage) => t(message.key, message.params ?? {})
const saveFailure = computed(() =>
  switchFailure.value
    ? t('settings.prices.auto.saveFailed', { reason: reasonOf(switchFailure.value) })
    : '',
)
const updateFailure = computed(() => {
  if (refreshing.value) return ''
  if (refreshFailure.value)
    return t('settings.prices.update.unanswered', { reason: reasonOf(refreshFailure.value) })
  const failure = shown.value?.failure
  return failure
    ? t('settings.prices.update.failed', {
        moment: moment(failure.at),
        reason: failure.reason,
      })
    : ''
})
/** An attribute that is absent, rather than false, while nothing is under way. */
const refreshingMark = computed(() => refreshing.value || undefined)
const pressLabel = computed(() =>
  t(refreshing.value ? 'settings.prices.update.running' : 'settings.prices.update.press'),
)
const lastUpdate = computed(() =>
  shown.value?.checked_at ? moment(shown.value.checked_at) : t('settings.prices.update.never'),
)
const outcome = computed(() => {
  if (!changes.value) return ''
  const { added, changed } = changes.value
  const said = [
    added.length ? t('settings.prices.update.added', { models: added.join(', ') }) : '',
    changed.length ? t('settings.prices.update.changed', { models: changed.join(', ') }) : '',
  ].filter(Boolean)
  return said.join(' ') || t('settings.prices.update.none')
})

const figures = (prices: NonNullable<ModelPrice['prices']>) => ({
  input: n(prices.input, 'rate'),
  cachedRead: n(prices.cached_read, 'rate'),
  output: n(prices.output, 'rate'),
})

function detailOf(one: ModelPrice) {
  if (!one.prices) {
    if (!one.published) return t('settings.prices.unpublished')
    return t(shown.value?.checked_at ? 'settings.prices.unlisted' : 'settings.prices.notFetched')
  }
  return one.since && one.before
    ? t('settings.prices.since', { day: d(one.since, 'longDate'), ...figures(one.before) })
    : ''
}

const groups = computed(() =>
  GROUPS.map((group) => ({
    group,
    rows: (shown.value?.models ?? [])
      .filter((one) => (one.source ?? 'missing') === group)
      .map((one) => ({
        model: one.model,
        detail: detailOf(one),
        cells: one.prices ? Object.entries(figures(one.prices)) : [],
        // With no figures the name's cell takes their columns, and its words their room.
        span: one.prices ? 1 : 1 + FIGURES.length,
      })),
  })).filter(({ rows }) => rows.length),
)

// The press Diagnostics sends a reader for, or the Retry a failed read offers in its place.
useFieldArrival(
  () => Boolean(props.focused),
  () => {
    if (held.value) return ''
    if (shown.value) return 'press'
    return loadFailed.value ? 'retry' : ''
  },
  () =>
    (sheet.value?.$el as HTMLElement | undefined)?.querySelector(
      '.settings-prices-update, .settings-prices-panel button',
    ),
)

onBeforeMount(store.load)
</script>

<template>
  <SettingsGroup
    ref="sheet"
    :title="t('settings.prices.title')"
  >
    <template
      v-if="focused"
      #note
    >
      <VButton
        size="compact"
        class="settings-prices-press settings-prices-return"
        @click="emit('diagnostics')"
        >{{ t('settings.diagnostics.returnCheck') }}</VButton
      >
    </template>
    <div
      v-if="!shown || held"
      class="settings-prices-panel"
    >
      <PlatformStatePanel
        :key="panelState.status"
        outline="fields"
        :state="panelState"
        compact
        @retry="store.load"
      />
    </div>
    <template v-else>
      <SettingsRow
        :label="t('settings.prices.auto.label')"
        :hint="t('settings.prices.auto.hint')"
        :failure="saveFailure"
      >
        <ToggleSwitch
          class="settings-prices-press"
          :model-value="shown.auto"
          :label="t('settings.prices.auto.label')"
          :on-label="t('settings.prices.auto.on')"
          :off-label="t('settings.prices.auto.off')"
          @update:model-value="store.setAuto"
        />
      </SettingsRow>
      <SettingsRow
        :label="t('settings.prices.update.label')"
        :hint="lastUpdate"
        :failure="updateFailure"
      >
        <VButton
          class="settings-prices-press settings-prices-update"
          :aria-disabled="refreshingMark"
          :aria-busy="refreshingMark"
          @click="store.refresh"
          >{{ pressLabel }}</VButton
        >
        <span
          class="settings-prices-outcome"
          role="status"
          >{{ outcome }}</span
        >
      </SettingsRow>
      <div class="settings-prices-panel">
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
                class="chart-cell settings-prices-source"
                :colspan="1 + FIGURES.length"
              >
                {{ t(`settings.prices.group.${group}`) }}
              </th>
            </tr>
            <tr
              v-for="row in rows"
              :key="row.model"
              :data-model="row.model"
            >
              <th
                scope="row"
                class="chart-cell chart-name"
                :colspan="row.span"
              >
                {{ row.model }}
                <span
                  v-if="row.detail"
                  class="chart-detail"
                  >{{ row.detail }}</span
                >
              </th>
              <td
                v-for="[kind, price] in row.cells"
                :key="kind"
                class="chart-cell"
                data-numeric="true"
              >
                {{ price }}
              </td>
            </tr>
          </tbody>
        </ChartTable>
      </div>
    </template>
  </SettingsGroup>
</template>

<style scoped src="@/shared/ui/chartTable.css"></style>

<style scoped>
/* The rows' own inset; the sheet is the ground the table's held cells are laid on. */
.settings-prices-panel {
  --color-chart-table-ground: var(--color-surface);

  padding: var(--space-4);
}

/* Only as wide as what it says: a press beside a switch or a button's words is not on it. */
.settings-prices-press {
  justify-self: start;
}

.settings-prices-outcome {
  font: var(--font-detail);
  overflow-wrap: anywhere;

  &:empty {
    display: none;
  }
}

/* Where the prices under it are from: set over its rows, apart from the group before. */
.settings-prices-source {
  padding-block-start: var(--space-4);
  color: var(--color-text-tertiary);
  font: var(--font-name);
}
</style>
