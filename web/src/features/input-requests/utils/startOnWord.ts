/**
 * When work the owner takes on may start: at once, or on the owner's own word.
 *
 * A question whether to take on a goal, a group of findings or a goal that came back offers a
 * field under `do` that says so. Left alone it says nothing, and accepted work starts at once, as
 * it always has; marked, the goal is accepted and waits, and its card has the way to start it.
 *
 * The wait itself is a question the service keeps on the goal, with one answer: to start. Its
 * card says it beside the goal's state and starts it there, so while it stands it is no question
 * to answer (`isStartWait`).
 */
import { ANSWER_FIELD } from '@/features/input-requests/utils/agentProposal.ts'
import { editField } from '@/features/input-requests/utils/validateAnswers.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import type { InputAnswers, InputRequestEntry } from '@/shared/api/inputRequestModel.ts'

type Request = InputRequestEntry['request']

/** The answer that takes work on. */
export const DO = 'do'
/** The field under it, and what it says of work that waits for the owner's word. */
const START_FIELD = 'start'
const ON_WORD = 'word'

/** Whether the question lets the person say when work it takes on starts. */
export function asksStart(request: Request): boolean {
  return request.fields.some(
    ({ id, under }) => id === START_FIELD && under?.field === ANSWER_FIELD && under.option === DO,
  )
}

/** Whether these answers, given or still in the form, hold the start for the person's word. */
export const startsOnWord = (answers: InputAnswers | null | undefined): boolean =>
  answers?.[START_FIELD] === ON_WORD

/** What the form holds with the start left to the person's word, or not said. */
export const withStartOnWord = (draft: RequestDraft, onWord: boolean): RequestDraft =>
  editField(draft, START_FIELD, { value: onWord ? ON_WORD : null })
