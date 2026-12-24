import { computed, ref, shallowRef, watch } from 'vue'

import { useBatchSend } from '@/features/input-requests/composables/useBatchSend.ts'
import type { Outcome } from '@/features/input-requests/composables/useRequestWrites.ts'
import { alreadySaid } from '@/features/input-requests/utils/answerChange.ts'
import { recommendedAnswers } from '@/features/input-requests/utils/questionRecord.ts'
import type {
  QuestionRecord,
  RecommendedAnswer,
} from '@/features/input-requests/utils/questionRecord.ts'
import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import { fetchInputRequest } from '@/shared/api/inputRequestApi.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'

/** What the list asks of the questions it stands over. */
export interface ReviewedQuestions {
  records: readonly QuestionRecord[]
  scope: string
  /** The server listed other work this answer cancels: it is confirmed only in the question. */
  asksList: (record: QuestionRecord) => boolean
  /** What each question's form holds now. */
  draftOf: (record: QuestionRecord) => RequestDraft
  held: (record: QuestionRecord) => boolean
  /** Why the last write of a question did not go; empty while none failed. */
  refusalOf: (record: QuestionRecord) => FailureWords
  /** Writes one question as it was reviewed, through its record. */
  send: (answer: RecommendedAnswer) => Promise<Outcome>
}

/** A row of the list: the answer as it was shown, and how it stands now. */
export interface ReviewRow {
  answer: RecommendedAnswer
  key: string
  /** It cannot go from this list any more. */
  stale: boolean
  /** It goes with the next send, being still what was shown. */
  ticked: boolean
  /** Why it did not go, or no longer can. */
  why: FailureWords
}

/** Whether the question now holds this very answer, though its reply never came. */
async function recorded({ draft, record }: RecommendedAnswer) {
  const { request, target } = record.entry
  const latest = await fetchInputRequest(target, request.request_id)
  return latest.request.status === 'answered' && alreadySaid(latest.request, draft)
}

const keyOf = (record: QuestionRecord) => requestIdentity(record.entry)

/** What a row was shown as: the question, and what goes with it. */
const shownAs = ({ approved, draft, picked, record }: RecommendedAnswer) =>
  JSON.stringify([record.entry.request, approved?.answer, picked, draft])

/**
 * The list of what the recommendations would answer, from its opening to the send.
 *
 * It holds each row as it stood when the list opened. A question that changes, closes or is
 * answered meanwhile stays named in its row, which says so and does not go; one asked meanwhile
 * does not join: neither was read. A row unticked does not go, and stays unticked when the list
 * is opened again.
 *
 * Every row goes by its own write. What went leaves the list, so it cannot go twice. What did
 * not stays with its reason and goes again with the next send, which first reads a question
 * whose write was not confirmed (`sendSeen`). While the writes are out the rows stay as sent.
 *
 * A question whose write was not confirmed can leave the list of what waits before that: the
 * write landed and its reply was lost, or somebody else answered. So it is read by itself
 * (`recorded`), and the same answer already recorded counts as sent.
 */
export function useRecommendedReview(
  host: ReviewedQuestions,
  words: { held: () => string; stale: () => string },
) {
  const split = computed(() => recommendedAnswers(host.records, host.draftOf))
  const listed = shallowRef<readonly RecommendedAnswer[] | null>(null)
  const unticked = ref(new Set<string>())
  /** Why each row that did not go did not, by its question. */
  const failed = shallowRef<ReadonlyMap<string, FailureWords>>(new Map())
  /** Of those, the questions that wait no more and were read: another answer closed them. */
  const closed = ref(new Set<string>())
  const batch = useBatchSend<ReviewRow>()
  const { sending } = batch
  /** Nothing listed stands as it was shown any more, so the list closed by itself. */
  const changed = ref(false)
  const result = computed(() => {
    const end = batch.result.value
    return end && { sent: end.went.length, total: end.went.length + end.stayed.length }
  })
  const available = computed(() => host.records.length > 1 && split.value.ready.length > 0)

  const now = computed(() => new Map(split.value.ready.map((one) => [keyOf(one.record), one])))
  const waiting = computed(() => new Map(host.records.map((record) => [keyOf(record), record])))
  /** Whether a row is still what was shown; a form filled by a write that failed is. */
  function stands(answer: RecommendedAnswer, key: string) {
    const live = now.value.get(key)
    if (live && shownAs(live) === shownAs(answer)) return true
    const record = failed.value.has(key) ? waiting.value.get(key) : undefined
    return (
      record !== undefined &&
      shownAs({ ...answer, record, draft: host.draftOf(record) }) === shownAs(answer)
    )
  }
  /** Its write was not confirmed, it waits no more, and nobody has read yet how it ended. */
  const unread = (key: string) =>
    failed.value.has(key) && !waiting.value.has(key) && !closed.value.has(key)
  /** A day the agent named that has come says so itself. */
  const whyStale = (key: string) =>
    waiting.value.get(key)?.answers.find(({ approves }) => approves)?.blocked ?? words.stale()
  const rows = computed<ReviewRow[]>(() =>
    (listed.value ?? []).map((answer) => {
      const key = keyOf(answer.record)
      const apart = !sending.value && host.asksList(answer.record)
      const stale = apart || (!sending.value && !stands(answer, key))
      const ticked = !stale && !unticked.value.has(key)
      const refused = failed.value.get(key) ?? ''
      return {
        answer,
        key,
        stale,
        ticked,
        why: stale && !apart && !unread(key) ? whyStale(key) : refused,
      }
    }),
  )
  const going = computed(() => rows.value.filter((row) => row.ticked))
  const blocked = computed(
    () => !sending.value && going.value.some(({ answer }) => host.held(answer.record)),
  )
  /** The questions of the tab the list leaves out: no recommendation, or decided on their own. */
  const left = computed(() => {
    const rowKeys = new Set(rows.value.map(({ key }) => key))
    const out = host.records.filter((record) => !rowKeys.has(keyOf(record)))
    const choices = out.filter(({ kind }) => kind === 'choice').length
    return { choices, apart: out.length - choices }
  })

  function forget() {
    listed.value = null
    failed.value = new Map()
    closed.value = new Set()
  }
  const reading = new Set<string>()
  /** Reads how such a question ended; one that cannot be read is asked at the next read. */
  async function find({ answer, key }: ReviewRow) {
    if (reading.has(key)) return
    reading.add(key)
    try {
      const said = await recorded(answer)
      if (!unread(key)) return
      if (said) leave(key)
      else closed.value = new Set([...closed.value, key])
    } catch {
      /* The next read of the list asks again. */
    } finally {
      reading.delete(key)
    }
  }
  function leave(key: string) {
    batch.landed(key)
    const rest = (listed.value ?? []).filter(({ record }) => keyOf(record) !== key)
    failed.value = new Map([...failed.value].filter(([one]) => one !== key))
    if (rest.length) listed.value = rest
    else forget()
  }
  watch([waiting, sending], () => {
    if (!sending.value) for (const row of rows.value) if (unread(row.key)) void find(row)
  })
  watch(
    () => host.scope,
    () => {
      if (sending.value) return
      forget()
      unticked.value = new Set()
      batch.result.value = null
      changed.value = false
    },
  )
  const lost = computed(
    () =>
      listed.value !== null &&
      !sending.value &&
      !failed.value.size &&
      rows.value.every(({ stale }) => stale),
  )
  watch(lost, (gone) => {
    if (!gone) return
    forget()
    changed.value = available.value
  })

  /** Opens the list on what stands now; false where nothing can be listed. */
  function open() {
    if (!available.value || sending.value) return false
    const fits = split.value.ready.filter(({ record }) => !host.asksList(record))
    if (!fits.length) return false
    forget()
    batch.result.value = null
    changed.value = false
    listed.value = fits
    return true
  }
  /** Closes the list; false while its writes are out. */
  function close() {
    if (sending.value) return false
    forget()
    return true
  }
  function tick(key: string, on: boolean) {
    const next = new Set(unticked.value)
    if (on) next.delete(key)
    else next.add(key)
    unticked.value = next
  }
  /** Sends what is ticked; false where there was nothing to send. */
  async function send() {
    const out = going.value
    if (sending.value || blocked.value || !out.length) return false
    await batch.send<FailureWords>(
      out,
      async ({ answer }) =>
        (await host.send(answer)) === 'sent'
          ? null
          : () => host.refusalOf(answer.record) || words.held(),
      (errors) => {
        const sent = new Set(out.flatMap(({ key }) => (errors.has(key) ? [] : [key])))
        failed.value = errors
        listed.value = errors.size
          ? (listed.value ?? []).filter(({ record }) => !sent.has(keyOf(record)))
          : null
      },
    )
    return true
  }
  return {
    available,
    blocked,
    changed,
    close,
    going,
    left,
    open,
    opened: computed(() => listed.value !== null),
    result,
    rows,
    send,
    sending,
    tick,
  }
}
