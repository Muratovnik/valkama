import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref, shallowReactive, shallowRef } from 'vue'

import type { LiveFrame } from '@/shared/api/liveFrameModel.ts'
import { CutoverPendingError, pinWorkItem, planningRefusal } from '@/shared/api/planningApi.ts'
import { departures, liveCount, shownSessions, shownSpaces } from '@/shared/lib/liveWorkRows.ts'
import type { DepartedRow } from '@/shared/lib/liveWorkRows.ts'

/** How long a row the frame dropped stays, muted, before it goes. */
export const FADING_MS = 20_000

interface Fading extends DepartedRow {
  /** Its time is up, and it waits only for the pointer or focus to leave it. */
  spent: boolean
  timer: ReturnType<typeof setTimeout>
}

/**
 * Where work is going on now, as the latest live-work frame says, for every surface
 * that shows it: the rail's list, the phone's panel and a card's pin.
 *
 * The frame arrives through whichever stream the tab holds, and a pin answers with
 * one too. The stream settles a disagreement. The frame keeps no memory of a row it
 * dropped, so this does: such a row stays, muted, for twenty seconds, and longer
 * while the pointer or focus is on it, so a row never leaves from under the hand
 * that is about to press it.
 */
export const useLiveWorkStore = defineStore('liveWork', () => {
  const frame = shallowRef<LiveFrame | null>(null)
  /**
   * A space's stream has delivered a frame since the tab opened. The stream the shell opens
   * as it starts lives until then, so the list never stands without a source at the handover.
   */
  const spaceDelivered = ref(false)
  const stale = ref(false)
  const fading = shallowReactive(new Map<string, Fading>())
  /** How many surfaces hold each row: the pointer over it, focus in it. */
  const held = new Map<string, number>()
  const timers = new Set<ReturnType<typeof setTimeout>>()

  const spaces = computed(() => shownSpaces(frame.value, [...fading.values()]))
  /** The sessions whose folder lies under no space; one that leaves goes at once. */
  const elsewhere = computed(() => shownSessions(frame.value, frame.value?.elsewhere ?? []))
  const count = computed(() => liveCount(frame.value))

  onScopeDispose(() => {
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
  })

  function accept(next: LiveFrame) {
    const left = frame.value === null ? [] : departures(spaces.value, next)
    if (fading.size) {
      for (const space of next.spaces) for (const row of space.rows) fading.delete(row.reference)
    }
    frame.value = next
    stale.value = false
    if (left.length === 0) return
    // A batch leaves together. A row can return and leave again before its old timer fires.
    const references = left.map(({ reference }) => reference)
    const timer = setTimeout(() => {
      timers.delete(timer)
      for (const reference of references) {
        const entry = fading.get(reference)
        if (entry?.timer !== timer) continue
        if (held.has(reference)) entry.spent = true
        else fading.delete(reference)
      }
    }, FADING_MS)
    timers.add(timer)
    for (const { reference, departed } of left)
      fading.set(reference, { ...departed, timer, spent: false })
  }

  /** Keep destinations usable on a dropped stream, without claiming their activity is current. */
  function disconnect() {
    stale.value = true
  }

  /** A frame from a space's stream, which ends the shell's start. */
  function acceptFromSpace(next: LiveFrame) {
    accept(next)
    spaceDelivered.value = true
  }

  /** The pointer or focus came onto a row, or left it. */
  function hold(reference: string, on: boolean) {
    const now = Math.max(0, (held.get(reference) ?? 0) + (on ? 1 : -1))
    held.set(reference, now)
    if (now > 0) return
    held.delete(reference)
    if (fading.get(reference)?.spent) fading.delete(reference)
  }

  /** Whether the item is pinned; null until a frame says. Every pinned item is a row. */
  function pinned(reference: string): boolean | null {
    return (
      frame.value?.spaces.some((space) =>
        space.rows.some((row) => row.reference === reference && row.pinned),
      ) ?? null
    )
  }

  // Pin replies and stream frames have no common revision. A different reply may
  // predate a frame already delivered, or a change that the stream never sampled.
  // Ask the current stream for its initial frame again, never replay the write.
  const reread = ref(0)
  let writes: Promise<unknown> = Promise.resolve()

  async function writePin(reference: string, on: boolean) {
    const before = frame.value
    let answer: LiveFrame
    try {
      answer = await pinWorkItem({ id: reference, pinned: on })
    } catch (error) {
      // A lost response can hide an applied write. A known refusal cannot.
      const refusal = planningRefusal(error)
      if (!(error instanceof CutoverPendingError) && (!refusal || refusal.status >= 500))
        reread.value += 1
      throw error
    }
    if (JSON.stringify(answer) === JSON.stringify(frame.value)) return
    if (frame.value === before) accept(answer)
    reread.value += 1
  }

  /** Each reply describes the entire list, so order writes even across different items. */
  function pin(reference: string, on: boolean) {
    const result = writes.then(() => writePin(reference, on))
    writes = result.catch(() => null)
    return result
  }

  return {
    accept,
    acceptFromSpace,
    count,
    disconnect,
    elsewhere,
    frame,
    hold,
    pin,
    pinned,
    reread,
    spaceDelivered,
    spaces,
    stale,
  }
})
