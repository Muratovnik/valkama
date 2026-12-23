import { computed, onUnmounted, ref, watch } from 'vue'

import { useEventListener } from '@vueuse/core'

import {
  currentEnough,
  requestIdentity,
  targetIdentity,
} from '@/features/input-requests/utils/requestIdentity.ts'

import { fetchInputRequest, fetchInputRequests } from '@/shared/api/inputRequestApi.ts'
import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry, InputRequestList } from '@/shared/api/inputRequestModel.ts'
import { coverageIncomplete } from '@/shared/api/planningTarget.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { useBackgroundRefresh } from '@/shared/lib/useBackgroundRefresh.ts'

/**
 * What still waits for the owner, questions and sessions alike as the server counts them, and
 * whether it is all of it: a source that could not be read, sessions among them, or a list cut
 * at its first page, makes `value` a floor.
 * `unknown` is a read that failed outright, which says nothing about the count.
 */
export type PendingCount = { incomplete: boolean; value: number } | 'unknown'

export type AnswerRead = 'checking' | 'failed'

/**
 * The rail and the card read separately. Either can write, and the form that sent
 * the answer may be gone before the result arrives. In that case every reader
 * checks the server, including the one that lost the receipt.
 */
const writeVersion = ref(0)
const QUESTION_WRITE = 'valkama:question-write'

// A receipt can outlive every mounted reader. A component's useBroadcastChannel
// closes on disposal, but the other windows still need that final notification.
export function announceRequestWrite() {
  try {
    window.localStorage.setItem(QUESTION_WRITE, crypto.randomUUID())
  } catch {
    /* The global poll still runs. */
  }
  return ++writeVersion.value
}

/**
 * What a reader reads: one card's questions, those waiting on what one space's board holds,
 * narrowed to a project or not, those waiting everywhere, the answers of the last day, or
 * nothing at all.
 */
export type RequestSource = PlanningTarget | QuestionScope | AnswersOfDay | 'all' | null

const isSameRequest = (one: InputRequestEntry, other: InputRequestEntry) =>
  one.request.request_id === other.request.request_id

/** The answers in force given within the last day, in one scope or everywhere. */
interface AnswersOfDay {
  answered: QuestionScope | 'all'
}
const DAY = 24 * 60 * 60 * 1000

function requestFilters(chosen: NonNullable<RequestSource>) {
  if (chosen !== 'all' && 'answered' in chosen) {
    const scope = chosen.answered === 'all' ? undefined : chosen.answered
    const answeredAfter = new Date(Date.now() - DAY).toISOString()
    return { selected: undefined, scope, status: 'answered' as const, answeredAfter }
  }
  if (chosen === 'all') return { selected: undefined, scope: undefined, status: 'pending' as const }
  if ('space' in chosen) return { selected: undefined, scope: chosen, status: 'pending' as const }
  return { selected: chosen, scope: undefined, status: 'all' as const }
}

/**
 * What to read, as `RequestSource` names it.
 *
 * `keep` names a question the host holds something in — words, a choice, the keyboard.
 * A read that no longer brings such a question, because it was answered or closed
 * somewhere else, does not take it off the screen: it stays where it was, is read on its
 * own to say how it ended, and leaves only through `dismiss`. A read of what waits
 * everywhere drops every question that stopped waiting, and it used to drop the one being
 * written in with the draft and the focus inside it.
 *
 * `settles` lets a host put the questions that stopped waiting here aside (`settled`), at
 * the first read after which the host says one can leave its place: until then it stands
 * where it was answered. The read a write here starts is never that read, whatever stands
 * where: it comes a moment after the press, while focus is still on its way to the next
 * question. A host that gives none keeps them where they stand.
 */
export function useInputRequests(
  source: () => RequestSource,
  keep: (entry: InputRequestEntry) => boolean = () => false,
  settles: (entry: InputRequestEntry) => boolean = () => false,
  seesAnswer: (entry: InputRequestEntry) => boolean = () => false,
) {
  const result = ref<InputRequestList | null>(null)
  const loading = ref(false)
  const failed = ref(false)
  const resolved = ref<Record<string, InputRequestEntry>>({})
  const announced = ref(false)
  const answerReads = ref<Record<string, AnswerRead>>({})
  const settled = ref<Record<string, true>>({})
  /** Held here outside the list, and waiting all the same, as the read of its own said. */
  const waitingBeside = ref<Record<string, true>>({})
  /** Written here, with no read finished since: not to be put aside by the read the write began. */
  const fresh = new Set<string>()
  let controller: AbortController | undefined
  let generation = 0
  let seenWrites = writeVersion.value
  const partial = computed(() => coverageIncomplete(result.value?.coverage ?? []))
  const entries = computed(() => {
    const combined = new Map<string, InputRequestEntry>()
    for (const entry of result.value?.items ?? []) combined.set(requestIdentity(entry), entry)
    for (const entry of Object.values(resolved.value)) {
      const key = requestIdentity(entry)
      const listed = combined.get(key)
      if (!listed || !currentEnough(entry, listed)) combined.set(key, entry)
    }
    // Open questions first, newest first, as the server lists them. A question
    // answered here keeps its place among them: the read after the answer no
    // longer returns it, and it used to come back from the confirmed copy at the
    // end of the list, out from under the reader who had just answered it. Once put aside it
    // goes after them.
    const open = (entry: InputRequestEntry) => {
      const key = requestIdentity(entry)
      return (
        (entry.request.status === 'pending' || key in resolved.value) && !(key in settled.value)
      )
    }
    return [...combined.values()].sort(
      (a, b) =>
        Number(open(b)) - Number(open(a)) ||
        b.request.created_at.localeCompare(a.request.created_at) ||
        b.request.request_id.localeCompare(a.request.request_id),
    )
  })
  // A failed read says nothing about the count, so it is unknown — said as
  // such, since a count that vanished read as zero; an incomplete one still
  // knows how many it found. Null is only the wait for the first answer.
  const count = computed<PendingCount | null>(() => {
    if (failed.value) return 'unknown'
    if (!result.value) return null
    const { items, has_more: more, waiting } = result.value
    // What was answered here since the read is still in the server's number.
    const closed = items.filter((entry) => !waits(entry)).length
    return {
      value: waiting ? waiting.count - closed : items.length - closed,
      incomplete: partial.value || more || waiting?.sessions === null,
    }
  })
  /** The sessions waiting in their client, as the last read found them. */
  const sessions = computed(() => result.value?.waiting?.sessions ?? [])

  /**
   * Whether a question still waits, as the last read said. One held here after a read no
   * longer brought it does not, whatever the copy kept of it says while it is asked again: only
   * the read of its own can say that it waits outside the list.
   */
  function waits(entry: InputRequestEntry) {
    const key = requestIdentity(entry)
    return (
      entry.request.status === 'pending' && (!(key in resolved.value) || key in waitingBeside.value)
    )
  }

  /** Puts aside what stopped waiting, where the host says nothing moves from under the reader. */
  function settle() {
    for (const entry of Object.values(resolved.value)) {
      const key = requestIdentity(entry)
      if (entry.request.status === 'pending' || fresh.delete(key) || key in settled.value) continue
      if (settles(entry)) settled.value[key] = true
    }
  }

  // The signal names no question. It can affect a listed question as well as a
  // retained answer. A failed read or a hidden tab must not release either.
  const checks = computed(() => {
    if (!announced.value) return answerReads.value
    const shown = { ...answerReads.value }
    for (const entry of entries.value) {
      if (entry.request.status === 'pending' || entry.request.status === 'answered')
        shown[requestIdentity(entry)] = loading.value ? 'checking' : 'failed'
    }
    return shown
  })

  function checkRetained(confirmed?: string) {
    for (const entry of Object.values(resolved.value)) {
      const key = requestIdentity(entry)
      if (key !== confirmed && needsDetail(entry)) answerReads.value[key] = 'checking'
    }
  }

  function failRead() {
    failed.value = true
    for (const key of Object.keys(answerReads.value)) answerReads.value[key] = 'failed'
  }

  function refresh() {
    return load()
  }

  async function load(confirmed?: string) {
    const chosen = source()
    if (loading.value || (chosen !== 'all' && document.visibilityState === 'hidden')) return
    if (chosen === null) return
    const { selected, ...filters } = requestFilters(chosen)
    const current = ++generation
    controller = new AbortController()
    checkRetained(confirmed)
    loading.value = true
    try {
      const response = await fetchInputRequests({
        target: selected,
        ...filters,
        signal: controller.signal,
      })
      if (generation !== current) return
      // A read is cut at its limit, newest first, and a question still waiting belongs
      // under the form however old it is, so past the cut those are read on their own.
      const older =
        selected && response.has_more
          ? await fetchInputRequests({
              target: selected,
              status: 'pending',
              signal: controller.signal,
            })
          : null
      if (generation !== current) return
      const retained = publish(response, older, selected)
      await readAnswers(retained, controller.signal)
    } catch {
      if (generation === current) failRead()
    } finally {
      if (generation === current) loading.value = false
    }
  }

  function publish(
    response: InputRequestList,
    older: InputRequestList | null,
    selected: PlanningTarget | undefined,
  ) {
    const items = [...response.items, ...(older?.items ?? [])]
    const retained = hold(items)
    result.value = {
      ...response,
      items: selected
        ? items.filter((entry) => targetIdentity(entry.target) === targetIdentity(selected))
        : items,
    }
    // A global read can return HTTP 200 even when every source failed.
    failed.value =
      !items.length &&
      !response.triage_due.length &&
      !response.start_holds.length &&
      response.coverage.length > 0 &&
      response.coverage.every((line) => line.status === 'unavailable')
    if (!failed.value) announced.value = false
    settle()
    return retained
  }

  function needsDetail(entry: InputRequestEntry) {
    return (
      entry.request.status === 'pending' ||
      (entry.request.status === 'answered' && seesAnswer(entry))
    )
  }

  /** A pending-only list cannot report later changes to answers kept in the open queue.
   * Read just the visible ones, a few at a time. A failed read keeps the last known words,
   * but they cannot become the base for a change until the next successful refresh.
   */
  async function readAnswers(retained: InputRequestEntry[], signal: AbortSignal) {
    async function check(entry: InputRequestEntry) {
      const key = requestIdentity(entry)
      try {
        const latest = await fetchInputRequest(entry.target, entry.request.request_id, signal)
        const held = resolved.value[key]
        if (signal.aborted || !held) return
        // Its task was merged into another, and the list brings it under that one.
        if (requestIdentity(latest) !== key && isSameRequest(latest, entry)) {
          dismiss(entry)
          return
        }
        if (requestIdentity(latest) !== key || !currentEnough(held, latest)) {
          answerReads.value[key] = 'failed'
          return
        }
        resolved.value[key] = latest
        if (latest.request.status === 'pending') waitingBeside.value[key] = true
        delete answerReads.value[key]
      } catch {
        if (!signal.aborted && resolved.value[key]) answerReads.value[key] = 'failed'
      }
    }
    for (const entry of retained) answerReads.value[requestIdentity(entry)] = 'checking'
    for (let i = 0; i < retained.length && !signal.aborted; i += 4)
      await Promise.all(retained.slice(i, i + 4).map((entry) => check(entry)))
  }

  /**
   * Keeps what the host holds of the questions this read no longer brings, as they last
   * stood, and asks each how it stands now. Should that fail, the last copy stays: a
   * question that cannot be read is no reason to take away what was written in it.
   */
  function hold(items: InputRequestEntry[]) {
    const read = new Set<string>()
    for (const entry of items) {
      const key = requestIdentity(entry)
      read.add(key)
      // A held draft can return on a later page. Once listed it counts again.
      const held = resolved.value[key]
      if (!held || !currentEnough(held, entry)) continue
      delete answerReads.value[key]
      if (held.request.status === 'pending') dismiss(entry)
      else resolved.value[key] = entry
    }
    const gone = entries.value.filter(
      (entry) =>
        entry.request.status === 'pending' &&
        !(requestIdentity(entry) in resolved.value) &&
        !read.has(requestIdentity(entry)) &&
        keep(entry),
    )
    for (const entry of gone) resolved.value[requestIdentity(entry)] = entry
    return Object.values(resolved.value).filter((entry) => {
      const key = requestIdentity(entry)
      return (
        !read.has(key) &&
        (answerReads.value[key] === 'checking' || entry.request.status === 'pending')
      )
    })
  }

  /**
   * A question no list brought, just read on its own: it is held as one a read dropped is. One
   * that stopped waiting is put aside at once (`aside`) unless something is written in it.
   */
  function bring(entry: InputRequestEntry, aside: boolean) {
    const key = requestIdentity(entry)
    resolved.value[key] = entry
    if (entry.request.status === 'pending') waitingBeside.value[key] = true
    else if (aside) settled.value[key] = true
  }

  /** The person is done with a question that no longer waits: it leaves the list. */
  function dismiss(entry: InputRequestEntry) {
    delete answerReads.value[requestIdentity(entry)]
    delete resolved.value[requestIdentity(entry)]
    delete settled.value[requestIdentity(entry)]
    delete waitingBeside.value[requestIdentity(entry)]
    fresh.delete(requestIdentity(entry))
  }

  /** A response started before a write must not replace what the write confirmed. */
  function readAgain(confirmed?: string) {
    generation++
    controller?.abort()
    if (confirmed === undefined) announced.value = true
    answerReads.value = {}
    loading.value = false
    void load(confirmed)
  }

  function changed(entry: InputRequestEntry) {
    // Checking a failed send can confirm that the question is still open.
    // The card has the fresh copy. Nothing was written for other windows to reread.
    if (entry.request.status === 'pending') return
    const held = resolved.value[requestIdentity(entry)]
    if (held && !currentEnough(held, entry)) return
    resolved.value[requestIdentity(entry)] = entry
    fresh.add(requestIdentity(entry))
    seenWrites = announceRequestWrite()
    // Only this immediate read can rely on the just-written answer. A subsequent
    // storage event must check it again even if the question still holds focus.
    readAgain(requestIdentity(entry))
  }

  watch(writeVersion, (writes) => {
    if (writes === seenWrites) return
    seenWrites = writes
    readAgain()
  })
  watch(
    () => {
      const selected = source()
      if (selected === null || selected === 'all') return String(selected)
      if ('answered' in selected) return `answered:${JSON.stringify(selected.answered)}`
      if ('space' in selected) return `scope:${JSON.stringify(selected)}`
      return `${targetIdentity(selected)}:${selected.writable}`
    },
    () => {
      generation++
      controller?.abort()
      loading.value = false
      result.value = null
      resolved.value = {}
      announced.value = false
      answerReads.value = {}
      settled.value = {}
      waitingBeside.value = {}
      fresh.clear()
      void refresh()
    },
    { immediate: true },
  )
  useEventListener(window, 'storage', (event) => {
    if (event.key === QUESTION_WRITE) readAgain()
  })
  useBackgroundRefresh(refresh)
  onUnmounted(() => {
    generation++
    controller?.abort()
  })
  return {
    result,
    answerReads: checks,
    loading,
    failed,
    partial,
    entries,
    count,
    sessions,
    settled,
    waits,
    bring,
    refresh,
    readAgain,
    changed,
    dismiss,
  }
}
