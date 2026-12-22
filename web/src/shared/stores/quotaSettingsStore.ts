import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'

import { fetchQuotaSettings, saveQuotaSettings } from '@/shared/api/quotaApi.ts'
import type { QuotaSettings } from '@/shared/api/quotaApi.ts'
import { failureMessage, typedFailure } from '@/shared/api/typedFailure.ts'

/**
 * The tab holding the quota switch and Diagnostics unmount each other. Both wait for this tab's writes before
 * reading the server again, even if the whole Settings page has closed in between.
 */
export const useQuotaSettingsStore = defineStore('quotaSettings', () => {
  const shown = shallowRef<QuotaSettings | null>(null)
  const loadFailed = ref(false)
  const failure = shallowRef<ReturnType<typeof failureMessage> | null>(null)
  let saved: QuotaSettings | null = null
  let failedPoll: boolean | undefined
  let writes = Promise.resolve()
  let reading: Promise<void> | null = null

  /** A later read can confirm the requested state even when its PUT lost the reply. */
  async function checkStored() {
    saved = await fetchQuotaSettings()
    if (saved.poll === failedPoll) {
      failedPoll = undefined
      failure.value = null
    }
  }

  function load() {
    if (reading) return reading
    shown.value = null
    loadFailed.value = false
    reading = writes.then(async () => {
      try {
        await checkStored()
        shown.value = saved
      } catch {
        loadFailed.value = true
      } finally {
        reading = null
      }
    })
    return reading
  }

  async function checkFailure(error: unknown, poll: boolean, write: Promise<void>) {
    const cause = typedFailure(error)
    // A transport failure, bad receipt or 5xx can follow a committed write.
    // Do not roll back to an old value unless it is still known to hold.
    if (cause.status === null || cause.status >= 500) saved = null
    if (writes !== write) return
    failedPoll = poll
    if (!saved && !reading) {
      try {
        await checkStored()
      } catch {
        if (writes === write && !reading) loadFailed.value = true
      }
    }
    if (writes === write && failedPoll !== undefined) failure.value = failureMessage(cause)
  }

  function setPoll(poll: boolean) {
    if (shown.value === null) return
    shown.value = { poll }
    failedPoll = undefined
    failure.value = null
    // A later press can ask for the same value again. Only the last write can roll it back.
    const write: Promise<void> = writes.then(async () => {
      try {
        saved = await saveQuotaSettings({ poll })
      } catch (error) {
        await checkFailure(error, poll, write)
      }
      if (writes === write && !reading) shown.value = saved
    })
    writes = write
  }

  return { shown, loadFailed, failure, load, setPoll, settled: () => writes }
})
