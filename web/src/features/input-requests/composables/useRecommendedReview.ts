import { computed, ref, shallowRef, watch } from 'vue'

import { useBatchSend } from '@/features/input-requests/composables/useBatchSend.ts'
import type { Outcome } from '@/features/input-requests/composables/useRequestWrites.ts'
import { recommendedAnswers } from '@/features/input-requests/utils/questionRecord.ts'
import type {
  QuestionRecord,
  RecommendedAnswer,
} from '@/features/input-requests/utils/questionRecord.ts'
import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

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
  refusalOf: (record: QuestionRecord) => string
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
  why: string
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
 */
export function useRecommendedReview(
  host: ReviewedQuestions,
  words: { held: () => string; stale: () => string },
) {
  const split = computed(() => recommendedAnswers(host.records, host.draftOf))
  const listed = shallowRef<readonly RecommendedAnswer[] | null>(null)
  const unticked = ref(new Set<string>())
  /** Why each row that did not go did not, by its question. */
  const failed = shallowRef<ReadonlyMap<string, string>>(new Map())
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
        why: stale && !apart ? whyStale(key) : refused,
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
  }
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
    await batch.send<string>(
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
