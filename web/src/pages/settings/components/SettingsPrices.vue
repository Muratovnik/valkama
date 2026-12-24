<script setup lang="ts">
/**
 * What a million tokens of each model in use costs, where that price is from, and how it is
 * kept up to date: by a press, or by itself once the owner switches it on. Until one of the two
 * Valkama asks nobody, and the switch says whom it will ask and what the change of a price does.
 *
 * A price of the owner's own is added here, or from the row of a model without one, and changed
 * from its own row (`PriceTable`); `OwnPriceDialog` asks for it. While the requests it reaches are
 * being recounted, the tab is read again every few seconds, so it says when that is done.
 */
import { storeToRefs } from 'pinia'
import { computed, onBeforeMount, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useIntervalFn } from '@vueuse/core'

import OwnPriceDialog from '@/pages/settings/components/OwnPriceDialog.vue'
import PriceTable from '@/pages/settings/components/PriceTable.vue'
import SettingsGroup from '@/pages/settings/components/SettingsGroup.vue'
import SettingsRow from '@/pages/settings/components/SettingsRow.vue'
import { useFieldArrival } from '@/pages/settings/utils/fieldArrival.ts'

import { uiError, uiLoading } from '@/shared/api/platformUiState.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import type { OwnPrice, OwnPriceWrite } from '@/shared/api/pricesApi.ts'
import type { FailureMessage } from '@/shared/api/typedFailure.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import { useModelPricesStore } from '@/shared/stores/modelPricesStore.ts'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import ToggleSwitch from '@/shared/ui/ToggleSwitch.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ focused?: boolean }>()
const emit = defineEmits<{ diagnostics: [] }>()

const { t } = useI18n()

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
const updateFailure = computed((): FailureWords => {
  if (refreshing.value) return ''
  if (refreshFailure.value)
    return t('settings.prices.update.unanswered', { reason: reasonOf(refreshFailure.value) })
  const failure = shown.value?.failure
  return failure
    ? {
        text: t('settings.prices.update.failed', { moment: moment(failure.at) }),
        answer: failure.reason,
      }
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

/** What the dialog is open for: a price to change, or a new one, for a model or for any. */
const asked = ref<{ editing: OwnPrice | null; model: string } | null>(null)
const add = (model = '') => (asked.value = { editing: null, model })
const edit = (editing: OwnPrice) => (asked.value = { editing, model: editing.model })
const save = (price: OwnPriceWrite | null, replaces: OwnPrice | null) =>
  store.changeOwn(price, replaces && { model: replaces.model, since: replaces.since })
const ownFailure = computed(() =>
  shown.value?.own_readable === false ? t('settings.prices.own.unreadable') : '',
)

const RECOUNT_MS = 5000
useIntervalFn(() => {
  if (shown.value?.own.some((own) => own.recounting)) void store.load()
}, RECOUNT_MS)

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
      <SettingsRow
        :label="t('settings.prices.own.label')"
        :hint="t('settings.prices.own.hint')"
        :failure="ownFailure"
      >
        <VButton
          class="settings-prices-press settings-prices-add"
          :disabled="!shown.own_readable"
          @click="add()"
          >{{ t('settings.prices.own.add') }}</VButton
        >
      </SettingsRow>
      <div class="settings-prices-panel">
        <PriceTable
          :prices="shown"
          @add="add"
          @edit="edit"
        />
      </div>
      <OwnPriceDialog
        v-if="asked"
        :editing="asked.editing"
        :model="asked.model"
        :prices="shown"
        :save="save"
        @close="asked = null"
      />
    </template>
  </SettingsGroup>
</template>

<style scoped>
/* The rows' own inset; the sheet is the ground the table's held cells are laid on. */
.settings-prices-panel {
  --color-chart-table-ground: var(--color-surface);

  padding: var(--space-4);

  /* The names the table keeps beside its prices stay under the page's own tabs. */
  isolation: isolate;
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
</style>
