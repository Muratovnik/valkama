import { computed, onMounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useStoredRecord, windowRecords } from '@/pages/settings/composables/useStoredRecord.ts'

import {
  alertRefusalDetail,
  fetchAlertSettings,
  isAlertEvent,
  saveAlertSettings,
} from '@/shared/api/alertsApi.ts'
import type { AlertChange, AlertSettings } from '@/shared/api/alertsApi.ts'
import { uiError, uiLoading, uiReady } from '@/shared/api/platformUiState.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import { failureMessage, typedFailure } from '@/shared/api/typedFailure.ts'

const PANEL_PAYLOAD = true as const

/** The server's words for a refusal, otherwise the product's for the failure. */
export function useAlertFailureText() {
  const { t } = useI18n()
  return (error: unknown): string => {
    const detail = alertRefusalDetail(error)
    if (detail !== null) return detail
    const message = failureMessage(typedFailure(error))
    return t(message.key, message.params ?? {})
  }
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
      failureText: (error, uncertain) =>
        t(uncertain ? 'alerts.unconfirmed' : 'alerts.saveFailed', { reason: reasonOf(error) }),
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
