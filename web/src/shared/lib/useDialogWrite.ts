import { onScopeDispose, ref, watch } from 'vue'

import { CancelListError, CutoverPendingError, planningRefusal } from '@/shared/api/planningApi.ts'

const ANSWER_TIMEOUT_MS = 30_000

export function explicitlyRefused(error: unknown): boolean {
  if (error instanceof CancelListError || error instanceof CutoverPendingError) return true
  const refusal = planningRefusal(error)
  return refusal !== null && refusal.status >= 400 && refusal.status < 500 && refusal.status !== 408
}

/**
 * A write belongs to one open draft. Changing its target, closing it externally, or
 * disposing of the component invalidates its callbacks without cancelling the request.
 * A missing answer leaves the draft locked against another submit until the user checks.
 */
export function useDialogWrite(openFor: () => string | false) {
  const busy = ref(false)
  const unconfirmed = ref(false)
  let draft = 0

  function invalidate() {
    draft += 1
    busy.value = false
    unconfirmed.value = false
  }

  watch(openFor, invalidate, { flush: 'sync' })
  onScopeDispose(invalidate)

  function acknowledge() {
    unconfirmed.value = false
  }

  async function run<T>(
    send: () => Promise<T>,
    accepted: (result: T) => void,
    refused: (error: unknown) => void,
  ) {
    if (busy.value || unconfirmed.value || openFor() === false) return
    const submitted = draft
    busy.value = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('No write confirmation')), ANSWER_TIMEOUT_MS)
    })
    try {
      const result = await Promise.race([send(), deadline])
      if (draft === submitted) accepted(result)
    } catch (error) {
      if (draft !== submitted) return
      if (explicitlyRefused(error)) refused(error)
      else unconfirmed.value = true
    } finally {
      clearTimeout(timer)
      if (draft === submitted) busy.value = false
    }
  }

  return { acknowledge, busy, run, unconfirmed }
}
