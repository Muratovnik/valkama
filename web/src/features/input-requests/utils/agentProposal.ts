import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'

type Request = InputRequestEntry['request']

/** The field a question with a purpose is answered in, and the one a put-off's day or item goes in. */
export const ANSWER_FIELD = 'answer'
export const UNTIL_FIELD = 'until'
/** The answer that puts work off, and the one that closes a goal or stage. */
export const LATER = 'later'
const CONFIRM = 'confirm'

/** What the agent that asked wants answered: the option, and with `later` the day it named. */
export interface Proposal {
  option: string
  /** As the service reads it, `2026-12-01` or `3 comments`; empty where it named none. */
  until: string
}

/**
 * The answer an agent proposes to a question with a purpose, or null where nobody proposes one: a
 * review, work whose time has come and a confirmation Valkama asks for itself.
 *
 * The service recommends the option the agent asked for. A close it recommends in no option: the
 * question may have been asked by Valkama first, and an agent's close joined it after, so the
 * close that waits on it (`goal_close`) is what says an agent proposes it.
 */
export function proposalOf(request: Request): Proposal | null {
  if (!request.purpose) return null
  const field = request.fields.find(({ id }) => id === ANSWER_FIELD)
  const option =
    request.action?.point === 'goal_close'
      ? CONFIRM
      : field?.options.find(({ recommended }) => recommended)?.id
  return option
    ? { option, until: (option === LATER && request.action?.proposed.until) || '' }
    : null
}

/** A day or a time, which starts with its year; a card's number and a count do not. */
const MOMENT = /^\d{4}-\d{2}-\d{2}/u

/**
 * Whether the day or time an agent put work off until has come, as the service judges it when it
 * takes the answer: a day comes at its midnight in UTC, alone or joined with a count of comments
 * in either order.
 */
export function untilCame(until: string, now: number): boolean {
  return until.split(' or ').some((part) => MOMENT.test(part) && Date.parse(part) <= now)
}

/**
 * Whether a closed question was answered as the agent proposed: the same option, and for a
 * put-off the agent's day, which an answer that names none leaves standing.
 */
export function answeredAsProposed(request: Request, proposal: Proposal): boolean {
  const { answer, until } = request.answers ?? {}
  return answer === proposal.option && (!until || until === proposal.until)
}

/**
 * What a question with a purpose is about, which decides what each of its answers means: `do` on
 * a goal an agent proposes takes it on, on one it asks to put off it refuses the agent, and on
 * work whose time has come it puts it back to work. A purpose alone tells none of them apart, so a
 * task's question the service stored without saying which it is (`task`) keeps to words true of all.
 */
export function askedAs(request: Request): string {
  const { action, prompt_message: message, purpose } = request
  if (purpose === 'goal') {
    const putsOff = action?.point === 'goal_defer' || message?.key === 'put_off_asked'
    const proposed = proposalOf(request) ? 'goal' : 'return'
    return putsOff ? 'put_off' : proposed
  }
  if (purpose !== 'task') return purpose ?? ''
  const key = message?.key
  return key === 'task_filed' || key === 'task_moved_in' || key === 'task_moved_to' ? key : 'task'
}
