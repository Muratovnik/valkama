import type { PromptMessage } from '@/shared/api/composedTextModel.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'

/**
 * A question's own words without what its open card shows in full right under them
 * (`RequestKindSubject`): the conditions an agent changes with its reason, the outcome it closes
 * with, and what sessions object to a cancel with. Said in both places, one screen gave
 * the same fact twice in two forms. A question that carries no such content keeps every word, and
 * so does the line it folds to.
 */
export function promptBeside<R extends InputRequestEntry['request']>(request: R): R {
  const { action, prompt_message: message } = request
  const shorter = message && action ? shortened(message, action) : null
  return shorter ? { ...request, prompt_message: shorter } : request
}

/** The words with less in them, or nothing where the card shows none of it. */
function shortened(
  message: PromptMessage,
  { consent, proposed }: NonNullable<InputRequestEntry['request']['action']>,
): PromptMessage | null {
  switch (message.key) {
    case 'steps_asked': {
      const listed = proposed?.removed?.length || proposed?.rewritten?.length
      return listed
        ? { ...message, values: { ...message.values, removed: [], rewritten: [], reason: '' } }
        : null
    }
    case 'confirm_agent':
    case 'confirm_agent_empty': {
      const { summary } = proposed ?? {}
      return summary && 'done' in summary && summary.done
        ? ({ ...message, values: { ...message.values, summary: null } } as PromptMessage)
        : null
    }
    case 'cancel_asked': {
      return consent?.length ? { ...message, values: { ...message.values, objections: [] } } : null
    }
    default: {
      return null
    }
  }
}
