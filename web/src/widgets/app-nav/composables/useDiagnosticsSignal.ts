import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useDocumentVisibility, useIntervalFn, useTimeoutFn } from '@vueuse/core'

import { fetchDoctorReport } from '@/shared/api/doctorApi.ts'
import { RETRY_MS, useDiagnosticsStore } from '@/shared/stores/diagnosticsStore.ts'

/** The first look at whether a check is due comes a minute after the page opened, so the check
 *  does not compete with what the page itself reads. */
const FIRST_MS = 60_000
/** Then the page looks this often. */
const TICK_MS = 5 * 60_000

/**
 * What the rail says of diagnostics: how many remarks the reader has not looked at, in words,
 * or nothing. A report is asked for here only when the last one, whoever asked for it, is old
 * enough (`RECHECK_MS`), only by a page in sight, and by one window at a time.
 */
export function useDiagnosticsSignal() {
  const { t } = useI18n()
  const store = useDiagnosticsStore()
  const visibility = useDocumentVisibility()

  async function ask() {
    if (!store.due()) return
    // Put off first: a window that gets here next, or a check that never answers, asks no more.
    store.postpone(RETRY_MS)
    try {
      store.record(await fetchDoctorReport())
    } catch {
      // The next one is due in a while; the page of diagnostics says what is wrong with it.
    }
  }

  function look() {
    if (visibility.value !== 'visible' || !store.due()) return
    void navigator.locks.request('valkama-diagnostics', { ifAvailable: true }, async (lock) => {
      if (lock) await ask()
    })
  }
  useTimeoutFn(look, FIRST_MS)
  useIntervalFn(look, TICK_MS)

  return computed(() =>
    store.unseen ? t('navigation.diagnosticsNew', { count: store.unseen }) : '',
  )
}
