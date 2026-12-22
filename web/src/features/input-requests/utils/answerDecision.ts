import {
  ANSWER_FIELD,
  answeredAsProposed,
  LATER,
  proposalOf,
} from '@/features/input-requests/utils/agentProposal.ts'
import type { AnswerWords } from '@/features/input-requests/utils/answerWords.ts'
import { DO, startsOnWord } from '@/features/input-requests/utils/startOnWord.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'

type Request = InputRequestEntry['request']

/** How a question an agent proposed an answer to was decided. */
export interface Decision {
  /** What was decided, with its day, how many findings it took and whether its start waits. */
  deed: string
  /** What the agent proposed, where the decision is another; empty where it is the agent's. */
  proposed: string
}

/**
 * What was decided on a question with an agent's proposal, and what the agent had proposed where
 * that was something else: «don't put off» under a proposal to put off read as consent, since
 * nothing on the closed question said what had been asked for. Null for a question nobody
 * proposed an answer to, one that is not answered, and an answer these words do not know.
 */
export function decisionOf(request: Request, words: AnswerWords): Decision | null {
  const proposal = proposalOf(request)
  const { answer, items, until = '' } = request.answers ?? {}
  if (!proposal || typeof answer !== 'string') return null
  const day = answer === LATER ? String(until) || proposal.until : ''
  const deed = words.deed(answer, day)
  if (!deed) return null
  const said = Array.isArray(items) ? words.counted(deed, items.length) : deed
  return {
    deed: answer === DO && startsOnWord(request.answers) ? words.onWord(said) : said,
    proposed: answeredAsProposed(request, proposal)
      ? ''
      : words.deed(proposal.option, proposal.until),
  }
}

/** The question without the fields its decision says: the answer, and what stands under it. */
export function withoutDecision(request: Request): Request {
  return {
    ...request,
    fields: request.fields.filter(
      ({ id, under }) => id !== ANSWER_FIELD && under?.field !== ANSWER_FIELD,
    ),
  }
}
