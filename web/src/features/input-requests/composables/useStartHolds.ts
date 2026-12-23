import { computed, ref, shallowRef } from 'vue'

import { useBatchSend } from '@/features/input-requests/composables/useBatchSend.ts'
import { announceRequestWrite } from '@/features/input-requests/composables/useInputRequests.ts'

import type { StartHold } from '@/shared/api/inputRequestModel.ts'
import { startWorkItem } from '@/shared/api/planningClosingApi.ts'

/** A goal or stage that waits for the person's word to start, and how its start goes. */
export interface StartRow {
  /** Its write is out. */
  busy: boolean
  /** What its last write ended with, when it did not go. */
  error: unknown
  hold: StartHold
  key: string
}

/**
 * The goals and stages that wait for the person's word, as the list's read brings them, and the
 * word itself: one write each, the one their own card sends.
 *
 * What went leaves at once and does not come back with a read that began before it. What did not
 * go stays with its reason and can be sent again. Every end is told to all who read the questions,
 * so the list, the card and the other windows read again; a row somebody else started leaves so.
 */
export function useStartHolds(holds: () => readonly StartHold[]) {
  const { out, result, send, sending } = useBatchSend<StartRow>()
  /** By the hold and not by the goal: held again, the goal waits under a new one. */
  const started = ref<ReadonlySet<string>>(new Set())
  const failed = shallowRef<ReadonlyMap<string, unknown>>(new Map())
  const rows = computed<StartRow[]>(() =>
    holds()
      .map((hold) => ({ hold, key: `${hold.target.space_ref.data_scope_id}/${hold.request_id}` }))
      .filter(({ key }) => !started.value.has(key))
      .map((row) => ({ ...row, busy: out.value.has(row.key), error: failed.value.get(row.key) })),
  )
  /** What a press can start now: an attached store is only read. */
  const startable = computed(() =>
    rows.value.filter(({ busy, hold }) => !busy && hold.target.writable),
  )

  /** Starts the rows of these keys that still can; false where none does. */
  async function start(keys: readonly string[]) {
    const going = startable.value.filter(({ key }) => keys.includes(key))
    if (!going.length) return false
    await send<unknown>(
      going,
      async ({ hold }) => {
        try {
          await startWorkItem(hold.target.reference, 'now')
          return null
        } catch (error) {
          return () => error
        }
      },
      (errors) => {
        const kept = [...failed.value].filter(([key]) => !keys.includes(key))
        failed.value = new Map([...kept, ...errors])
        started.value = new Set([
          ...started.value,
          ...going.flatMap(({ key }) => (errors.has(key) ? [] : [key])),
        ])
      },
    )
    announceRequestWrite()
    return true
  }

  return {
    /** The reader left the tab: what the line says of the last start is read. */
    leave: () => {
      result.value = null
    },
    result,
    rows,
    sending,
    start,
    startable,
  }
}
