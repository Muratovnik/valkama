import {
  ANSWER_FIELD,
  LATER,
  proposalOf,
  UNTIL_FIELD,
} from '@/features/input-requests/utils/agentProposal.ts'
import type { AnswerWords } from '@/features/input-requests/utils/answerWords.ts'
import { capital } from '@/features/input-requests/utils/answerWords.ts'
import { choiceRecord, ticked } from '@/features/input-requests/utils/questionRecord.ts'
import type {
  KindAnswer,
  QuestionKind,
  QuestionRecord,
  Ticks,
} from '@/features/input-requests/utils/questionRecord.ts'
import { asksStart, DO, startsOnWord } from '@/features/input-requests/utils/startOnWord.ts'
import { EMPTY_DRAFT } from '@/features/input-requests/utils/validateAnswers.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'

/**
 * The kinds in the order the list offers them: a choice of options first, which every question
 * without a purpose is, then the kinds by the server's purpose.
 */
export const KIND_ORDER: readonly QuestionKind[] = [
  'choice',
  'review',
  'triage',
  'goal',
  'task',
  'condition',
  'cancel',
  'confirm',
  'return',
]

type Purpose = NonNullable<InputRequestEntry['request']['purpose']>

/**
 * The kind of each purpose the owner answers. The consent of the sessions a cancel stops is asked
 * of those sessions, not of the owner, so it has no kind of its own and reads as a choice.
 */
const KIND_OF: Partial<Record<Purpose, QuestionKind>> = {
  review: 'review',
  triage: 'triage',
  goal: 'goal',
  task: 'task',
  condition: 'condition',
  cancel: 'cancel',
  confirm: 'confirm',
  return: 'return',
}

/** The field the token of a cancel's list goes in, under the answer that cancels. */
const CANCELS_FIELD = 'cancels'
/** The field of ticks of a group of findings: the findings that stay in the group. */
const FINDINGS_FIELD = 'items'
/** The answer that cancels an agent's cancel's work, and lists what else closes with it. */
const CANCEL = 'cancel'
/** The one answer a group takes with nothing ticked: it drops the whole group. */
const TAKES_NONE = 'drop'

/**
 * The server's answers of each kind, in the order its buttons stand after the one the agent
 * proposes, which stands first. An answer the server adds that is not here stands after them
 * under the server's own label.
 */
const ANSWERS: Record<Exclude<QuestionKind, 'choice'>, readonly string[]> = {
  review: ['accept', 'return'],
  triage: ['do', 'later', 'drop'],
  goal: ['do', 'later', 'drop'],
  task: ['do', 'later', 'out', 'drop'],
  condition: ['allow', 'keep'],
  cancel: ['cancel', 'keep'],
  confirm: ['confirm', 'leave'],
  return: ['do', 'later', 'drop'],
}

/** The answers that cannot be taken back: each cancels work, so its first press only asks. */
const ASKS_FIRST = new Set(['cancel', 'drop'])

/**
 * The answers that take finished work: a review's and a close's. The question stands because the
 * work is said to be done, so taking it is the way on even where nobody proposes an answer.
 */
const TAKES_FINISHED = new Set(['accept', 'confirm'])

/** The answer of a review that returns the work, which says what to fix. */
const RETURN = 'return'

/** The kind a question is shown as: its purpose's, or a choice of options. */
export function kindOf(entry: InputRequestEntry): QuestionKind {
  const { purpose } = entry.request
  return (purpose && KIND_OF[purpose]) || 'choice'
}

/**
 * The field of ticks a question of a group of findings shows its findings in, each ticked at
 * first as the server recommends every one; null for any other question. Every answer sends what
 * is ticked: the server moves an unticked finding out of the group whatever the answer.
 */
export function ticksOf(entry: InputRequestEntry): Ticks | null {
  if (kindOf(entry) !== 'triage') return null
  const field = entry.request.fields.find((candidate) => candidate.id === FINDINGS_FIELD)
  if (field?.type !== 'multi_choice') return null
  const initial = field.options.filter((option) => option.recommended).map(({ id }) => id)
  return { field: field.id, initial, total: field.options.length }
}

/** What one question's answers are made of beside their options. */
interface Offer {
  entry: InputRequestEntry
  fields: InputRequestEntry['request']['fields']
  /** Whether the start is left to the person's word; null where the question does not ask. */
  onWord: boolean | null
  proposal: ReturnType<typeof proposalOf>
  /** How many of its ticks stand ticked. */
  ticking: number
  ticks: Ticks | null
  /** The person is writing what to fix, which only the return sends. */
  toFix: boolean
  words: AnswerWords
}

/**
 * How many pieces of work an answer names beside its deed: the ticked findings of a group, where
 * the agent proposes to do or drop them or where some are unticked, and all an agent's cancel
 * takes, the work itself with what its card lists. None on the choice of another day, which writes
 * nothing by itself.
 */
function countOf(option: string, { entry, ticks, ticking }: Offer, approves: boolean) {
  if (option === CANCEL) {
    const others = entry.request.action?.cancel_list?.cancels.length
    return others ? others + 1 : null
  }
  if (!ticks || (option === LATER && !approves)) return null
  return (approves && option !== LATER) || ticking < ticks.total ? ticking : null
}

/**
 * Why an answer can come to be blocked, and why it is now: no finding ticked, a day gone, or what
 * to fix written beside an acceptance, which would have sent it as praise or dropped it.
 */
function blocksOf(option: string, { ticking, ticks, toFix, words }: Offer, day: string) {
  if (toFix && option !== RETURN) return { blocked: words.toFixWritten() }
  const unticked = ticks && option !== TAKES_NONE ? words.tickFirst() : ''
  const blocked = (!ticking && unticked) || (day && words.passed(day))
  return { ...(unticked ? { blockable: unticked } : {}), ...(blocked ? { blocked } : {}) }
}

/** When the work an answer takes on starts, where the question asks it. */
const startOf = (option: string, { onWord, words }: Offer) =>
  option === DO && onWord !== null
    ? { start: { onWord, otherwise: words.effect(option, { onWord: !onWord }) } }
    : {}

/** One option as the answer its button gives, `day` being the agent's day it puts off to. */
function answerOf(option: string, label: string, offer: Offer, day = ''): KindAnswer {
  const { fields, proposal, ticks, words } = offer
  const starts: Pick<KindAnswer, 'start'> = startOf(option, offer)
  const approves = proposal?.option === option && (option !== LATER || day === proposal.until)
  const picksDay = option === LATER && !day && fields.some(({ id }) => id === UNTIL_FIELD)
  const cancels = fields.some(({ id, under }) => id === CANCELS_FIELD && under?.option === option)
  const n = countOf(option, offer, approves)
  // Beside a proposal to put off, the same answer with a day of the person's own.
  const another = !approves && picksDay && proposal?.option === LATER
  const deed = another ? words.otherDay() : words.deed(option, day) || label
  const twoStep = ASKS_FIRST.has(option)
  const returns = option === RETURN
  const saying = (count: number | null) => {
    const said = count === null ? deed : words.counted(deed, count)
    return {
      label: approves ? words.approval(option, said) : capital(said),
      word: capital(said),
    }
  }
  const counts = ticks && countOf(option, { ...offer, ticking: 0 }, approves) !== null
  return {
    answer: { [ANSWER_FIELD]: option },
    deed: capital(deed),
    effect: words.effect(option, {
      day,
      listed: option === CANCEL && n !== null,
      onWord: starts.start?.onWord,
    }),
    ...saying(n),
    ...(counts ? { widest: saying(ticks.total) } : {}),
    ...(approves ? { approves: true as const } : {}),
    ...(approves || (!proposal && TAKES_FINISHED.has(option)) ? { main: true as const } : {}),
    ...(cancels ? { cancels: { field: CANCELS_FIELD } } : {}),
    ...starts,
    ...(ticks ? { ticks } : {}),
    ...blocksOf(option, offer, day),
    ...(picksDay ? { later: { field: UNTIL_FIELD } } : {}),
    ...(returns ? { toFix: true as const } : {}),
    ...(twoStep ? { twoStep: true as const } : {}),
  }
}

/**
 * A question as the record of its kind, with the answers its buttons write as they read over
 * what its form holds (`draft`). `words` names each in the person's language. A question whose
 * purpose names a kind but that offers no field to answer it in stays a choice of options, which
 * its form answers.
 *
 * What the agent proposes is the first answer and says so («Approve: …»), with the day it names,
 * which goes as the agent's own: the service takes it where the answer names none, and one that
 * has passed cannot be sent. The other
 * answers follow in their kind's order, a day of the person's own in the place of putting off.
 */
export function kindRecord(
  entry: InputRequestEntry,
  words: AnswerWords,
  draft: RequestDraft = EMPTY_DRAFT,
): QuestionRecord {
  const kind = kindOf(entry)
  const { fields } = entry.request
  const field = fields.find((candidate) => candidate.id === ANSWER_FIELD)
  if (kind === 'choice' || field?.type !== 'choice') return choiceRecord(entry)
  const ticks = ticksOf(entry)
  const ticking = ticks ? ticked(ticks, draft).length : 0
  const proposal = proposalOf(entry.request)
  const onWord = asksStart(entry.request) ? startsOnWord(draft.answers) : null
  const toFix = kind === 'review' && draft.note.trim() !== ''
  const offer: Offer = { entry, fields, onWord, proposal, ticks, ticking, toFix, words }
  const order = ANSWERS[kind]
  const offered = [...field.options].sort((a, b) => rank(order, a.id) - rank(order, b.id))
  const proposed = offered.find(({ id }) => id === proposal?.option)
  const rest = offered.filter((option) => option !== proposed || Boolean(proposal?.until))
  return {
    ...choiceRecord(entry),
    kind,
    answers: [
      ...(proposed ? [answerOf(proposed.id, proposed.label, offer, proposal?.until)] : []),
      ...rest.map(({ id, label }) => answerOf(id, label, offer)),
    ],
  }
}

/** Where an answer stands among its kind's, the unknown ones after all of them. */
function rank(order: readonly string[], option: string) {
  const at = order.indexOf(option)
  return at < 0 ? order.length : at
}
