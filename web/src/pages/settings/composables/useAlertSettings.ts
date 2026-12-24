import { computed, onMounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useStoredRecord, windowRecords } from '@/pages/settings/composables/useStoredRecord.ts'

import {
  alertRefusal,
  fetchAlertSettings,
  isAlertEvent,
  saveAlertSettings,
} from '@/shared/api/alertsApi.ts'
import type { AlertChange, AlertSettings } from '@/shared/api/alertsApi.ts'
import { uiError, uiLoading, uiReady } from '@/shared/api/platformUiState.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import { saidWithin } from '@/shared/lib/failureWords.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'
import { callFailure } from '@/shared/lib/refusalWords.ts'

const PANEL_PAYLOAD = true as const

/** Why a call to the alert service failed. */
export function useAlertFailureText() {
  const { t } = useI18n()
  return (error: unknown): FailureWords => callFailure(error, alertRefusal(error), t)
}

const useRecords =
  windowRecords<
    ReturnType<typeof useStoredRecord<AlertSettings, AlertChange['key'], AlertChange>>
  >()

/** The stored alert settings, written through the page's one write queue. */
export function useAlertSettings(locale: () => string) {
  const { t } = useI18n()
  const reasonOf = useAlertFailureText()
  const records = useRecords()
  const stored =
    records.get('alerts') ??
    useStoredRecord<AlertSettings, AlertChange['key'], AlertChange>({
      read: fetchAlertSettings,
      write: saveAlertSettings,
      slotOf: (key) => key,
      apply: (record, { key, value }) =>
        isAlertEvent(key)
          ? { ...record, events: { ...record.events, [key]: value } }
          : { ...record, [key]: value },
      isApplied: (record, { key, value }) =>
        (isAlertEvent(key) ? record.events[key] : record[key]) === value,
      // A refusal is an answer: nothing was written, so there is nothing to read again.
      refused: (error) => alertRefusal(error) !== null,
      failureText: (error, uncertain) =>
        saidWithin(reasonOf(error), (reason) =>
          t(uncertain ? 'alerts.unconfirmed' : 'alerts.saveFailed', { reason }),
        ),
    })
  records.set('alerts', stored)
  const settings = stored.record
  const language = () => (locale() === 'ru' ? 'ru' : 'en')
  let localeChangedWhileLoading = false

  const panelState = computed<PlatformUiState<true>>(() => {
    if (settings.value !== null) return uiReady(PANEL_PAYLOAD)
    return stored.loadFailed.value ? uiError('alerts.loadFailed') : uiLoading()
  })

  function update(change: AlertChange) {
    stored.put(change.key, change)
  }

  function saveLanguage() {
    update({ key: 'locale', value: language() })
  }

  // Toasts are written in the interface's language, so changing it here changes theirs.
  watch(locale, () => {
    if (settings.value === null) localeChangedWhileLoading = true
    else saveLanguage()
  })

  async function load() {
    await stored.load()
    if (settings.value === null || !localeChangedWhileLoading) return
    localeChangedWhileLoading = false
    if (settings.value.locale !== language()) saveLanguage()
  }

  onMounted(load)

  return {
    settings,
    confirmed: stored.confirmed,
    panelState,
    load,
    update,
    failureOf: stored.failureOf,
    saveLanguage,
  }
}
