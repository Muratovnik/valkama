import { computed, onMounted, onUnmounted, ref, watch } from 'vue'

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

/**
 * The questions still waiting, and whether they are all of them: a source that
 * could not be read, or a list cut at its first page, makes `value` a floor.
 * `unknown` is a read that failed outright, which says nothing about the count.
 */
export type PendingCount = { incomplete: boolean; value: number } | 'unknown'

export type AnswerRead = 'checking' | 'failed'

/**
 * Moves with every answer or decline confirmed in this window. The rail's count and a
 * card's discussion read separately and either can be the one written from, so each
 * reads again when the other wrote: a count left standing beside an answered question.
 */
const confirmedWrites = ref(0)
const QUESTION_WRITE = 'valkama:question-write'

/**
 * What a reader reads: one card's questions, those waiting on what one space's board holds,
 * narrowed to a project or not, those waiting everywhere, or nothing at all.
 */
export type RequestSource = PlanningTarget | QuestionScope | 'all' | null

function requestFilters(chosen: NonNullable<RequestSource>) {
  if (chosen === 'all') return { selected: undefined, scope: undefined }
  if ('space' in chosen) return { selected: undefined, scope: chosen }
  return { selected: chosen, scope: undefined }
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
  /** Written here, with no read finished since: not to be put aside by the read the write began. */
  const fresh = new Set<string>()
  let controller: AbortController | undefined
  let generation = 0
  let timer: ReturnType<typeof setInterval> | undefined
  let seenWrites = confirmedWrites.value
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
    return {
      value: entries.value.filter((entry) => waits(entry)).length,
      incomplete: partial.value || result.value.has_more,
    }
  })

  /**
   * Whether a question still waits, as the last read said. One held here after a read no
   * longer brought it does not, whatever the copy kept of it says while it is asked again.
   */
  function waits(entry: InputRequestEntry) {
    return entry.request.status === 'pending' && !(requestIdentity(entry) in resolved.value)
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
    const { selected, scope } = requestFilters(chosen)
    const current = ++generation
    controller = new AbortController()
    checkRetained(confirmed)
    loading.value = true
    try {
      const response = await fetchInputRequests({
        target: selected,
        scope,
        status: selected ? 'all' : 'pending',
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
        if (requestIdentity(latest) !== key || !currentEnough(held, latest)) {
          answerReads.value[key] = 'failed'
          return
        }
        resolved.value[key] = latest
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

  /** The person is done with a question that no longer waits: it leaves the list. */
  function dismiss(entry: InputRequestEntry) {
    delete answerReads.value[requestIdentity(entry)]
    delete resolved.value[requestIdentity(entry)]
    delete settled.value[requestIdentity(entry)]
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
    seenWrites = ++confirmedWrites.value
    // Other same-origin windows reread the committed source. Their drafts and scopes stay local.
    try {
      window.localStorage.setItem(QUESTION_WRITE, crypto.randomUUID())
    } catch {
      /* The global poll still runs. */
    }
    // Only this immediate read can rely on the just-written answer. A subsequent
    // storage event must check it again even if the question still holds focus.
    readAgain(requestIdentity(entry))
  }

  watch(confirmedWrites, (writes) => {
    if (writes === seenWrites) return
    seenWrites = writes
    readAgain()
  })
  watch(
    () => {
      const selected = source()
      if (selected === null || selected === 'all') return String(selected)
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
      fresh.clear()
      void refresh()
    },
    { immediate: true },
  )
  function otherWindow(event: StorageEvent) {
    if (event.key === QUESTION_WRITE) readAgain()
  }
  onMounted(() => {
    window.addEventListener('storage', otherWindow)
    timer = setInterval(() => {
      void refresh()
    }, 30_000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
  })
  onUnmounted(() => {
    generation++
    controller?.abort()
    clearInterval(timer)
    window.removeEventListener('storage', otherWindow)
    window.removeEventListener('focus', refresh)
    document.removeEventListener('visibilitychange', refresh)
  })
  return {
    result,
    answerReads: checks,
    loading,
    failed,
    partial,
    entries,
    count,
    settled,
    waits,
    refresh,
    readAgain,
    changed,
    dismiss,
  }
}
