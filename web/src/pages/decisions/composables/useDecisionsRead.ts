/**
 * The read of the Agent decisions page: every decision of its scope, point and period, read page
 * after page of the server's 200 (`readDecisions`) and held as one state the page's shared panel
 * draws (`PlatformStatePanel`).
 *
 * The first read draws the first page and then the complete table, saying how many of how many are read, so a
 * long period shows its newest at once. Once something is drawn, a read again of the same view
 * replaces it only when it has read the whole, so nothing blinks or shrinks; a read of another
 * view keeps the last one drawn and dimmed (`pending`) until its own first page lands, so the last
 * view is never shown as the current one. A read again that fails keeps what is drawn and says it
 * could not refresh; a first read that fails is the shared error panel with its retry. A newer
 * read stops an older one still under way.
 *
 * How many decisions each point has in the scope and the period (`counts`) stands apart from the
 * state, since a view with none of its own still says how many the others hold.
 *
 * Reading stops at `MOST` decisions, the newest, and the table says how many there are in all.
 */
import { computed, ref, shallowRef } from 'vue'

import { usePeriodRead } from '@/widgets/period-bar/composables/usePeriodRead.ts'

import { readDecisions } from '@/shared/api/decisionsApi.ts'
import type { Decision, DecisionCounts, DecisionsQuery } from '@/shared/api/decisionsApi.ts'
import { uiDegraded, uiEmpty, uiError, uiLoading, uiReady } from '@/shared/api/platformUiState.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'

/** The most decisions a view reads: 25 pages of 200. */
export const MOST = 5000

/** What the table draws: the decisions read so far, how many there are, whether more are on the way. */
export interface DecisionsShown {
  items: Decision[]
  reading: boolean
  received: number
  total: number
}

function hasMore(received: number, total: number) {
  return received < Math.min(total, MOST)
}

function failedRead(
  kept: DecisionsShown | null,
  observedAt: string | null,
): PlatformUiState<DecisionsShown> {
  if (!kept || observedAt === null) return uiError('decisions.failed')
  const reason = hasMore(kept.received, kept.total)
    ? 'decisions.interrupted'
    : 'decisions.refreshFailed'
  return uiDegraded({ ...kept, reading: false }, observedAt, reason)
}

export function useDecisionsRead(options: {
  /** What the read asks; null for a period that cannot be read yet. */
  query: () => DecisionsQuery | null
  /** The view the read is of, its scope with it: a read again keeps it, another view does not. */
  view: () => unknown
}) {
  const state = shallowRef<PlatformUiState<DecisionsShown>>(uiLoading())
  /** The last view is drawn, dimmed, while another view's first page is on its way. */
  const pending = ref(false)
  /** The last answer's counts; null while the view shown has none. */
  const counts = shallowRef<DecisionCounts | null>(null)
  let observedAt: string | null = null
  let shownKey: string | null = null

  const drawn = () => {
    const now = state.value
    return now.status === 'ready' || now.status === 'degraded' ? now.payload : null
  }

  async function read(signal: AbortSignal) {
    const wanted = options.query()
    if (wanted === null) {
      pending.value = false
      shownKey = null
      counts.value = null
      state.value = uiEmpty('decisions.incomplete')
      return null
    }
    const key = JSON.stringify(options.view())
    const again = key === shownKey && drawn() !== null
    pending.value = !again && drawn() !== null
    if (drawn() === null) state.value = uiLoading()
    let partial: DecisionsShown | null = null
    const show = (
      page: { counts: DecisionCounts; items: Decision[]; total: number },
      offset: number,
    ) => {
      if (signal.aborted) return
      const { items, total } = page
      counts.value = page.counts
      const received = offset + items.length
      const reading = hasMore(received, total)
      // Validate each fresh page once. Keep the table on the same first page until the
      // full read lands, so later batches only change the count, not the column widths.
      const next =
        total === 0
          ? uiEmpty<DecisionsShown>('decisions.empty')
          : uiReady({ items, total, reading, received })
      if (next.status === 'ready') {
        // Offset zero also starts a fresh prefix after a shifted page.
        const prefix = offset === 0 ? [] : (partial?.items ?? [])
        prefix.push(...next.payload.items)
        partial = { items: prefix, total, received, reading: false }
        if (!reading) next.payload.items = prefix
        else if (offset > 0) next.payload.items = drawn()?.items ?? next.payload.items
      }
      observedAt = new Date().toISOString()
      shownKey = key
      pending.value = false
      state.value = next
    }
    try {
      const whole = await readDecisions(wanted, {
        most: MOST,
        signal,
        landed: again ? undefined : show,
      })
      if (signal.aborted) return null
      if (again) show(whole, 0)
      return true
    } catch {
      if (signal.aborted) return null
      pending.value = false
      const kept = partial ?? (key === shownKey ? drawn() : null)
      if (!kept) counts.value = null
      state.value = failedRead(kept, observedAt)
      return false
    }
  }

  return {
    ...usePeriodRead(options.view, read),
    counts: computed(() => counts.value),
    pending: computed(() => pending.value),
    state: computed(() => state.value),
  }
}
