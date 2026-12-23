import { isCommentList } from '@/features/input-requests/utils/requestIdentity.ts'
import { fillRecommended } from '@/features/input-requests/utils/reviewForm.ts'
import {
  checkAnswers,
  commentOn,
  editField,
  isShown,
  noteTooLong,
} from '@/features/input-requests/utils/validateAnswers.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import type { InputAnswers, InputRequestEntry } from '@/shared/api/inputRequestModel.ts'

/**
 * A question as the list of everything waiting holds it: the question itself, what kind of
 * question it is, and where it was asked.
 *
 * The kind chooses what the record shows and how it is answered. A choice of options is answered
 * by its form and Send, as every question was before kinds; any other kind draws its own content
 * in the record's `subject` and is answered by a row of buttons (`answers`), each of which writes
 * through the same answer every question is written with. The record owns that write, its
 * history, a change of answer and what was left unsent; a kind repeats none of them.
 *
 * A kind other than a choice is the server's purpose of the question (`questionKinds.ts`): a
 * review of finished work, a group of findings, a goal or a task in an accepted goal an agent
 * files, a condition it changes, a cancel it asks for, a confirmation and work that came back.
 */
export type QuestionKind =
  'cancel' | 'choice' | 'condition' | 'confirm' | 'goal' | 'return' | 'review' | 'task' | 'triage'

export interface QuestionRecord {
  /** Empty for a choice of options, which its form answers. */
  answers: readonly KindAnswer[]
  entry: InputRequestEntry
  kind: QuestionKind
  project: { id: string; title: string } | null
  /** Null while the listing does not say it; the head then says the place as it always has. */
  space: { key: string; name: string } | null
}

/**
 * One way to answer a question of a kind other than a choice: its words, what comes of it, and
 * the values of the question's fields it sends.
 */
export interface KindAnswer {
  answer: InputAnswers
  /** What it does, without the count of its work: its label adds that, «Approve:» or «…». */
  deed: string
  /** What comes of it, a sentence; empty where the question does not say enough for it. */
  effect: string
  label: string
  /** Its deed with how much work it takes, as the button that confirms it says it. */
  word: string
  /** The agent proposes it: it stands first, and its button is the row's main one. */
  approves?: true
  /**
   * Why it can come to be blocked, given whether it is blocked now or not, so the room of that
   * reason stands under the answers while it can come.
   */
  blockable?: string
  /** Why it cannot be sent now, which stands under the answers; absent while it can. */
  blocked?: string
  /**
   * It cancels work the server may list first: once a refusal has handed it the list of what the
   * cancel closes, its confirmed retry sends that list's token as the value of this field.
   */
  cancels?: { field: string }
  /**
   * It puts the question off: its first press opens the choice of a day to come back to it, and
   * the day goes as the value of this text field of the question.
   */
  later?: { field: string }
  /** It takes work on, and the person may leave its start to their own word (`startOnWord`). */
  start?: {
    onWord: boolean
    /** What comes of it with the start the other way, whose room the line over the answers holds. */
    otherwise: string
  }
  /** It sends what is ticked in this field of ticks (`ticked`). */
  ticks?: Ticks
  /**
   * It returns work, so it needs the person's words on what to fix: its first press opens the
   * field for them, whose own press sends them as the comment on the answer.
   */
  toFix?: true
  /** Its first press writes nothing and asks in place, as Don't answer does. */
  twoStep?: true
  /** Its words at their widest, with a group's whole count, where it can come to say one. */
  widest?: { label: string; word: string }
}

/**
 * What names an answer among its question's: the option it sends, or `approve` for the agent's
 * proposal, since the same option can stand beside it with a day of the person's own.
 */
export function answerKey(answer: KindAnswer): string {
  return answer.approves ? 'approve' : String(Object.values(answer.answer)[0])
}

/** Its first press opens in place what it still needs, and that part's own press sends it. */
export const opensPart = (answer: KindAnswer): boolean =>
  Boolean(answer.later) || answer.toFix === true

/**
 * A field of ticks a kind shows in its content: its options stand ticked as the question
 * recommends them (`initial`) until the person ticks or unticks one, out of `total`.
 */
export interface Ticks {
  field: string
  initial: readonly string[]
  total: number
}

/** What is ticked in a field of ticks: what the person left there, or what stands at first. */
export function ticked(ticks: Ticks, draft: RequestDraft): readonly string[] {
  const value = draft.answers[ticks.field]
  return Array.isArray(value) ? value : ticks.initial
}

/** A question as the record of a choice of options, which is what every question is today. */
export function choiceRecord(entry: InputRequestEntry): QuestionRecord {
  return { entry, kind: 'choice', space: null, project: null, answers: [] }
}

/**
 * What one answer of a kind sends with what the form holds: its own values over the form's, what
 * is ticked where it sends ticks, the token of the list a refusal handed it (`listToken`) where it
 * cancels work, and no day another answer would put the question off to.
 */
export function kindAnswerDraft(
  answers: readonly KindAnswer[],
  index: number,
  draft: RequestDraft,
  listToken = '',
): RequestDraft {
  const chosen = answers[index]
  if (!chosen) return draft
  const others = new Set(
    answers.flatMap((answer) =>
      answer.later && answer !== chosen && answer.later.field !== chosen.later?.field
        ? [answer.later.field]
        : [],
    ),
  )
  const kept = Object.entries(draft.answers).filter(([id]) => !others.has(id))
  const ticks = chosen.ticks ? { [chosen.ticks.field]: [...ticked(chosen.ticks, draft)] } : {}
  const token = chosen.cancels && listToken ? { [chosen.cancels.field]: listToken } : {}
  return {
    ...draft,
    answers: { ...Object.fromEntries(kept), ...ticks, ...token, ...chosen.answer },
  }
}

type Fields = InputRequestEntry['request']['fields']

/**
 * One pass over the choices still undecided that recommend an option: a single answer takes
 * the first it recommends, ticks take every one it does. What the person chose or wrote in a
 * field stays.
 */
function fillChoicesOnce(fields: Fields, draft: RequestDraft) {
  let next = draft
  let filled = 0
  for (const field of fields) {
    if (field.type !== 'choice' && field.type !== 'multi_choice') continue
    // An empty array means the person unticked every option. Only absent fields are undecided.
    if (
      !isShown(field, next.answers) ||
      Object.hasOwn(next.answers, field.id) ||
      commentOn(next, field)
    )
      continue
    const ids = field.options.filter((option) => option.recommended).map(({ id }) => id)
    const [first] = ids
    if (first === undefined) continue
    next = editField(next, field.id, { value: field.type === 'choice' ? first : ids })
    filled += 1
  }
  return { draft: next, filled }
}

/**
 * A draft with everything still undecided given what the agent recommends: the verdicts of a
 * review as its own press fills them (`fillRecommended`), and the options of a choice. A field
 * one of them opens is gone through again, so the passes go on while one fills anything.
 */
function recommendedDraft(fields: Fields, draft: RequestDraft) {
  let next = draft
  let filled = 0
  for (;;) {
    const verdicts = fillRecommended(fields, next)
    const choices = fillChoicesOnce(fields, verdicts.draft)
    const pass = verdicts.filled + choices.filled
    if (!pass) return { draft: next, filled }
    next = choices.draft
    filled += pass
  }
}

/**
 * A question with what accepting its recommendation would send, filled over its draft; the
 * agent's proposal it approves (`approved`), where its kind is answered by buttons.
 */
export interface RecommendedAnswer {
  checked: ReturnType<typeof checkAnswers>
  draft: RequestDraft
  picked: InputAnswers
  record: QuestionRecord
  approved?: KindAnswer
}

/**
 * Whether a list may send this answer: one that asks for a second press cancels work and is
 * decided on its own, beside what it closes. The one it may send drops a group of findings that
 * still wait in triage, held by nobody: that refuses new work and stops none under way.
 */
function fitsList({ ticks, twoStep }: KindAnswer, { request }: InputRequestEntry): boolean {
  if (!twoStep) return true
  const listed = request.action?.cancel_list?.cancels
  return (
    ticks !== undefined &&
    listed !== undefined &&
    listed.every(({ holder, state }) => !holder.length && state?.category === 'triage')
  )
}

/**
 * The agent's proposal to a question its kind's buttons answer, as approving it now would send
 * it; nothing where no option is recommended (a result to accept, a goal to close), where the
 * proposal cannot be sent now, where the person has begun to choose a day of their own, and
 * where it is not for a list (`fitsList`).
 */
function approval({ answers, entry }: QuestionRecord, draft: RequestDraft) {
  const index = answers.findIndex(({ approves }) => approves)
  const approved = answers[index]
  if (!approved || approved.blocked || !fitsList(approved, entry)) return null
  const recommended = entry.request.fields.some(({ id, options }) =>
    options.some((option) => option.recommended && approved.answer[id] === option.id),
  )
  const ownDay = answers.some(({ later }) => later && Object.hasOwn(draft.answers, later.field))
  return recommended && !ownDay ? { approved, draft: kindAnswerDraft(answers, index, draft) } : null
}

/** What accepting the recommendation of a question sends, or null where it sends nothing. */
function recommendation(record: QuestionRecord, draft: RequestDraft) {
  if (record.kind !== 'choice') return approval(record, draft)
  const { draft: next, filled } = recommendedDraft(record.entry.request.fields, draft)
  return filled ? { draft: next } : null
}

/**
 * The questions that their recommendation answers, and the rest.
 *
 * A question is answered by its recommendation when it waits, can be written, and filling what
 * it recommends over what the person already chose fills something and leaves nothing a send
 * would refuse. One whose recommendation leaves a required field empty, or that recommends
 * nothing, is among the rest: accepting would send nothing, or an answer the person never saw.
 * A question answered by its kind's buttons, given as they stand over the draft, is answered by
 * what the agent proposes (`approval`).
 */
export function recommendedAnswers(
  records: readonly QuestionRecord[],
  drafts: (record: QuestionRecord) => RequestDraft,
): { ready: RecommendedAnswer[]; rest: QuestionRecord[] } {
  const ready: RecommendedAnswer[] = []
  const rest: QuestionRecord[] = []
  for (const record of records) {
    const { entry } = record
    const { fields, status } = entry.request
    const original = drafts(record)
    const found =
      status === 'pending' && entry.target.writable ? recommendation(record, original) : null
    const checked = found && checkAnswers(fields, found.draft, { list: isCommentList(entry) })
    if (found && checked && !checked.refused.length && !noteTooLong(found.draft))
      ready.push({ ...found, record, checked, picked: original.answers })
    else rest.push(record)
  }
  return { ready, rest }
}
